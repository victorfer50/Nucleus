import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Encryptor } from '../../src/main/ai/keys';
import type { Db } from '../../src/main/db/connection';
import { createConversation } from '../../src/main/domain/conversations';
import { createProject } from '../../src/main/domain/projects';
import { azureDevOpsConnector } from '../../src/main/integrations/azureDevOps';
import { normalizeBaseUrl, type Credentials } from '../../src/main/integrations/connector';
import { createFakeTicketFetch } from '../../src/main/integrations/fake';
import { geminiConnector } from '../../src/main/integrations/gemini';
import { requestJson, type HttpFetch } from '../../src/main/integrations/http';
import { jiraConnector } from '../../src/main/integrations/jira';
import { createIntegrationService } from '../../src/main/integrations/service';
import { adfToText, categoryFromName, htmlToText } from '../../src/main/integrations/text';
import { trelloConnector } from '../../src/main/integrations/trello';
import { createTestDb } from './helpers';

/** Chiffrement factice réversible : le texte est retourné, ce qui le rend méconnaissable en base. */
const encryptor = (available = true, reEncrypt = false): Encryptor => ({
  isAvailable: async () => available,
  encrypt: async (plain) => Buffer.from([...plain].reverse().join(''), 'utf8'),
  decrypt: async (data) => ({ value: [...data.toString('utf8')].reverse().join(''), reEncrypt }),
});

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
}

/** `fetch` qui enregistre chaque appel et répond selon une table de routes. */
function recorder(routes: (call: Call) => unknown): { fetch: HttpFetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: HttpFetch = async (url, init) => {
    const call = {
      url,
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const result = routes(call);
    return result instanceof Response
      ? result
      : new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
  };
  return { fetch, calls };
}

const basic = (h: Headers) =>
  Buffer.from((h.get('authorization') ?? '').replace(/^Basic /, ''), 'base64').toString();

const creds = (patch: Partial<Credentials> = {}): Credentials => ({
  baseUrl: '',
  username: '',
  token: 'jeton-secret-1234',
  accountId: 'moi',
  ...patch,
});

describe('adresses des services', () => {
  it('complète et nettoie les adresses saisies', () => {
    expect(normalizeBaseUrl('jira', 'acme')).toBe('https://acme.atlassian.net');
    expect(normalizeBaseUrl('jira', 'https://acme.atlassian.net/jira/software/projects/NUC/boards/1')).toBe(
      'https://acme.atlassian.net',
    );
    expect(normalizeBaseUrl('azure-devops', 'mon-orga')).toBe('https://dev.azure.com/mon-orga');
    expect(normalizeBaseUrl('azure-devops', 'https://dev.azure.com/mon-orga/Plateforme/_workitems')).toBe(
      'https://dev.azure.com/mon-orga',
    );
    expect(normalizeBaseUrl('azure-devops', 'https://mon-orga.visualstudio.com/')).toBe(
      'https://mon-orga.visualstudio.com',
    );
    expect(normalizeBaseUrl('gemini', 'http://intranet/gemini/workspace/0/items')).toBe(
      'http://intranet/gemini',
    );
    expect(normalizeBaseUrl('gemini', 'gemini.exemple.fr/')).toBe('https://gemini.exemple.fr');
    expect(normalizeBaseUrl('trello', 'peu importe')).toBe('');
  });

  it('refuse les adresses invalides ou non chiffrées pour les services en ligne', () => {
    expect(() => normalizeBaseUrl('jira', 'http://acme.atlassian.net')).toThrow(/https/);
    expect(() => normalizeBaseUrl('azure-devops', 'https://dev.azure.com/')).toThrow(/organisation/);
    expect(() => normalizeBaseUrl('gemini', '')).toThrow(/adresse/);
    expect(() => normalizeBaseUrl('gemini', 'ftp://serveur')).toThrow(/valide/);
  });
});

describe('texte des descriptions et statuts', () => {
  it('convertit un document Atlassian (ADF) en texte', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Bonjour ' },
            { type: 'mention', attrs: { text: '@Léa' } },
          ],
        },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'un' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'deux' }] }] },
          ],
        },
      ],
    };
    expect(adfToText(doc)).toBe('Bonjour @Léa\n\n- un\n\n- deux');
    expect(adfToText(null)).toBe('');
  });

  it('convertit du HTML en texte, entités comprises', () => {
    expect(htmlToText('<p>Étape&nbsp;1 &amp; 2</p><ul><li>a</li><li>b</li></ul><script>x()</script>')).toBe(
      'Étape 1 & 2\n\n- a\n- b',
    );
    expect(htmlToText('<div>L&#39;appli&#x2019;s</div>')).toBe("L'appli’s");
  });

  it('classe les statuts par leur nom', () => {
    expect(categoryFromName('À faire')).toBe('todo');
    expect(categoryFromName('New')).toBe('todo');
    expect(categoryFromName('En cours')).toBe('in_progress');
    expect(categoryFromName('Active')).toBe('in_progress');
    expect(categoryFromName('In Review')).toBe('in_progress');
    expect(categoryFromName('Terminé')).toBe('done');
    expect(categoryFromName('Closed')).toBe('done');
    expect(categoryFromName('Fermé')).toBe('done');
  });
});

describe('requêtes', () => {
  const fail = (status: number, body = '{}') =>
    recorder(() => new Response(body, { status, headers: { 'Content-Type': 'application/json' } })).fetch;

  it('traduit les erreurs HTTP en messages lisibles', async () => {
    const req = { service: 'Jira', headers: {} };
    await expect(requestJson(fail(401), 'https://x/a', req)).rejects.toThrow(/refuse les identifiants/);
    await expect(requestJson(fail(403), 'https://x/a', req)).rejects.toThrow(/droits/);
    await expect(requestJson(fail(404), 'https://x/a', req)).rejects.toThrow(/introuvable.*\/a/);
    await expect(requestJson(fail(429), 'https://x/a', req)).rejects.toThrow(/limite/);
    await expect(requestJson(fail(503), 'https://x/a', req)).rejects.toThrow(/erreur \(503\)/);
    await expect(requestJson(fail(302), 'https://x/a', req)).rejects.toThrow(/redirige/);
    // Azure DevOps : page de connexion HTML avec un statut 203.
    await expect(requestJson(fail(203, '<html>'), 'https://x/a', req)).rejects.toThrow(
      /refuse les identifiants/,
    );
    await expect(requestJson(fail(200, '<html>'), 'https://x/a', req)).rejects.toThrow(/Réponse inattendue/);
    await expect(
      requestJson(fail(400, '{"errorMessages":["JQL invalide"]}'), 'https://x/a', {
        ...req,
        readError: (b) => (b as { errorMessages: string[] }).errorMessages[0] ?? null,
      }),
    ).rejects.toThrow('Jira refuse la requête : JQL invalide');
    const offline: HttpFetch = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(requestJson(offline, 'https://serveur.exemple/a', req)).rejects.toThrow(
      /injoignable \(serveur\.exemple\)/,
    );
  });
});

describe('connecteurs', () => {
  it('Jira : e-mail et jeton en Basic, recherche JQL avec les champs utiles', async () => {
    const { fetch, calls } = recorder((call) => {
      if (call.url.endsWith('/myself')) return { accountId: 'moi', displayName: 'Vous' };
      return {
        issues: [
          {
            id: '1',
            key: 'NUC-1',
            fields: {
              summary: 'Bug',
              status: { name: 'En cours', statusCategory: { key: 'indeterminate' } },
              issuetype: { name: 'Bug' },
              priority: { name: 'High' },
              assignee: { accountId: 'moi', displayName: 'Vous' },
              updated: '2026-12-01T10:00:00.000+0100',
              description: {
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Détail' }] }],
              },
            },
          },
        ],
        nextPageToken: null,
      };
    });
    const jira = jiraConnector(
      creds({ baseUrl: 'https://acme.atlassian.net', username: 'vous@exemple.fr' }),
      fetch,
    );
    expect(await jira.test()).toEqual({ id: 'moi', label: 'Vous' });
    const tickets = await jira.tickets({
      remoteId: '10001',
      remoteKey: 'NUC',
      remoteName: 'Nucléus',
      query: 'sprint in openSprints()',
    });

    expect(basic(calls[0]!.headers)).toBe('vous@exemple.fr:jeton-secret-1234');
    const search = calls[1]!;
    expect(search.url).toBe('https://acme.atlassian.net/rest/api/3/search/jql');
    expect(search.method).toBe('POST');
    expect(search.body).toMatchObject({
      jql: 'project = "NUC" AND (sprint in openSprints()) ORDER BY updated DESC',
      fields: expect.arrayContaining(['summary', 'status', 'description']),
    });
    expect(tickets).toEqual([
      expect.objectContaining({
        key: 'NUC-1',
        statusCategory: 'in_progress',
        assignedToMe: true,
        description: 'Détail',
        url: 'https://acme.atlassian.net/browse/NUC-1',
        updatedAt: '2026-12-01T09:00:00.000Z',
      }),
    ]);
  });

  it('Azure DevOps : jeton en Basic sans utilisateur, WIQL puis lecture par lots', async () => {
    const { fetch, calls } = recorder((call) => {
      if (call.url.includes('/wiql')) {
        const mine = String((call.body as { query: string }).query).includes('@Me');
        return { workItems: mine ? [{ id: 2 }] : [{ id: 1 }, { id: 2 }] };
      }
      return {
        value: (call.body as { ids: number[] }).ids.map((id) => ({
          id,
          fields: {
            'System.Title': `Élément ${id}`,
            'System.State': id === 1 ? 'Closed' : 'Active',
            'System.WorkItemType': 'Bug',
            'System.AssignedTo': { displayName: 'Léa' },
            'System.Description': '<p>Texte</p>',
            'Microsoft.VSTS.Common.Priority': 2,
          },
        })),
      };
    });
    const ado = azureDevOpsConnector(creds({ baseUrl: 'https://dev.azure.com/orga' }), fetch);
    const tickets = await ado.tickets({
      remoteId: 'guid',
      remoteKey: '',
      remoteName: 'Mon projet',
      query: '',
    });

    expect(basic(calls[0]!.headers)).toBe(':jeton-secret-1234');
    expect(calls[0]!.url).toBe(
      'https://dev.azure.com/orga/Mon%20projet/_apis/wit/wiql?api-version=7.1&%24top=500',
    );
    expect(calls[2]!.url).toContain('/_apis/wit/workitemsbatch?api-version=7.1');
    expect(calls[2]!.body).toMatchObject({ ids: [1, 2] });
    expect(tickets.map((t) => [t.key, t.statusCategory, t.assignedToMe, t.priority, t.description])).toEqual([
      ['#1', 'done', false, 'Priorité 2', 'Texte'],
      ['#2', 'in_progress', true, 'Priorité 2', 'Texte'],
    ]);
    expect(tickets[0]!.url).toBe('https://dev.azure.com/orga/Mon%20projet/_workitems/edit/1');
  });

  it('Trello : clé et jeton dans l’en-tête OAuth, jamais dans l’adresse', async () => {
    const { fetch, calls } = recorder((call) => {
      if (call.url.includes('/lists'))
        return [
          { id: 'l1', name: 'Terminé' },
          { id: 'l2', name: 'En cours' },
        ];
      if (call.url.includes('/members?')) return [{ id: 'moi', fullName: 'Vous' }];
      return [
        {
          id: '64a0000000000000000000aa',
          idShort: 4,
          name: 'Carte',
          idList: 'l2',
          idMembers: ['moi'],
          url: 'https://evil.example/c',
        },
      ];
    });
    const trello = trelloConnector(creds({ key: 'cle-api-1234' }), fetch);
    const [card] = await trello.tickets({
      remoteId: 'board1',
      remoteKey: '',
      remoteName: 'Tableau',
      query: '',
    });

    for (const call of calls) {
      expect(call.url).not.toContain('jeton-secret');
      expect(call.headers.get('authorization')).toBe(
        'OAuth oauth_consumer_key="cle-api-1234", oauth_token="jeton-secret-1234"',
      );
    }
    expect(card).toMatchObject({
      key: '#4',
      status: 'En cours',
      statusCategory: 'in_progress',
      assignedToMe: true,
      assignee: 'Vous',
    });
    // Un lien hors de trello.com n'est pas repris.
    expect(card!.url).toBe('https://trello.com/c/64a0000000000000000000aa');
    expect(card!.createdAt).toBe(new Date(0x64a00000 * 1000).toISOString());
  });

  it('Gemini : utilisateur et clé en Basic, éléments ouverts du projet', async () => {
    const { fetch, calls } = recorder((call) => {
      if (call.url.endsWith('/api/projects'))
        return [{ BaseEntity: { Id: 21, Code: 'SUP', Name: 'Support' } }];
      if (call.url.includes('/users/username/')) return { BaseEntity: { Id: 7, Fullname: 'Vous' } };
      return [
        {
          Id: 88,
          IssueKey: 'SUP-88',
          Title: 'Imprimante',
          Status: 'En test',
          IsClosed: false,
          ProjectCode: 'SUP',
          Description: '<p>Bourrage</p>',
          BaseEntity: { Id: 88, ProjectId: 21, Resources: '|3|7|' },
        },
      ];
    });
    const gemini = geminiConnector(
      creds({ baseUrl: 'http://intranet/gemini', username: 'pnom', accountId: '7' }),
      fetch,
    );
    expect(await gemini.test()).toEqual({ id: '7', label: 'Vous' });
    expect(await gemini.projects()).toEqual([{ id: '21', key: 'SUP', name: 'Support' }]);
    const [item] = await gemini.tickets({
      remoteId: '21',
      remoteKey: 'SUP',
      remoteName: 'Support',
      query: '',
    });

    expect(basic(calls[0]!.headers)).toBe('pnom:jeton-secret-1234');
    expect(calls[1]!.url).toBe('http://intranet/gemini/api/users/username/pnom');
    const filtered = calls.find((c) => c.url.endsWith('/api/items/filtered'))!;
    expect(filtered.body).toMatchObject({ Projects: '21', IncludeClosed: 'false', MaxItemsToReturn: 500 });
    expect(item).toMatchObject({
      key: 'SUP-88',
      statusCategory: 'in_progress',
      assignedToMe: true,
      description: 'Bourrage',
      url: 'http://intranet/gemini/project/SUP/21/item/88',
    });
  });
});

describe('service des intégrations', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });
  afterEach(() => db.close());

  const project = () => createProject(db, { name: 'Projet', description: '', color: 'violet', icon: 'atom' });
  const service = (patch: Partial<Parameters<typeof createIntegrationService>[0]> = {}) =>
    createIntegrationService({ db, encryptor: encryptor(), fetch: createFakeTicketFetch(), ...patch });

  const jiraInput = {
    kind: 'jira' as const,
    name: '',
    baseUrl: 'acme',
    username: 'vous@exemple.fr',
    secret: { token: 'ATATT-jeton-de-test-1234' },
  };

  it('teste avant d’enregistrer, chiffre le jeton et n’en montre que la fin', async () => {
    const integrations = service();
    const saved = await integrations.save(null, jiraInput);
    expect(saved).toMatchObject({
      kind: 'jira',
      name: 'Jira · acme',
      baseUrl: 'https://acme.atlassian.net',
      secretHint: '1234',
      accountLabel: 'Vous (compte simulé)',
      status: 'ok',
    });
    expect(JSON.stringify(saved)).not.toContain('ATATT');
    const stored = db.prepare('SELECT secret FROM integrations').get() as { secret: string };
    expect(Buffer.from(stored.secret, 'base64').toString()).not.toContain('ATATT-jeton');

    // Un jeton refusé : rien n'est enregistré.
    await expect(
      integrations.save(null, { ...jiraInput, secret: { token: 'jeton-refuse-0000' } }),
    ).rejects.toThrow(/refuse les identifiants/);
    expect(integrations.list()).toHaveLength(1);
  });

  it('valide les saisies propres à chaque service', async () => {
    const integrations = service();
    await expect(integrations.save(null, { ...jiraInput, username: 'pas-un-email' })).rejects.toThrow(
      /e-mail/,
    );
    await expect(integrations.save(null, { ...jiraInput, secret: undefined })).rejects.toThrow(/jeton/);
    await expect(
      integrations.save(null, {
        kind: 'trello',
        name: '',
        baseUrl: '',
        username: '',
        secret: { token: 'ATTA-jeton-1234' },
      }),
    ).rejects.toThrow(/clé d’API Trello/);
    await expect(
      integrations.save(null, { ...jiraInput, baseUrl: 'https://injoignable.atlassian.net' }),
    ).rejects.toThrow(/injoignable/);
    await expect(service({ encryptor: encryptor(false) }).save(null, jiraInput)).rejects.toThrow(
      /chiffrement/,
    );
  });

  it('garde le jeton enregistré quand on modifie la connexion sans le ressaisir', async () => {
    const integrations = service();
    const saved = await integrations.save(null, jiraInput);
    const renamed = await integrations.save(saved.id, { ...jiraInput, name: 'Jira Acme', secret: undefined });
    expect(renamed).toMatchObject({ id: saved.id, name: 'Jira Acme', secretHint: '1234' });
    await expect(integrations.save(saved.id, { ...jiraInput, kind: 'gemini' })).rejects.toThrow(/service/);
  });

  it('note le résultat d’un test, et un jeton illisible sur ce poste', async () => {
    const integrations = service();
    const saved = await integrations.save(null, jiraInput);
    expect((await integrations.test(saved.id)).status).toBe('ok');
    const elsewhere = service({
      encryptor: { ...encryptor(), decrypt: async () => Promise.reject(new Error('autre poste')) },
    });
    const tested = await elsewhere.test(saved.id);
    expect(tested.status).toBe('error');
    expect(tested.statusMessage).toMatch(/déchiffré/);
  });

  it('relie une source, actualise ses tickets et retient l’erreur d’une source sans bloquer les autres', async () => {
    const integrations = service();
    const p = project();
    const jira = await integrations.save(null, jiraInput);
    const trello = await integrations.save(null, {
      kind: 'trello',
      name: '',
      baseUrl: '',
      username: '',
      secret: { token: 'ATTA-jeton-trello', key: 'cle-trello-0000' },
    });

    const linked = await integrations.link({
      projectId: p.id,
      integrationId: jira.id,
      remoteId: '10001',
      remoteKey: 'NUC',
      remoteName: 'Nucléus',
      query: '',
    });
    expect(linked.sources).toHaveLength(1);
    expect(linked.sources[0]).toMatchObject({ ticketCount: 8, lastSyncError: null, integrationKind: 'jira' });
    expect(linked.tickets.filter((t) => t.assignedToMe)).toHaveLength(4);
    expect(linked.tickets.every((t) => !('description' in t))).toBe(true);
    await expect(
      integrations.link({
        projectId: p.id,
        integrationId: jira.id,
        remoteId: '10001',
        remoteKey: 'NUC',
        remoteName: 'Nucléus',
        query: '',
      }),
    ).rejects.toThrow(/déjà relié/);

    // Un filtre JQL refusé par Jira : l'erreur reste sur la source, l'autre source s'actualise.
    await integrations.link({
      projectId: p.id,
      integrationId: jira.id,
      remoteId: '10002',
      remoteKey: 'WEB',
      remoteName: 'Site vitrine',
      query: 'nimportequoi = 1',
    });
    await integrations.link({
      projectId: p.id,
      integrationId: trello.id,
      remoteId: '64a000000000000000000001',
      remoteKey: '',
      remoteName: 'Feuille de route',
      query: '',
    });
    const synced = await integrations.sync(p.id);
    expect(synced.sources.map((s) => [s.remoteName, s.ticketCount, s.lastSyncError])).toEqual([
      ['Nucléus', 8, null],
      ['Site vitrine', 0, 'Jira refuse la requête : Le champ « nimportequoi » n’existe pas.'],
      ['Feuille de route', 6, null],
    ]);

    const detail = integrations.ticket(synced.tickets.find((t) => t.key === 'NUC-101')!.id);
    expect(detail.description).toContain('Étapes :');
    expect(detail.sourceName).toBe('Nucléus');

    // Retirer une source retire ses tickets ; supprimer la connexion retire le reste.
    const afterUnlink = integrations.unlink(synced.sources[2]!.id);
    expect(afterUnlink.tickets.some((t) => t.kind === 'trello')).toBe(false);
    integrations.remove(jira.id);
    expect(integrations.sources(p.id)).toEqual([]);
    expect(integrations.tickets(p.id)).toEqual([]);
  });

  it('garde la même identité de ticket d’une actualisation à l’autre', async () => {
    const integrations = service();
    const p = project();
    const jira = await integrations.save(null, jiraInput);
    const first = await integrations.link({
      projectId: p.id,
      integrationId: jira.id,
      remoteId: '10001',
      remoteKey: 'NUC',
      remoteName: 'Nucléus',
      query: '',
    });
    const second = await integrations.sync(p.id);
    expect(second.tickets.map((t) => t.id).sort()).toEqual(first.tickets.map((t) => t.id).sort());
  });

  it('n’ouvre que des liens https, ou http vers le serveur d’une connexion', async () => {
    const integrations = service();
    expect(integrations.openableUrl('https://acme.atlassian.net/browse/NUC-1')).toBe(
      'https://acme.atlassian.net/browse/NUC-1',
    );
    expect(() => integrations.openableUrl('http://intranet/gemini/project/SUP/21/item/1')).toThrow(
      /pas sûre/,
    );
    expect(() => integrations.openableUrl('file:///C:/Windows')).toThrow(/pas sûre/);
    expect(() => integrations.openableUrl('pas une adresse')).toThrow(/valide/);
    await integrations.save(null, {
      kind: 'gemini',
      name: '',
      baseUrl: 'http://intranet/gemini',
      username: 'pnom',
      secret: { token: 'cle-gemini-0001' },
    });
    expect(integrations.openableUrl('http://intranet/gemini/project/SUP/21/item/1')).toBe(
      'http://intranet/gemini/project/SUP/21/item/1',
    );
  });

  it('crée une conversation au nom du ticket, avec son instantané', () => {
    const p = project();
    const ticket = {
      kind: 'jira' as const,
      key: 'NUC-12',
      title: 'Exporter en CSV',
      url: 'https://acme.atlassian.net/browse/NUC-12',
    };
    const conversation = createConversation(db, {
      projectId: p.id,
      agentId: null,
      text: 'Je voudrais…',
      ticket,
    });
    expect(conversation.title).toBe('NUC-12 · Exporter en CSV');
    expect(conversation.ticket).toEqual(ticket);
    expect(createConversation(db, { projectId: p.id, agentId: null, text: 'Bonjour' }).ticket).toBeNull();
  });
});
