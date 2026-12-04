// Comptes GitHub et GitLab reliés par l'utilisateur (jeton d'accès personnel) et création de dépôts.
// Le jeton est chiffré par le système (DPAPI), reste dans le processus principal et ne sert qu'à deux
// requêtes : vérifier le compte (GET /user) et créer un dépôt sur ce compte. Nucléus ne pousse rien.
import {
  DEFAULT_GIT_HOST_URLS,
  GIT_HOSTS,
  GIT_HOST_NAMES,
  type GitHost,
  type GitHostAccount,
  type GitHostInput,
  type RepositoryVisibility,
} from '../../shared/gitHosting';
import type { Encryptor } from '../ai/keys';
import { UserError } from '../errors';
import { IntegrationError, requestJson, str, type HttpFetch } from '../integrations/http';
import type { SettingsStore, StoredGitHost } from '../settings';

/** Compte reconnu par le service. */
interface RemoteAccount {
  login: string;
  displayName: string | null;
  profileUrl: string;
}

/** Dépôt créé : chemin « propriétaire/nom », page web et adresse de clonage https. */
interface CreatedRepository {
  path: string;
  webUrl: string;
  cloneUrl: string;
}

interface NewRepository {
  name: string;
  visibility: RepositoryVisibility;
  description: string;
}

interface HostClient {
  account(): Promise<RemoteAccount>;
  createRepository(repo: NewRepository): Promise<CreatedRepository>;
}

const DUPLICATE = 'un dépôt de ce nom existe déjà sur ce compte, choisissez un autre nom';

/** Messages d'erreur de l'API GitHub (422 : « name already exists on this account »…). */
function githubError(body: unknown): string | null {
  const b = body as { message?: unknown; errors?: { message?: unknown; code?: unknown }[] } | null;
  const details = (b?.errors ?? []).map((e) => str(e?.message) || str(e?.code)).filter(Boolean);
  if (details.some((d) => /already exists/i.test(d))) return DUPLICATE;
  return details.join(' ; ') || str(b?.message) || null;
}

/** Messages d'erreur de l'API GitLab (400 : { message: { name: ['has already been taken'] } }…). */
function gitlabError(body: unknown): string | null {
  const message = (body as { message?: unknown; error?: unknown } | null)?.message;
  if (message && typeof message === 'object') {
    const details = Object.entries(message as Record<string, unknown>).flatMap(([field, value]) =>
      (Array.isArray(value) ? value : [value]).map((v) => `${field} ${str(v)}`.trim()),
    );
    if (details.some((d) => /already been taken/i.test(d))) return DUPLICATE;
    return details.join(' ; ') || null;
  }
  return str(message) || str((body as { error?: unknown } | null)?.error) || null;
}

function githubClient(token: string, fetch: HttpFetch): HostClient {
  const api = 'https://api.github.com';
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const request = { service: 'GitHub', headers, readError: githubError };
  return {
    async account() {
      const user = await requestJson<Record<string, unknown>>(fetch, `${api}/user`, request);
      const login = str(user?.login);
      if (!login) throw new IntegrationError('Réponse inattendue de GitHub : compte introuvable.');
      return {
        login,
        displayName: str(user.name) || null,
        profileUrl: str(user.html_url) || `https://github.com/${login}`,
      };
    },
    async createRepository({ name, visibility, description }) {
      const repo = await requestJson<Record<string, unknown>>(fetch, `${api}/user/repos`, {
        ...request,
        method: 'POST',
        body: { name, private: visibility === 'private', description, auto_init: false },
      });
      return created('GitHub', str(repo?.full_name), str(repo?.html_url), str(repo?.clone_url));
    },
  };
}

function gitlabClient(baseUrl: string, token: string, fetch: HttpFetch): HostClient {
  const api = `${baseUrl}/api/v4`;
  const request = { service: 'GitLab', headers: { 'PRIVATE-TOKEN': token }, readError: gitlabError };
  return {
    async account() {
      const user = await requestJson<Record<string, unknown>>(fetch, `${api}/user`, request);
      const login = str(user?.username);
      if (!login) throw new IntegrationError('Réponse inattendue de GitLab : compte introuvable.');
      return {
        login,
        displayName: str(user.name) || null,
        profileUrl: str(user.web_url) || `${baseUrl}/${login}`,
      };
    },
    async createRepository({ name, visibility, description }) {
      const project = await requestJson<Record<string, unknown>>(fetch, `${api}/projects`, {
        ...request,
        method: 'POST',
        body: { name, path: name, visibility, description, initialize_with_readme: false },
      });
      return created(
        'GitLab',
        str(project?.path_with_namespace),
        str(project?.web_url),
        str(project?.http_url_to_repo),
      );
    },
  };
}

/** Dépôt créé, vérifié : adresses http(s) lisibles. */
function created(service: string, path: string, webUrl: string, cloneUrl: string): CreatedRepository {
  const valid = (url: string) => {
    try {
      return ['https:', 'http:'].includes(new URL(url).protocol);
    } catch {
      return false;
    }
  };
  if (!path || !valid(webUrl) || !valid(cloneUrl)) {
    throw new IntegrationError(`Réponse inattendue de ${service} : le dépôt créé est introuvable.`);
  }
  return { path, webUrl, cloneUrl };
}

/** Adresse de clonage avec le nom du compte, pour que Git choisisse ce compte au premier envoi. */
export function withLogin(cloneUrl: string, login: string): string {
  const url = new URL(cloneUrl);
  url.username = login;
  url.password = '';
  return url.toString();
}

/** Adresse du serveur GitLab : https://gitlab.com par défaut ; « gitlab.exemple.fr » devient https://…. */
export function gitHostBaseUrl(kind: GitHost, input: string): string {
  if (kind === 'github') return DEFAULT_GIT_HOST_URLS.github;
  const raw = input.trim();
  if (!raw) return DEFAULT_GIT_HOST_URLS.gitlab;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new IntegrationError('L’adresse du serveur GitLab n’est pas valide.');
  }
  if (!['https:', 'http:'].includes(url.protocol)) {
    throw new IntegrationError('L’adresse du serveur GitLab doit commencer par https://.');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

const TOKEN = /^\S{8,2000}$/;

export interface GitHostingDeps {
  settings: Pick<SettingsStore, 'getGitHost' | 'setGitHost' | 'removeGitHost'>;
  encryptor: Encryptor;
  fetch: HttpFetch;
  log?: (message: string, error: unknown) => void;
  now?: () => Date;
}

export interface GitHostingService {
  list(): GitHostAccount[];
  /** Vérifie le compte avec le jeton, puis l'enregistre ; rien n'est enregistré si la vérification échoue. */
  save(input: GitHostInput): Promise<GitHostAccount>;
  test(kind: GitHost): Promise<GitHostAccount>;
  remove(kind: GitHost): void;
  /** Crée le dépôt sur le compte relié ; `remoteUrl` (avec le nom du compte) est à mettre dans `origin`. */
  createRepository(
    kind: GitHost,
    repo: NewRepository,
  ): Promise<{ path: string; webUrl: string; remoteUrl: string }>;
  /** Hôtes des serveurs GitLab reliés, pour reconnaître leurs dépôts. */
  gitlabHosts(): string[];
}

export function createGitHostingService({
  settings,
  encryptor,
  fetch,
  log,
  now = () => new Date(),
}: GitHostingDeps): GitHostingService {
  const clientFor = (kind: GitHost, baseUrl: string, token: string): HostClient =>
    kind === 'github' ? githubClient(token, fetch) : gitlabClient(baseUrl, token, fetch);

  const view = (kind: GitHost, stored: StoredGitHost): GitHostAccount => ({
    kind,
    baseUrl: stored.baseUrl,
    login: stored.login,
    displayName: stored.displayName,
    profileUrl: stored.profileUrl,
    secretHint: stored.secretHint,
    status: stored.status,
    statusMessage: stored.statusMessage,
    checkedAt: stored.checkedAt,
    createdAt: stored.createdAt,
  });

  const getStored = (kind: GitHost) => {
    const stored = settings.getGitHost(kind);
    if (!stored) throw new UserError(`Aucun compte ${GIT_HOST_NAMES[kind]} n’est relié à Nucléus.`);
    return stored;
  };

  /** Une réponse illisible devient un message clair ; la panne est journalisée (sans jeton). */
  const readable = (kind: GitHost, error: unknown): UserError => {
    if (error instanceof UserError) return error;
    log?.(`${GIT_HOST_NAMES[kind]} : réponse inattendue`, error);
    return new IntegrationError(`Réponse inattendue de ${GIT_HOST_NAMES[kind]} : impossible de la lire.`);
  };

  const encrypt = async (token: string) => {
    if (!(await encryptor.isAvailable())) {
      throw new IntegrationError(
        'Le chiffrement du système est indisponible : le jeton ne peut pas être enregistré.',
      );
    }
    return (await encryptor.encrypt(JSON.stringify({ token }))).toString('base64');
  };

  const tokenOf = async (kind: GitHost, stored: StoredGitHost): Promise<string> => {
    const unreadable = new IntegrationError(
      `Le jeton ${GIT_HOST_NAMES[kind]} ne peut pas être déchiffré sur ce poste : reliez le compte à nouveau.`,
    );
    if (!(await encryptor.isAvailable())) throw unreadable;
    try {
      const { value, reEncrypt } = await encryptor.decrypt(Buffer.from(stored.secret, 'base64'));
      const token = (JSON.parse(value) as { token?: unknown }).token;
      if (typeof token !== 'string') throw unreadable;
      if (reEncrypt) settings.setGitHost(kind, { ...stored, secret: await encrypt(token) });
      return token;
    } catch {
      throw unreadable;
    }
  };

  return {
    list: () =>
      GIT_HOSTS.flatMap((kind) => {
        const stored = settings.getGitHost(kind);
        return stored ? [view(kind, stored)] : [];
      }),

    async save(input) {
      const { kind } = input;
      const baseUrl = gitHostBaseUrl(kind, input.baseUrl);
      const token = input.token.trim();
      if (!TOKEN.test(token))
        throw new IntegrationError(`Le jeton ${GIT_HOST_NAMES[kind]} ne semble pas valide.`);
      let account: RemoteAccount;
      try {
        account = await clientFor(kind, baseUrl, token).account();
      } catch (error) {
        throw readable(kind, error);
      }
      const at = now().toISOString();
      const previous = settings.getGitHost(kind);
      const stored: StoredGitHost = {
        baseUrl,
        login: account.login,
        displayName: account.displayName,
        profileUrl: account.profileUrl,
        secret: await encrypt(token),
        secretHint: token.slice(-4),
        status: 'ok',
        statusMessage: null,
        checkedAt: at,
        createdAt: previous?.createdAt ?? at,
      };
      settings.setGitHost(kind, stored);
      return view(kind, stored);
    },

    async test(kind) {
      const stored = getStored(kind);
      let next: StoredGitHost;
      try {
        const account = await clientFor(kind, stored.baseUrl, await tokenOf(kind, stored)).account();
        next = {
          ...stored,
          login: account.login,
          displayName: account.displayName,
          profileUrl: account.profileUrl,
          status: 'ok',
          statusMessage: null,
          checkedAt: now().toISOString(),
        };
      } catch (error) {
        next = {
          ...stored,
          status: 'error',
          statusMessage: readable(kind, error).message,
          checkedAt: now().toISOString(),
        };
      }
      settings.setGitHost(kind, next);
      return view(kind, next);
    },

    remove(kind) {
      settings.removeGitHost(kind);
    },

    async createRepository(kind, repo) {
      const stored = getStored(kind);
      try {
        const client = clientFor(kind, stored.baseUrl, await tokenOf(kind, stored));
        const result = await client.createRepository(repo);
        return {
          path: result.path,
          webUrl: result.webUrl,
          remoteUrl: withLogin(result.cloneUrl, stored.login),
        };
      } catch (error) {
        throw readable(kind, error);
      }
    },

    gitlabHosts() {
      const stored = settings.getGitHost('gitlab');
      if (!stored) return [];
      try {
        return [new URL(stored.baseUrl).hostname.toLowerCase()];
      } catch {
        return [];
      }
    },
  };
}
