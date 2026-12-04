// GitHub / GitLab : noms et adresses de dépôts, comptes reliés (jeton chiffré), création du dépôt distant et
// « Initialiser Git » dans un dossier. Aucun accès réseau : services simulés ou réponses enregistrées.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Encryptor } from '../../src/main/ai/keys';
import type { Db } from '../../src/main/db/connection';
import { FAKE_GITHUB_LOGIN, FAKE_GITLAB_LOGIN, createFakeGitHostFetch } from '../../src/main/git/fake';
import { createGitHostingService, gitHostBaseUrl, withLogin } from '../../src/main/git/hosting';
import { initRepository, remoteWebUrl } from '../../src/main/git/repository';
import type { HttpFetch } from '../../src/main/integrations/http';
import {
  findRepositories,
  gitAddOrigin,
  gitAvailable,
  gitInit,
  gitOrigin,
  projectFolderInfo,
} from '../../src/main/projectFolders';
import { createSettingsStore, type SettingsStore } from '../../src/main/settings';
import { gitHostInputSchema, repositoryRequestSchema } from '../../src/main/validation';
import {
  gitHostTokenPage,
  originFromGitConfig,
  parseGitRemote,
  repositoryNameFrom,
  repositoryNameProblem,
} from '../../src/shared/gitHosting';
import { createTestDb } from './helpers';

const hasGit = await gitAvailable();

/** Chiffrement factice réversible : le texte est retourné, ce qui le rend méconnaissable en base. */
const encryptor = (available = true): Encryptor => ({
  isAvailable: async () => available,
  encrypt: async (plain) => Buffer.from([...plain].reverse().join(''), 'utf8'),
  decrypt: async (data) => ({ value: [...data.toString('utf8')].reverse().join(''), reEncrypt: false }),
});

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: Record<string, unknown> | undefined;
}

/** `fetch` qui enregistre chaque appel puis le transmet au GitHub / GitLab simulé. */
function recorded(): { fetch: HttpFetch; calls: Call[] } {
  const calls: Call[] = [];
  const fake = createFakeGitHostFetch();
  const fetch: HttpFetch = async (url, init) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
    });
    return fake(url, init);
  };
  return { fetch, calls };
}

describe('noms de dépôts', () => {
  it('accepte les noms valables sur GitHub et GitLab', () => {
    for (const name of ['jeu-de-dame', 'Nucleus', 'mon_projet.v2', 'a', '2048']) {
      expect(repositoryNameProblem(name)).toBeNull();
    }
  });

  it('refuse les noms vides, trop longs, accentués ou en .git', () => {
    expect(repositoryNameProblem('')).toMatch(/Donnez un nom/);
    expect(repositoryNameProblem('x'.repeat(101))).toMatch(/trop long/);
    expect(repositoryNameProblem('Échecs')).toMatch(/sans accents/);
    expect(repositoryNameProblem('mon projet')).toMatch(/sans accents/);
    expect(repositoryNameProblem('-tiret')).toMatch(/commençant/);
    expect(repositoryNameProblem('depot.git')).toMatch(/\.git/);
  });

  it('propose un nom d’après le dossier ou le projet', () => {
    expect(repositoryNameFrom('Échecs & Dames')).toBe('Echecs-Dames');
    expect(repositoryNameFrom('jeu-de-dame')).toBe('jeu-de-dame');
    expect(repositoryNameFrom('  Projet Epsilon (v2) ')).toBe('Projet-Epsilon-v2');
    expect(repositoryNameFrom('démo.git')).toBe('demo');
    expect(repositoryNameFrom('!!!')).toBe('projet');
    expect(repositoryNameFrom('é'.repeat(150))).toHaveLength(100);
    for (const base of ['Échecs & Dames', '...nom...', 'a b c', '日本語']) {
      expect(repositoryNameProblem(repositoryNameFrom(base))).toBeNull();
    }
  });
});

describe('adresses des dépôts distants', () => {
  it('lit origin dans .git/config', () => {
    const config = [
      '[core]',
      '\trepositoryformatversion = 0',
      '[remote "amont"]',
      '\turl = https://github.com/autre/depot.git',
      '[remote "origin"]',
      '\turl = https://victorfer50@github.com/victorfer50/Nucleus.git',
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
    ].join('\r\n');
    expect(originFromGitConfig(config)).toBe('https://victorfer50@github.com/victorfer50/Nucleus.git');
    expect(originFromGitConfig('[core]\n\tbare = false\n')).toBeNull();
  });

  it('reconnaît GitHub et GitLab sous toutes leurs formes', () => {
    expect(parseGitRemote('https://victorfer50@github.com/victorfer50/Nucleus.git')).toEqual({
      kind: 'github',
      host: 'github.com',
      path: 'victorfer50/Nucleus',
      webUrl: 'https://github.com/victorfer50/Nucleus',
    });
    expect(parseGitRemote('git@github.com:victorfer50/Nucleus.git')).toMatchObject({
      kind: 'github',
      webUrl: 'https://github.com/victorfer50/Nucleus',
    });
    expect(parseGitRemote('ssh://git@github.com/victorfer50/Nucleus')).toMatchObject({
      kind: 'github',
      path: 'victorfer50/Nucleus',
    });
    expect(parseGitRemote('https://gitlab.com/groupe/sous-groupe/projet.git')).toEqual({
      kind: 'gitlab',
      host: 'gitlab.com',
      path: 'groupe/sous-groupe/projet',
      webUrl: 'https://gitlab.com/groupe/sous-groupe/projet',
    });
  });

  it('reconnaît un serveur GitLab relié, port compris', () => {
    expect(parseGitRemote('https://gitlab.exemple.fr/equipe/outil.git')?.kind).toBeNull();
    expect(parseGitRemote('https://gitlab.exemple.fr/equipe/outil.git', ['gitlab.exemple.fr'])).toMatchObject(
      {
        kind: 'gitlab',
        webUrl: 'https://gitlab.exemple.fr/equipe/outil',
      },
    );
    expect(parseGitRemote('http://forge.local:8080/equipe/outil.git')).toMatchObject({
      kind: null,
      webUrl: 'http://forge.local:8080/equipe/outil',
    });
  });

  it('écarte ce qui n’est pas un dépôt distant', () => {
    expect(parseGitRemote('C:\\Users\\moi\\depot')).toBeNull();
    expect(parseGitRemote('file:///C:/depot')).toBeNull();
    expect(parseGitRemote('pas une adresse')).toBeNull();
    expect(parseGitRemote('https://github.com/seul')).toMatchObject({ path: 'seul', webUrl: null });
  });

  it('page des jetons préremplie, https seulement', () => {
    expect(gitHostTokenPage('github', '')).toBe(
      'https://github.com/settings/tokens/new?scopes=repo&description=Nucl%C3%A9us',
    );
    expect(gitHostTokenPage('gitlab', '')).toBe(
      'https://gitlab.com/-/user_settings/personal_access_tokens?name=Nucl%C3%A9us&scopes=api',
    );
    expect(gitHostTokenPage('gitlab', 'gitlab.exemple.fr/')).toMatch(
      /^https:\/\/gitlab\.exemple\.fr\/-\/user_settings\//,
    );
    expect(gitHostTokenPage('gitlab', 'http://gitlab.intranet')).toBeNull();
  });

  it('adresse du serveur GitLab et adresse de clonage', () => {
    expect(gitHostBaseUrl('github', 'https://ailleurs.fr')).toBe('https://github.com');
    expect(gitHostBaseUrl('gitlab', '')).toBe('https://gitlab.com');
    expect(gitHostBaseUrl('gitlab', 'gitlab.exemple.fr/')).toBe('https://gitlab.exemple.fr');
    expect(() => gitHostBaseUrl('gitlab', 'ftp://gitlab.exemple.fr')).toThrow(/https/);
    expect(withLogin('https://github.com/moi/depot.git', 'moi')).toBe('https://moi@github.com/moi/depot.git');
  });

  it('valide les demandes venues de l’interface', () => {
    expect(gitHostInputSchema.safeParse({ kind: 'bitbucket', baseUrl: '', token: 'x' }).success).toBe(false);
    expect(
      repositoryRequestSchema.safeParse({ host: 'github', name: 'depot', visibility: 'interne' }).success,
    ).toBe(false);
    expect(
      repositoryRequestSchema.safeParse({ host: 'local', name: '', visibility: 'private' }).success,
    ).toBe(true);
  });
});

describe('comptes GitHub et GitLab', () => {
  let db: Db;
  let settings: SettingsStore;
  beforeEach(async () => {
    db = await createTestDb();
    settings = createSettingsStore(db);
  });
  afterEach(() => db.close());

  const service = (fetch: HttpFetch, available = true) =>
    createGitHostingService({
      settings,
      encryptor: encryptor(available),
      fetch,
      now: () => new Date('2026-12-04T10:00:00.000Z'),
    });

  it('vérifie le compte GitHub puis garde le jeton chiffré', async () => {
    const { fetch, calls } = recorded();
    const hosting = service(fetch);
    const account = await hosting.save({
      kind: 'github',
      baseUrl: 'ignorée',
      token: ' ghp_jetonsecret1234 ',
    });
    expect(account).toMatchObject({
      kind: 'github',
      baseUrl: 'https://github.com',
      login: FAKE_GITHUB_LOGIN,
      secretHint: '1234',
      status: 'ok',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.github.com/user');
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer ghp_jetonsecret1234');
    expect(calls[0]!.headers.get('x-github-api-version')).toBe('2022-11-28');
    expect(hosting.list()).toEqual([account]);
    expect(JSON.stringify(hosting.list())).not.toContain('jetonsecret');
    const raw = db
      .prepare(`SELECT value_json AS value FROM settings WHERE key = 'internal.git-host.github'`)
      .get() as {
      value: string;
    };
    expect(raw.value).not.toContain('jetonsecret');
  });

  it('refuse un jeton invalide sans rien enregistrer', async () => {
    const hosting = service(recorded().fetch);
    await expect(hosting.save({ kind: 'github', baseUrl: '', token: 'ghp_refuse-1234' })).rejects.toThrow(
      /GitHub refuse les identifiants/,
    );
    await expect(hosting.save({ kind: 'github', baseUrl: '', token: 'court' })).rejects.toThrow(
      /ne semble pas valide/,
    );
    expect(hosting.list()).toEqual([]);
  });

  it('refuse d’enregistrer sans chiffrement du système', async () => {
    const hosting = service(recorded().fetch, false);
    await expect(hosting.save({ kind: 'github', baseUrl: '', token: 'ghp_jeton-1234' })).rejects.toThrow(
      /chiffrement du système est indisponible/,
    );
    expect(hosting.list()).toEqual([]);
  });

  it('relie un serveur GitLab et reconnaît ses dépôts', async () => {
    const { fetch, calls } = recorded();
    const hosting = service(fetch);
    const account = await hosting.save({
      kind: 'gitlab',
      baseUrl: 'gitlab.exemple.fr',
      token: 'glpat-jeton-5678',
    });
    expect(account).toMatchObject({
      baseUrl: 'https://gitlab.exemple.fr',
      login: FAKE_GITLAB_LOGIN,
      secretHint: '5678',
    });
    expect(calls[0]!.url).toBe('https://gitlab.exemple.fr/api/v4/user');
    expect(calls[0]!.headers.get('private-token')).toBe('glpat-jeton-5678');
    expect(calls[0]!.headers.get('authorization')).toBeNull();
    expect(hosting.gitlabHosts()).toEqual(['gitlab.exemple.fr']);
  });

  it('crée un dépôt privé sur GitHub, puis refuse le même nom', async () => {
    const { fetch, calls } = recorded();
    const hosting = service(fetch);
    await hosting.save({ kind: 'github', baseUrl: '', token: 'ghp_jeton-1234' });
    const created = await hosting.createRepository('github', {
      name: 'jeu-de-dame',
      visibility: 'private',
      description: 'Un jeu',
    });
    expect(created).toEqual({
      path: `${FAKE_GITHUB_LOGIN}/jeu-de-dame`,
      webUrl: `https://github.com/${FAKE_GITHUB_LOGIN}/jeu-de-dame`,
      remoteUrl: `https://${FAKE_GITHUB_LOGIN}@github.com/${FAKE_GITHUB_LOGIN}/jeu-de-dame.git`,
    });
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('https://api.github.com/user/repos');
    expect(post.body).toEqual({
      name: 'jeu-de-dame',
      private: true,
      description: 'Un jeu',
      auto_init: false,
    });
    await expect(
      hosting.createRepository('github', { name: 'jeu-de-dame', visibility: 'private', description: '' }),
    ).rejects.toThrow(/existe déjà sur ce compte, choisissez un autre nom/);
  });

  it('crée un projet public sur GitLab, puis refuse le même nom', async () => {
    const { fetch, calls } = recorded();
    const hosting = service(fetch);
    await hosting.save({ kind: 'gitlab', baseUrl: '', token: 'glpat-jeton-5678' });
    const created = await hosting.createRepository('gitlab', {
      name: 'outil',
      visibility: 'public',
      description: '',
    });
    expect(created.webUrl).toBe(`https://gitlab.com/${FAKE_GITLAB_LOGIN}/outil`);
    expect(created.remoteUrl).toBe(`https://${FAKE_GITLAB_LOGIN}@gitlab.com/${FAKE_GITLAB_LOGIN}/outil.git`);
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('https://gitlab.com/api/v4/projects');
    expect(post.body).toMatchObject({ name: 'outil', path: 'outil', visibility: 'public' });
    await expect(
      hosting.createRepository('gitlab', { name: 'outil', visibility: 'public', description: '' }),
    ).rejects.toThrow(/existe déjà/);
  });

  it('le test d’un compte enregistre son état ; la déconnexion l’efface', async () => {
    const hosting = service(recorded().fetch);
    await hosting.save({ kind: 'github', baseUrl: '', token: 'ghp_jeton-1234' });
    expect(await hosting.test('github')).toMatchObject({ status: 'ok', statusMessage: null });
    hosting.remove('github');
    expect(hosting.list()).toEqual([]);
    await expect(hosting.test('github')).rejects.toThrow(/Aucun compte GitHub/);
    await expect(
      hosting.createRepository('github', { name: 'x', visibility: 'private', description: '' }),
    ).rejects.toThrow(/Aucun compte GitHub/);
  });

  it('un serveur injoignable donne un message clair', async () => {
    const hosting = service(recorded().fetch);
    await expect(
      hosting.save({ kind: 'gitlab', baseUrl: 'gitlab.injoignable.fr', token: 'glpat-jeton-5678' }),
    ).rejects.toThrow(/GitLab est injoignable/);
  });
});

describe('« Initialiser Git » dans un dossier', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nucleus-git-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const folder = (name: string) => {
    const path = join(dir, name);
    mkdirSync(path);
    return path;
  };

  /** Service qui crée le dépôt sans réseau, ou échoue comme un nom déjà pris. */
  const hosting = (fail = false) => {
    const requests: unknown[] = [];
    return {
      requests,
      createRepository: async (kind: 'github' | 'gitlab', repo: { name: string }) => {
        requests.push({ kind, ...repo });
        if (fail) throw new Error('un dépôt de ce nom existe déjà sur ce compte, choisissez un autre nom');
        return {
          path: `moi/${repo.name}`,
          webUrl: `https://github.com/moi/${repo.name}`,
          remoteUrl: `https://moi@github.com/moi/${repo.name}.git`,
        };
      },
    };
  };

  it.runIf(hasGit)('dépôt local seulement, sans dépôt distant', async () => {
    const path = folder('local');
    const service = hosting();
    await initRepository({
      path,
      request: { host: 'local', name: '', visibility: 'private' },
      description: '',
      hosting: service,
    });
    expect(existsSync(join(path, '.git'))).toBe(true);
    expect(service.requests).toEqual([]);
    expect(await projectFolderInfo(path)).toMatchObject({ repositories: [{ path: '', remote: null }] });
    await expect(
      initRepository({
        path,
        request: { host: 'local', name: '', visibility: 'private' },
        description: '',
        hosting: service,
      }),
    ).rejects.toThrow(/déjà un dépôt Git/);
  });

  it.runIf(hasGit)('crée le dépôt sur GitHub puis le relie comme origin', async () => {
    const path = folder('jeu');
    const service = hosting();
    await initRepository({
      path,
      request: { host: 'github', name: 'jeu-de-dame', visibility: 'private' },
      description: 'Un jeu de dames',
      hosting: service,
    });
    expect(service.requests).toEqual([
      { kind: 'github', name: 'jeu-de-dame', visibility: 'private', description: 'Un jeu de dames' },
    ]);
    expect(await gitOrigin(path)).toBe('https://moi@github.com/moi/jeu-de-dame.git');
    expect(readFileSync(join(path, '.git', 'config'), 'utf8')).toContain('[remote "origin"]');
    expect(await projectFolderInfo(path)).toMatchObject({
      repositories: [
        {
          path: '',
          remote: { kind: 'github', path: 'moi/jeu-de-dame', webUrl: 'https://github.com/moi/jeu-de-dame' },
        },
      ],
    });
    expect(await remoteWebUrl(path, '', [])).toBe('https://github.com/moi/jeu-de-dame');
    // Déjà relié : rien n'est recréé.
    await expect(
      initRepository({
        path,
        request: { host: 'github', name: 'autre', visibility: 'private' },
        description: '',
        hosting: service,
      }),
    ).rejects.toThrow(/déjà relié/);
    expect(service.requests).toHaveLength(1);
  });

  it.runIf(hasGit)('publie un dépôt local existant', async () => {
    const path = folder('existant');
    await gitInit(path);
    await initRepository({
      path,
      request: { host: 'github', name: 'existant', visibility: 'public' },
      description: '',
      hosting: hosting(),
    });
    expect(await gitOrigin(path)).toBe('https://moi@github.com/moi/existant.git');
  });

  it.runIf(hasGit)('un nom déjà pris ne touche pas au dossier', async () => {
    const path = folder('pris');
    await expect(
      initRepository({
        path,
        request: { host: 'github', name: 'existe-deja', visibility: 'private' },
        description: '',
        hosting: hosting(true),
      }),
    ).rejects.toThrow(/existe déjà/);
    expect(existsSync(join(path, '.git'))).toBe(false);
  });

  it.runIf(hasGit)('refuse un nom de dépôt invalide avant toute requête', async () => {
    const path = folder('invalide');
    const service = hosting();
    await expect(
      initRepository({
        path,
        request: { host: 'gitlab', name: 'Échecs & Dames', visibility: 'private' },
        description: '',
        hosting: service,
      }),
    ).rejects.toThrow(/sans accents/);
    expect(service.requests).toEqual([]);
    expect(existsSync(join(path, '.git'))).toBe(false);
  });

  it('refuse un dossier introuvable', async () => {
    await expect(
      initRepository({
        path: join(dir, 'absent'),
        request: { host: 'local', name: '', visibility: 'private' },
        description: '',
        hosting: hosting(),
      }),
    ).rejects.toThrow(/introuvable/);
  });

  it.runIf(hasGit)('n’ouvre que des pages de dépôt sûres', async () => {
    const sans = folder('sans-origin');
    await gitInit(sans);
    await expect(remoteWebUrl(sans, '', [])).rejects.toThrow(/aucun dépôt distant/);

    const http = folder('http');
    await gitInit(http);
    await gitAddOrigin(http, 'http://gitlab.intranet/equipe/outil.git');
    await expect(remoteWebUrl(http, '', [])).rejects.toThrow(/pas sûre/);
    expect(await remoteWebUrl(http, '', ['http://gitlab.intranet'])).toBe(
      'http://gitlab.intranet/equipe/outil',
    );

    const ssh = folder('ssh');
    await gitInit(ssh);
    await gitAddOrigin(ssh, 'git@gitlab.com:groupe/projet.git');
    expect(await remoteWebUrl(ssh, '', [])).toBe('https://gitlab.com/groupe/projet');
  });
});

describe('Azure DevOps', () => {
  it('reconnaît les adresses https, ssh, visualstudio.com et Azure DevOps Server', () => {
    expect(parseGitRemote('https://acme@dev.azure.com/acme/Mon%20Projet/_git/front')).toEqual({
      kind: 'azure-devops',
      host: 'dev.azure.com',
      path: 'acme/Mon Projet/front',
      webUrl: 'https://dev.azure.com/acme/Mon%20Projet/_git/front',
    });
    expect(parseGitRemote('git@ssh.dev.azure.com:v3/acme/Mon%20Projet/back')).toEqual({
      kind: 'azure-devops',
      host: 'dev.azure.com',
      path: 'acme/Mon Projet/back',
      webUrl: 'https://dev.azure.com/acme/Mon%20Projet/_git/back',
    });
    expect(parseGitRemote('ssh://git@ssh.dev.azure.com:22/v3/acme/Projet/api-doc')).toMatchObject({
      webUrl: 'https://dev.azure.com/acme/Projet/_git/api-doc',
    });
    expect(parseGitRemote('https://acme.visualstudio.com/Projet/_git/front')).toEqual({
      kind: 'azure-devops',
      host: 'acme.visualstudio.com',
      path: 'acme/Projet/front',
      webUrl: 'https://acme.visualstudio.com/Projet/_git/front',
    });
    expect(parseGitRemote('https://tfs.entreprise.fr/tfs/Collection/Projet/_git/depot')).toMatchObject({
      kind: 'azure-devops',
      webUrl: 'https://tfs.entreprise.fr/tfs/Collection/Projet/_git/depot',
    });
  });

  it('une adresse Azure DevOps incomplète n’ouvre rien', () => {
    expect(parseGitRemote('https://dev.azure.com/acme/Projet')).toMatchObject({
      kind: 'azure-devops',
      webUrl: null,
    });
    expect(parseGitRemote('git@ssh.dev.azure.com:v2/acme/x')).toMatchObject({
      kind: 'azure-devops',
      webUrl: null,
    });
  });
});

describe('dépôts d’un dossier de projet', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nucleus-depots-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Dépôt cloné (sans lancer Git) : un dossier .git avec sa configuration. */
  const repo = (relative: string, origin?: string) => {
    const gitDir = join(dir, ...relative.split('/').filter(Boolean), '.git');
    mkdirSync(gitDir, { recursive: true });
    writeFileSync(
      join(gitDir, 'config'),
      '[core]\n\tbare = false\n' + (origin ? `[remote "origin"]\n\turl = ${origin}\n` : ''),
    );
  };

  it('trouve les dépôts d’un projet client sur deux niveaux', async () => {
    repo('front', 'https://acme@dev.azure.com/acme/Client/_git/front');
    repo('back', 'git@ssh.dev.azure.com:v3/acme/Client/back');
    repo('docs/api', 'https://acme@dev.azure.com/acme/Client/_git/api-doc');
    repo('outils');
    repo('front/paquets/interne');
    repo('node_modules/paquet');
    repo('.cache/depot');
    repo('a/b/c');
    mkdirSync(join(dir, 'vide'));
    const found = await findRepositories(dir);
    expect(found.map((r) => r.path)).toEqual(['back', 'docs/api', 'front', 'outils']);
    expect(found[0]).toEqual({
      path: 'back',
      remote: {
        kind: 'azure-devops',
        host: 'dev.azure.com',
        path: 'acme/Client/back',
        webUrl: 'https://dev.azure.com/acme/Client/_git/back',
      },
    });
    expect(found[3]!.remote).toBeNull();
    expect((await projectFolderInfo(dir)).repositories).toEqual(found);
  });

  it('un dossier qui est lui-même un dépôt : lui seul', async () => {
    repo('', 'https://github.com/moi/mono.git');
    repo('paquets/interne');
    expect(await findRepositories(dir)).toEqual([
      {
        path: '',
        remote: {
          kind: 'github',
          host: 'github.com',
          path: 'moi/mono',
          webUrl: 'https://github.com/moi/mono',
        },
      },
    ]);
  });

  it('n’ouvre que la page d’un dépôt trouvé dans le dossier', async () => {
    repo('front', 'https://acme@dev.azure.com/acme/Client/_git/front');
    repo('node_modules/x', 'https://github.com/inconnu/x.git');
    expect(await remoteWebUrl(dir, 'front', [])).toBe('https://dev.azure.com/acme/Client/_git/front');
    for (const other of ['node_modules/x', '../ailleurs', '', 'front/..']) {
      await expect(remoteWebUrl(dir, other, [])).rejects.toThrow(/plus dans le dossier/);
    }
  });

  it.runIf(hasGit)('« Initialiser Git » n’englobe pas des dépôts existants', async () => {
    repo('front');
    repo('back');
    const hosting = {
      createRepository: async (): Promise<never> => {
        throw new Error('aucun dépôt ne doit être créé');
      },
    };
    await expect(
      initRepository({
        path: dir,
        request: { host: 'local', name: '', visibility: 'private' },
        description: '',
        hosting,
      }),
    ).rejects.toThrow('Ce dossier contient déjà des dépôts Git (« back », « front »)');
    await expect(
      initRepository({
        path: dir,
        request: { host: 'github', name: 'client', visibility: 'private' },
        description: '',
        hosting,
      }),
    ).rejects.toThrow(/contient déjà des dépôts Git/);
    expect(existsSync(join(dir, '.git'))).toBe(false);
  });
});
