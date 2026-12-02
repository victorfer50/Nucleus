// Countersoft Gemini (serveur de l'entreprise, versions 5 à 7) : nom d'utilisateur et clé d'API
// (profil › onglet « Password »), en authentification Basic sur {racine}/api/…
// Un serveur en authentification Windows refuse la clé d'API : il faut alors un site en authentification par formulaire.
import type { RemoteProject } from '../../shared/types';
import type { TicketRecord } from '../db/repositories/integrations';
import { basicAuth, TICKETS_PER_SOURCE, type ConnectorFactory } from './connector';
import { IntegrationError, isoDate, requestJson, str } from './http';
import { categoryFromName, htmlToText } from './text';

const SERVICE = 'Gemini';

interface Entity {
  Id?: number;
  Code?: string;
  Name?: string;
  Username?: string;
  Fullname?: string;
  ProjectId?: number;
  Resources?: string;
}

/** Les objets de Gemini portent leurs champs de base dans `BaseEntity` (ou `Entity` selon les versions). */
const entityOf = (dto: unknown): Entity => {
  const d = dto as { BaseEntity?: Entity; Entity?: Entity } | null;
  return d?.BaseEntity ?? d?.Entity ?? (d as Entity) ?? {};
};

interface Issue {
  Id?: number;
  IssueKey?: string;
  Title?: string;
  Description?: string;
  Status?: string;
  IsClosed?: boolean;
  Type?: string;
  Priority?: string;
  ResourceNames?: string;
  Resources?: { Fullname?: string }[];
  Created?: string;
  Revised?: string;
  ProjectCode?: string;
  BaseEntity?: Entity;
  Entity?: Entity;
}

function readError(body: unknown): string | null {
  const b = body as { Message?: unknown; message?: unknown } | null;
  const message = b?.Message ?? b?.message;
  return typeof message === 'string' ? message : null;
}

export const geminiConnector: ConnectorFactory = (credentials, fetch) => {
  const root = credentials.baseUrl;
  const headers = { Authorization: basicAuth(credentials.username, credentials.token) };
  const request = <T>(path: string, body?: unknown) =>
    requestJson<T>(fetch, `${root}/api${path}`, {
      service: SERVICE,
      headers,
      readError,
      ...(body ? { method: 'POST', body } : {}),
    });

  return {
    async test() {
      // Les projets valident l'accès ; la fiche de l'utilisateur donne son nom et son identifiant.
      await request('/projects');
      try {
        const user = entityOf(await request(`/users/username/${encodeURIComponent(credentials.username)}`));
        if (user.Id)
          return { id: String(user.Id), label: user.Fullname || user.Username || credentials.username };
      } catch (error) {
        if (!(error instanceof IntegrationError)) throw error;
      }
      return { id: '', label: credentials.username };
    },

    async projects() {
      const projects = await request<unknown[]>('/projects');
      return (Array.isArray(projects) ? projects : [])
        .map((p): RemoteProject => {
          const e = entityOf(p);
          return { id: String(e.Id ?? ''), key: str(e.Code), name: str(e.Name) || str(e.Code) };
        })
        .filter((p) => p.id)
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    },

    async tickets(source) {
      // Éléments ouverts du projet, les plus récemment modifiés d'abord (SortOrder 2 = décroissant).
      const issues = await request<Issue[]>('/items/filtered', {
        Projects: source.remoteId,
        IncludeClosed: 'false',
        MaxItemsToReturn: TICKETS_PER_SOURCE,
        SortField: 'DateRevised',
        SortOrder: '2',
      });
      return (Array.isArray(issues) ? issues : []).map((issue): TicketRecord => {
        const entity = issue.BaseEntity ?? issue.Entity ?? {};
        const id = String(issue.Id ?? entity.Id ?? '');
        const status = str(issue.Status);
        const key = str(issue.IssueKey) || `#${id}`;
        const projectCode = str(issue.ProjectCode) || source.remoteKey || 'all';
        const projectId = entity.ProjectId ?? source.remoteId;
        const assignee =
          str(issue.ResourceNames) ||
          (issue.Resources ?? [])
            .map((r) => str(r.Fullname))
            .filter(Boolean)
            .join(', ');
        return {
          remoteId: id,
          key,
          title: str(issue.Title) || key,
          status,
          statusCategory: issue.IsClosed ? 'done' : categoryFromName(status),
          type: str(issue.Type),
          priority: str(issue.Priority),
          assignee: assignee || null,
          assignedToMe:
            !!credentials.accountId && str(entity.Resources).split('|').includes(credentials.accountId),
          description: htmlToText(issue.Description),
          url: `${root}/project/${encodeURIComponent(projectCode)}/${encodeURIComponent(String(projectId))}/item/${encodeURIComponent(id)}`,
          createdAt: isoDate(issue.Created),
          updatedAt: isoDate(issue.Revised),
        };
      });
    },
  };
};
