// Jira Cloud (API REST v3) : e-mail du compte et jeton d'API, en lecture seule.
// Recherche par POST /rest/api/3/search/jql (l'ancien /search a été retiré par Atlassian).
import type { RemoteProject, TicketStatusCategory } from '../../shared/types';
import type { TicketRecord } from '../db/repositories/integrations';
import { basicAuth, withQuery, TICKETS_PER_SOURCE, type ConnectorFactory } from './connector';
import { isoDate, requestJson, str } from './http';
import { adfToText } from './text';

const SERVICE = 'Jira';
const PAGE = 100;
const FIELDS = [
  'summary',
  'status',
  'issuetype',
  'priority',
  'assignee',
  'created',
  'updated',
  'description',
];

interface JiraUser {
  accountId?: string;
  displayName?: string;
  emailAddress?: string | null;
}

interface JiraIssue {
  id: string;
  key: string;
  fields?: {
    summary?: string;
    status?: { name?: string; statusCategory?: { key?: string } };
    issuetype?: { name?: string };
    priority?: { name?: string } | null;
    assignee?: JiraUser | null;
    created?: string;
    updated?: string;
    description?: unknown;
  };
}

/** Message d'erreur de Jira (JQL invalide, champ inconnu…). */
function readError(body: unknown): string | null {
  const b = body as { errorMessages?: unknown; errors?: Record<string, unknown> } | null;
  const messages = Array.isArray(b?.errorMessages) ? b.errorMessages.map(str).filter(Boolean) : [];
  const errors = b?.errors ? Object.values(b.errors).map(str).filter(Boolean) : [];
  return [...messages, ...errors].join(' ') || null;
}

/** Catégorie Jira (`new`, `indeterminate`, `done`) → catégorie de Nucléus. */
export function jiraCategory(key: string | undefined): TicketStatusCategory {
  return key === 'done' ? 'done' : key === 'indeterminate' ? 'in_progress' : 'todo';
}

/** Valeur JQL entre guillemets. */
const jqlString = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export const jiraConnector: ConnectorFactory = (credentials, fetch) => {
  const base = credentials.baseUrl;
  const headers = { Authorization: basicAuth(credentials.username, credentials.token) };
  const get = <T>(path: string) =>
    requestJson<T>(fetch, `${base}${path}`, { service: SERVICE, headers, readError });

  return {
    async test() {
      const me = await get<JiraUser>('/rest/api/3/myself');
      if (!me?.accountId) throw new Error('Réponse de Jira sans identifiant de compte.');
      const label = me.displayName || me.emailAddress || credentials.username;
      return { id: me.accountId, label };
    },

    async projects() {
      const projects: RemoteProject[] = [];
      for (let startAt = 0, page = 0; page < 20; page++) {
        const result = await get<{ values?: { id: string; key: string; name: string }[]; isLast?: boolean }>(
          withQuery('/rest/api/3/project/search', { startAt, maxResults: PAGE, orderBy: 'name' }),
        );
        const values = result?.values ?? [];
        projects.push(...values.map((p) => ({ id: String(p.id), key: p.key, name: p.name })));
        if (result?.isLast !== false || values.length === 0) break;
        startAt += values.length;
      }
      return projects;
    },

    async tickets(source) {
      const extra = source.query.trim();
      const jql =
        `project = ${jqlString(source.remoteKey || source.remoteId)}` +
        (extra ? ` AND (${extra})` : '') +
        ' ORDER BY updated DESC';
      const issues: JiraIssue[] = [];
      let nextPageToken: string | undefined;
      while (issues.length < TICKETS_PER_SOURCE) {
        const result = await requestJson<{ issues?: JiraIssue[]; nextPageToken?: string | null }>(
          fetch,
          `${base}/rest/api/3/search/jql`,
          {
            service: SERVICE,
            method: 'POST',
            headers,
            readError,
            body: {
              jql,
              fields: FIELDS,
              maxResults: Math.min(PAGE, TICKETS_PER_SOURCE - issues.length),
              ...(nextPageToken ? { nextPageToken } : {}),
            },
          },
        );
        issues.push(...(result?.issues ?? []));
        nextPageToken = result?.nextPageToken ?? undefined;
        if (!nextPageToken || !result?.issues?.length) break;
      }
      return issues.map((issue): TicketRecord => {
        const f = issue.fields ?? {};
        return {
          remoteId: String(issue.id),
          key: issue.key,
          title: str(f.summary) || issue.key,
          status: str(f.status?.name),
          statusCategory: jiraCategory(f.status?.statusCategory?.key),
          type: str(f.issuetype?.name),
          priority: str(f.priority?.name),
          assignee: f.assignee?.displayName ?? null,
          assignedToMe: !!credentials.accountId && f.assignee?.accountId === credentials.accountId,
          description: adfToText(f.description),
          url: `${base}/browse/${encodeURIComponent(issue.key)}`,
          createdAt: isoDate(f.created),
          updatedAt: isoDate(f.updated),
        };
      });
    },
  };
};
