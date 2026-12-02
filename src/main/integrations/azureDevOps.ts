// Azure DevOps Services : jeton d'accès personnel (PAT) en lecture seule (« Work items : Read »,
// « Project and team : Read »). Les éléments sont trouvés par WIQL puis lus par lots de 200.
import type { RemoteProject } from '../../shared/types';
import type { TicketRecord } from '../db/repositories/integrations';
import { basicAuth, withQuery, TICKETS_PER_SOURCE, type ConnectorFactory } from './connector';
import { IntegrationError, isoDate, requestJson, str } from './http';
import { categoryFromName, htmlToText } from './text';

const SERVICE = 'Azure DevOps';
const API_VERSION = '7.1';
const BATCH = 200;
const FIELDS = [
  'System.Id',
  'System.Title',
  'System.State',
  'System.WorkItemType',
  'System.AssignedTo',
  'System.CreatedDate',
  'System.ChangedDate',
  'System.Description',
  'Microsoft.VSTS.Common.Priority',
];

interface Identity {
  id?: string;
  displayName?: string;
  uniqueName?: string;
}

interface WorkItem {
  id: number;
  fields?: Record<string, unknown>;
}

function readError(body: unknown): string | null {
  const message = (body as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : null;
}

export const azureDevOpsConnector: ConnectorFactory = (credentials, fetch) => {
  const base = credentials.baseUrl;
  const headers = { Authorization: basicAuth('', credentials.token) };
  const request = <T>(url: string, body?: unknown) =>
    requestJson<T>(fetch, url, {
      service: SERVICE,
      headers,
      readError,
      ...(body ? { method: 'POST', body } : {}),
    });
  const organization = decodeURIComponent(
    new URL(base).pathname.split('/').filter(Boolean)[0] ?? new URL(base).hostname,
  );

  /** Identifiants des éléments renvoyés par une requête WIQL, dans l'ordre. */
  const wiql = async (project: string, where: string) => {
    const result = await request<{ workItems?: { id: number }[] }>(
      withQuery(`${base}/${encodeURIComponent(project)}/_apis/wit/wiql`, {
        'api-version': API_VERSION,
        $top: TICKETS_PER_SOURCE,
      }),
      { query: `SELECT [System.Id] FROM WorkItems WHERE ${where} ORDER BY [System.ChangedDate] DESC` },
    );
    return (result?.workItems ?? []).map((w) => w.id);
  };

  return {
    async test() {
      // Les projets valident le jeton et ses droits ; connectionData donne le nom du compte.
      await request(withQuery(`${base}/_apis/projects`, { 'api-version': API_VERSION, $top: 1 }));
      try {
        const data = await request<{ authenticatedUser?: { id?: string; providerDisplayName?: string } }>(
          `${base}/_apis/connectionData`,
        );
        const user = data?.authenticatedUser;
        if (user?.id) return { id: user.id, label: user.providerDisplayName || organization };
      } catch (error) {
        if (!(error instanceof IntegrationError)) throw error;
      }
      return { id: '', label: organization };
    },

    async projects() {
      const projects: RemoteProject[] = [];
      for (let skip = 0, page = 0; page < 10; page++) {
        const result = await request<{ value?: { id: string; name: string }[] }>(
          withQuery(`${base}/_apis/projects`, { 'api-version': API_VERSION, $top: 500, $skip: skip }),
        );
        const values = result?.value ?? [];
        projects.push(...values.map((p) => ({ id: p.id, key: '', name: p.name })));
        if (values.length < 500) break;
        skip += values.length;
      }
      return projects.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    },

    async tickets(source) {
      const project = source.remoteName;
      const extra = source.query.trim();
      const where = `[System.TeamProject] = @project${extra ? ` AND (${extra})` : ''}`;
      const ids = await wiql(project, where);
      // « Assigné à moi » : la macro @Me évite de comparer les identités.
      const mine = new Set(ids.length ? await wiql(project, `${where} AND [System.AssignedTo] = @Me`) : []);

      const items: WorkItem[] = [];
      for (let i = 0; i < ids.length; i += BATCH) {
        const result = await request<{ value?: WorkItem[] }>(
          withQuery(`${base}/${encodeURIComponent(project)}/_apis/wit/workitemsbatch`, {
            'api-version': API_VERSION,
          }),
          { ids: ids.slice(i, i + BATCH), fields: FIELDS, errorPolicy: 'omit' },
        );
        items.push(...(result?.value ?? []).filter((w) => w && typeof w.id === 'number'));
      }
      return items.map((item): TicketRecord => {
        const f = item.fields ?? {};
        const state = str(f['System.State']);
        const assignee = f['System.AssignedTo'] as Identity | string | undefined;
        const priority = f['Microsoft.VSTS.Common.Priority'];
        return {
          remoteId: String(item.id),
          key: `#${item.id}`,
          title: str(f['System.Title']) || `#${item.id}`,
          status: state,
          statusCategory: categoryFromName(state),
          type: str(f['System.WorkItemType']),
          priority: typeof priority === 'number' ? `Priorité ${priority}` : str(priority),
          assignee: typeof assignee === 'string' ? assignee : (assignee?.displayName ?? null),
          assignedToMe: mine.has(item.id),
          description: htmlToText(f['System.Description']),
          url: `${base}/${encodeURIComponent(project)}/_workitems/edit/${item.id}`,
          createdAt: isoDate(f['System.CreatedDate']),
          updatedAt: isoDate(f['System.ChangedDate']),
        };
      });
    },
  };
};
