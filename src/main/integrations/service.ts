// Service des intégrations de tickets : connexions (jetons chiffrés, test avant enregistrement), sources reliées
// aux projets et actualisation de la copie locale. Tout passe par le processus principal ; l'interface ne voit
// jamais un jeton, seulement ses quatre derniers caractères.
import type {
  Integration,
  IntegrationInput,
  IntegrationKind,
  NewTicketSource,
  RemoteProject,
  Ticket,
  TicketDetail,
  TicketSource,
  TicketSync,
} from '../../shared/types';
import type { Encryptor } from '../ai/keys';
import type { Db } from '../db/connection';
import {
  deleteIntegration,
  deleteSource,
  findIntegration,
  findIntegrationRow,
  findSourceRow,
  findTicket,
  insertIntegration,
  insertSource,
  listIntegrations,
  listSources,
  listTickets,
  replaceTickets,
  setIntegrationSecret,
  setIntegrationStatus,
  setSourceError,
  sourceExists,
  updateIntegrationRow,
  type IntegrationRow,
  type SourceRow,
  type TicketRecord,
} from '../db/repositories/integrations';
import { UserError } from '../errors';
import { NotFoundError, getProject } from '../domain/projects';
import { azureDevOpsConnector } from './azureDevOps';
import { SERVICE_NAMES, normalizeBaseUrl, type ConnectorFactory, type Connector } from './connector';
import { geminiConnector } from './gemini';
import { IntegrationError, type HttpFetch } from './http';
import { jiraConnector } from './jira';
import { trelloConnector } from './trello';

const CONNECTORS: Record<IntegrationKind, ConnectorFactory> = {
  jira: jiraConnector,
  'azure-devops': azureDevOpsConnector,
  trello: trelloConnector,
  gemini: geminiConnector,
};

interface Secret {
  token: string;
  key?: string;
}

export interface IntegrationServiceDeps {
  db: Db;
  encryptor: Encryptor;
  fetch: HttpFetch;
  /** Journal des pannes inattendues (réponse illisible…), sans jeton ni contenu. */
  log?: (message: string, error: unknown) => void;
}

export interface IntegrationService {
  list(): Integration[];
  /** Teste la connexion puis l'enregistre ; rien n'est enregistré si le test échoue. */
  save(id: string | null, input: IntegrationInput): Promise<Integration>;
  test(id: string): Promise<Integration>;
  remove(id: string): void;
  remoteProjects(id: string): Promise<RemoteProject[]>;
  sources(projectId: string): TicketSource[];
  link(input: NewTicketSource): Promise<TicketSync>;
  unlink(sourceId: string): TicketSync;
  /** Actualise toutes les sources du projet ; l'échec d'une source n'empêche pas les autres. */
  sync(projectId: string): Promise<TicketSync>;
  tickets(projectId: string): Ticket[];
  ticket(id: string): TicketDetail;
  /** Adresse d’un ticket à ouvrir dans le navigateur, vérifiée : https, ou http vers le serveur d’une connexion. */
  openableUrl(url: string): string;
}

const TOKEN = /^\S{8,2000}$/;

function defaultName(kind: IntegrationKind, baseUrl: string): string {
  const service = SERVICE_NAMES[kind];
  if (!baseUrl) return service;
  try {
    const url = new URL(baseUrl);
    const org = url.host === 'dev.azure.com' ? url.pathname.split('/').filter(Boolean)[0] : null;
    return `${service} · ${org ? decodeURIComponent(org) : url.host.replace(/\.atlassian\.net$/, '')}`;
  } catch {
    return service;
  }
}

export function createIntegrationService({
  db,
  encryptor,
  fetch,
  log,
}: IntegrationServiceDeps): IntegrationService {
  const running = new Map<string, Promise<TicketSync>>();

  const encryptSecret = async (secret: Secret) => {
    if (!(await encryptor.isAvailable())) {
      throw new IntegrationError(
        'Le chiffrement du système est indisponible : le jeton ne peut pas être enregistré.',
      );
    }
    return (await encryptor.encrypt(JSON.stringify(secret))).toString('base64');
  };

  const readSecret = async (row: IntegrationRow): Promise<Secret> => {
    const unreadable = new IntegrationError(
      'Le jeton de cette connexion ne peut pas être déchiffré sur ce poste : modifiez la connexion pour le saisir à nouveau.',
    );
    if (!(await encryptor.isAvailable())) throw unreadable;
    let secret: Secret;
    try {
      const { value, reEncrypt } = await encryptor.decrypt(Buffer.from(row.secret, 'base64'));
      secret = JSON.parse(value) as Secret;
      if (typeof secret.token !== 'string') throw unreadable;
      if (reEncrypt) setIntegrationSecret(db, row.id, await encryptSecret(secret));
    } catch {
      throw unreadable;
    }
    return secret;
  };

  const getRow = (id: string) => {
    const row = findIntegrationRow(db, id);
    if (!row) throw new NotFoundError('Cette connexion n’existe plus.');
    return row;
  };

  const connectorFor = async (row: IntegrationRow): Promise<Connector> => {
    const secret = await readSecret(row);
    return CONNECTORS[row.kind](
      {
        baseUrl: row.base_url,
        username: row.username,
        token: secret.token,
        key: secret.key,
        accountId: row.account_id || null,
      },
      fetch,
    );
  };

  /** Une réponse que le connecteur n'a pas su lire devient un message lisible ; la panne est journalisée. */
  const readable = (kind: IntegrationKind, error: unknown): UserError => {
    if (error instanceof UserError) return error;
    log?.(`Intégration ${kind} : réponse inattendue`, error);
    return new IntegrationError(`Réponse inattendue de ${SERVICE_NAMES[kind]} : impossible de la lire.`);
  };

  const syncSource = async (source: SourceRow, connector: Connector, kind: IntegrationKind) => {
    try {
      const received = await connector.tickets({
        remoteId: source.remote_id,
        remoteKey: source.remote_key,
        remoteName: source.remote_name,
        query: source.query,
      });
      // Un même ticket ne compte qu'une fois ; un ticket sans identifiant est ignoré.
      const unique = new Map<string, TicketRecord>();
      for (const t of received) if (t.remoteId && !unique.has(t.remoteId)) unique.set(t.remoteId, t);
      replaceTickets(db, source.id, [...unique.values()]);
    } catch (error) {
      setSourceError(db, source.id, readable(kind, error).message);
    }
  };

  const snapshot = (projectId: string): TicketSync => ({
    sources: listSources(db, projectId),
    tickets: listTickets(db, projectId),
  });

  const syncProject = async (projectId: string): Promise<TicketSync> => {
    getProject(db, projectId);
    const sources = db
      .prepare('SELECT * FROM ticket_sources WHERE project_id = ? ORDER BY position')
      .all(projectId) as SourceRow[];
    for (const source of sources) {
      const row = findIntegrationRow(db, source.integration_id);
      if (!row) continue;
      let connector: Connector;
      try {
        connector = await connectorFor(row);
      } catch (error) {
        setSourceError(db, source.id, readable(row.kind, error).message);
        continue;
      }
      await syncSource(source, connector, row.kind);
    }
    return snapshot(projectId);
  };

  return {
    list: () => listIntegrations(db),

    async save(id, input) {
      const existing = id ? getRow(id) : undefined;
      if (existing && existing.kind !== input.kind) {
        throw new IntegrationError('Le service d’une connexion ne peut pas changer : créez-en une nouvelle.');
      }
      const service = SERVICE_NAMES[input.kind];
      const baseUrl = normalizeBaseUrl(input.kind, input.baseUrl);
      const username = input.username.trim();
      if (input.kind === 'jira' && !/^\S+@\S+$/.test(username)) {
        throw new IntegrationError('Indiquez l’adresse e-mail de votre compte Atlassian.');
      }
      if (input.kind === 'gemini' && !username)
        throw new IntegrationError('Indiquez votre nom d’utilisateur Gemini.');

      let secret: Secret;
      if (input.secret) {
        const token = input.secret.token.trim();
        const key = input.secret.key?.trim();
        if (!TOKEN.test(token)) throw new IntegrationError(`Le jeton de ${service} ne semble pas valide.`);
        if (input.kind === 'trello' && !(key && TOKEN.test(key))) {
          throw new IntegrationError('La clé d’API Trello ne semble pas valide.');
        }
        secret = input.kind === 'trello' ? { token, key } : { token };
      } else if (existing) {
        secret = await readSecret(existing);
      } else {
        throw new IntegrationError(`Indiquez le jeton de ${service}.`);
      }

      // Le test se fait avant tout enregistrement : une connexion enregistrée a toujours fonctionné une fois.
      let account;
      try {
        account = await CONNECTORS[input.kind](
          { baseUrl, username, token: secret.token, key: secret.key, accountId: null },
          fetch,
        ).test();
      } catch (error) {
        throw readable(input.kind, error);
      }

      const write = {
        name: input.name.trim() || defaultName(input.kind, baseUrl),
        baseUrl,
        username: input.kind === 'jira' || input.kind === 'gemini' ? username : '',
        secret: input.secret || !existing ? await encryptSecret(secret) : existing.secret,
        secretHint: secret.token.slice(-4),
        accountId: account.id || null,
        accountLabel: account.label,
      };
      const savedId = existing ? existing.id : insertIntegration(db, { kind: input.kind, ...write });
      if (existing) updateIntegrationRow(db, existing.id, write);
      return findIntegration(db, savedId)!;
    },

    async test(id) {
      const row = getRow(id);
      try {
        const account = await (await connectorFor(row)).test();
        setIntegrationStatus(db, id, { ok: true, accountId: account.id, accountLabel: account.label });
      } catch (error) {
        setIntegrationStatus(db, id, { ok: false, message: readable(row.kind, error).message });
      }
      return findIntegration(db, id)!;
    },

    remove(id) {
      if (!deleteIntegration(db, id)) throw new NotFoundError('Cette connexion n’existe plus.');
    },

    async remoteProjects(id) {
      const row = getRow(id);
      try {
        return await (await connectorFor(row)).projects();
      } catch (error) {
        throw readable(row.kind, error);
      }
    },

    sources: (projectId) => listSources(db, projectId),

    async link(input) {
      const project = getProject(db, input.projectId);
      if (project.status === 'archived') throw new IntegrationError('Ce projet est archivé.');
      const row = getRow(input.integrationId);
      if (sourceExists(db, input.projectId, input.integrationId, input.remoteId)) {
        throw new IntegrationError(`« ${input.remoteName} » est déjà relié à ce projet.`);
      }
      const id = insertSource(db, { ...input, query: input.query.trim() });
      const source = findSourceRow(db, id)!;
      try {
        await syncSource(source, await connectorFor(row), row.kind);
      } catch (error) {
        setSourceError(db, id, readable(row.kind, error).message);
      }
      return snapshot(input.projectId);
    },

    unlink(sourceId) {
      const source = findSourceRow(db, sourceId);
      if (!source) throw new NotFoundError('Cette source n’est plus reliée.');
      deleteSource(db, sourceId);
      return snapshot(source.project_id);
    },

    sync(projectId) {
      // Deux actualisations du même projet ne se chevauchent pas : la seconde attend la première.
      const current = running.get(projectId);
      if (current) return current;
      const task = syncProject(projectId).finally(() => running.delete(projectId));
      running.set(projectId, task);
      return task;
    },

    tickets: (projectId) => listTickets(db, projectId),

    ticket(id) {
      const ticket = findTicket(db, id);
      if (!ticket)
        throw new NotFoundError('Ce ticket n’est plus dans la copie locale : actualisez la liste.');
      return ticket;
    },

    openableUrl(input) {
      let url: URL;
      try {
        url = new URL(input);
      } catch {
        throw new IntegrationError('L’adresse de ce ticket n’est pas valide.');
      }
      if (url.protocol === 'https:') return url.toString();
      // http seulement vers le serveur d'une connexion enregistrée (Gemini sur un intranet).
      const known = listIntegrations(db).some((i) => {
        try {
          return !!i.baseUrl && new URL(i.baseUrl).origin === url.origin;
        } catch {
          return false;
        }
      });
      if (url.protocol === 'http:' && known) return url.toString();
      throw new IntegrationError('L’adresse de ce ticket n’est pas sûre : elle n’a pas été ouverte.');
    },
  };
}
