// Connexions aux services de tickets, sources reliées aux projets et copie locale des tickets.
import { foldText } from '../../../shared/text';
import type {
  Integration,
  IntegrationKind,
  Ticket,
  TicketDetail,
  TicketSource,
  TicketStatusCategory,
} from '../../../shared/types';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

// ---------------------------------------------------------------------------
// Connexions
// ---------------------------------------------------------------------------

export interface IntegrationRow {
  id: string;
  kind: IntegrationKind;
  name: string;
  base_url: string;
  username: string;
  /** Secrets chiffrés, en base64 : ne quitte jamais le processus principal. */
  secret: string;
  secret_hint: string;
  account_id: string | null;
  account_label: string | null;
  status: Integration['status'];
  status_message: string | null;
  checked_at: string | null;
  created_at: string;
  updated_at: string;
}

const toIntegration = (r: IntegrationRow & { source_count: number }): Integration => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  baseUrl: r.base_url,
  username: r.username,
  secretHint: r.secret_hint,
  accountLabel: r.account_label,
  status: r.status,
  statusMessage: r.status_message,
  checkedAt: r.checked_at,
  createdAt: r.created_at,
  sourceCount: r.source_count,
});

const SELECT_INTEGRATIONS = `
  SELECT i.*, (SELECT COUNT(DISTINCT s.project_id) FROM ticket_sources s WHERE s.integration_id = i.id) AS source_count
  FROM integrations i`;

export function listIntegrations(db: Db): Integration[] {
  const rows = db.prepare(`${SELECT_INTEGRATIONS} ORDER BY i.created_at, i.id`).all() as (IntegrationRow & {
    source_count: number;
  })[];
  return rows.map(toIntegration);
}

export function findIntegration(db: Db, id: string): Integration | undefined {
  const row = db.prepare(`${SELECT_INTEGRATIONS} WHERE i.id = ?`).get(id) as
    (IntegrationRow & { source_count: number }) | undefined;
  return row && toIntegration(row);
}

export function findIntegrationRow(db: Db, id: string): IntegrationRow | undefined {
  return db.prepare('SELECT * FROM integrations WHERE id = ?').get(id) as IntegrationRow | undefined;
}

export interface IntegrationWrite {
  kind: IntegrationKind;
  name: string;
  baseUrl: string;
  username: string;
  secret: string;
  secretHint: string;
  accountId: string | null;
  accountLabel: string | null;
}

/** Enregistre une connexion qui vient de réussir son test. */
export function insertIntegration(db: Db, input: IntegrationWrite): string {
  const id = uuidv7();
  const now = nowIso();
  db.prepare(
    `INSERT INTO integrations (id, kind, name, base_url, username, secret, secret_hint, account_id, account_label,
                               status, status_message, checked_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', NULL, ?, ?, ?)`,
  ).run(
    id,
    input.kind,
    input.name,
    input.baseUrl,
    input.username,
    input.secret,
    input.secretHint,
    input.accountId,
    input.accountLabel,
    now,
    now,
    now,
  );
  return id;
}

export function updateIntegrationRow(db: Db, id: string, input: Omit<IntegrationWrite, 'kind'>): void {
  const now = nowIso();
  db.prepare(
    `UPDATE integrations
     SET name = ?, base_url = ?, username = ?, secret = ?, secret_hint = ?, account_id = ?, account_label = ?,
         status = 'ok', status_message = NULL, checked_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    input.name,
    input.baseUrl,
    input.username,
    input.secret,
    input.secretHint,
    input.accountId,
    input.accountLabel,
    now,
    now,
    id,
  );
}

/** Résultat d'un test : statut, message d'erreur et compte reconnu (conservé si le test échoue). */
export function setIntegrationStatus(
  db: Db,
  id: string,
  result: { ok: true; accountId: string; accountLabel: string } | { ok: false; message: string },
): void {
  const now = nowIso();
  if (result.ok) {
    db.prepare(
      `UPDATE integrations SET status = 'ok', status_message = NULL, account_id = ?, account_label = ?, checked_at = ?
       WHERE id = ?`,
    ).run(result.accountId, result.accountLabel, now, id);
  } else {
    db.prepare(
      `UPDATE integrations SET status = 'error', status_message = ?, checked_at = ? WHERE id = ?`,
    ).run(result.message, now, id);
  }
}

/** Met à jour le secret rechiffré (clé du système changée), sans toucher au reste. */
export function setIntegrationSecret(db: Db, id: string, secret: string): void {
  db.prepare('UPDATE integrations SET secret = ? WHERE id = ?').run(secret, id);
}

export function deleteIntegration(db: Db, id: string): boolean {
  return db.prepare('DELETE FROM integrations WHERE id = ?').run(id).changes > 0;
}

// ---------------------------------------------------------------------------
// Sources reliées aux projets
// ---------------------------------------------------------------------------

export interface SourceRow {
  id: string;
  project_id: string;
  integration_id: string;
  remote_id: string;
  remote_key: string;
  remote_name: string;
  query: string;
  position: number;
  last_sync_at: string | null;
  last_sync_error: string | null;
  created_at: string;
}

const SELECT_SOURCES = `
  SELECT s.*, i.kind AS integration_kind, i.name AS integration_name,
         (SELECT COUNT(*) FROM tickets t WHERE t.source_id = s.id) AS ticket_count
  FROM ticket_sources s JOIN integrations i ON i.id = s.integration_id`;

type SourceListRow = SourceRow & {
  integration_kind: IntegrationKind;
  integration_name: string;
  ticket_count: number;
};

const toSource = (r: SourceListRow): TicketSource => ({
  id: r.id,
  projectId: r.project_id,
  integrationId: r.integration_id,
  integrationKind: r.integration_kind,
  integrationName: r.integration_name,
  remoteId: r.remote_id,
  remoteKey: r.remote_key,
  remoteName: r.remote_name,
  query: r.query,
  lastSyncAt: r.last_sync_at,
  lastSyncError: r.last_sync_error,
  ticketCount: r.ticket_count,
});

export function listSources(db: Db, projectId: string): TicketSource[] {
  const rows = db
    .prepare(`${SELECT_SOURCES} WHERE s.project_id = ? ORDER BY s.position, s.created_at`)
    .all(projectId) as SourceListRow[];
  return rows.map(toSource);
}

export function findSourceRow(db: Db, id: string): SourceRow | undefined {
  return db.prepare('SELECT * FROM ticket_sources WHERE id = ?').get(id) as SourceRow | undefined;
}

export function sourceExists(db: Db, projectId: string, integrationId: string, remoteId: string): boolean {
  return (
    db
      .prepare('SELECT 1 FROM ticket_sources WHERE project_id = ? AND integration_id = ? AND remote_id = ?')
      .get(projectId, integrationId, remoteId) !== undefined
  );
}

export function insertSource(
  db: Db,
  input: {
    projectId: string;
    integrationId: string;
    remoteId: string;
    remoteKey: string;
    remoteName: string;
    query: string;
  },
): string {
  const id = uuidv7();
  const position = (
    db
      .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM ticket_sources WHERE project_id = ?')
      .get(input.projectId) as { next: number }
  ).next;
  db.prepare(
    `INSERT INTO ticket_sources (id, project_id, integration_id, remote_id, remote_key, remote_name, query, position, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.integrationId,
    input.remoteId,
    input.remoteKey,
    input.remoteName,
    input.query,
    position,
    nowIso(),
  );
  return id;
}

export function deleteSource(db: Db, id: string): boolean {
  return db.prepare('DELETE FROM ticket_sources WHERE id = ?').run(id).changes > 0;
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

/** Ticket tel qu'un connecteur le rapporte, avant son enregistrement. */
export interface TicketRecord {
  remoteId: string;
  key: string;
  title: string;
  status: string;
  statusCategory: TicketStatusCategory;
  type: string;
  priority: string;
  assignee: string | null;
  assignedToMe: boolean;
  description: string;
  url: string;
  createdAt: string | null;
  updatedAt: string | null;
}

/** Remplace la copie locale d'une source par les tickets reçus, et note l'actualisation. */
export function replaceTickets(db: Db, sourceId: string, tickets: readonly TicketRecord[]): void {
  const now = nowIso();
  const upsert = db.prepare(
    `INSERT INTO tickets (id, source_id, remote_id, remote_key, title, title_search, status, status_category, type,
                          priority, assignee, assigned_to_me, description, url, created_remote, updated_remote, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source_id, remote_id) DO UPDATE SET
       remote_key = excluded.remote_key, title = excluded.title, title_search = excluded.title_search,
       status = excluded.status, status_category = excluded.status_category, type = excluded.type,
       priority = excluded.priority, assignee = excluded.assignee, assigned_to_me = excluded.assigned_to_me,
       description = excluded.description, url = excluded.url, created_remote = excluded.created_remote,
       updated_remote = excluded.updated_remote, synced_at = excluded.synced_at`,
  );
  db.transaction(() => {
    for (const t of tickets) {
      upsert.run(
        uuidv7(),
        sourceId,
        t.remoteId,
        t.key,
        t.title,
        foldText(`${t.key} ${t.title}`),
        t.status,
        t.statusCategory,
        t.type,
        t.priority,
        t.assignee,
        t.assignedToMe ? 1 : 0,
        t.description,
        t.url,
        t.createdAt,
        t.updatedAt,
        now,
      );
    }
    // Les tickets qui ne sont plus renvoyés (supprimés, déplacés, hors du filtre) quittent la copie locale.
    db.prepare(
      `DELETE FROM tickets WHERE source_id = ? AND remote_id NOT IN (SELECT value FROM json_each(?))`,
    ).run(sourceId, JSON.stringify(tickets.map((t) => t.remoteId)));
    db.prepare('UPDATE ticket_sources SET last_sync_at = ?, last_sync_error = NULL WHERE id = ?').run(
      now,
      sourceId,
    );
  })();
}

export function setSourceError(db: Db, sourceId: string, message: string): void {
  db.prepare('UPDATE ticket_sources SET last_sync_error = ? WHERE id = ?').run(message, sourceId);
}

interface TicketRow {
  id: string;
  source_id: string;
  kind: IntegrationKind;
  remote_key: string;
  title: string;
  status: string;
  status_category: TicketStatusCategory;
  type: string;
  priority: string;
  assignee: string | null;
  assigned_to_me: number;
  url: string;
  created_remote: string | null;
  updated_remote: string | null;
}

const toTicket = (r: TicketRow): Ticket => ({
  id: r.id,
  sourceId: r.source_id,
  kind: r.kind,
  key: r.remote_key,
  title: r.title,
  status: r.status,
  statusCategory: r.status_category,
  type: r.type,
  priority: r.priority,
  assignee: r.assignee,
  assignedToMe: r.assigned_to_me === 1,
  url: r.url,
  createdAt: r.created_remote,
  updatedAt: r.updated_remote,
});

const SELECT_TICKETS = `
  SELECT t.id, t.source_id, i.kind, t.remote_key, t.title, t.status, t.status_category, t.type, t.priority,
         t.assignee, t.assigned_to_me, t.url, t.created_remote, t.updated_remote
  FROM tickets t
  JOIN ticket_sources s ON s.id = t.source_id
  JOIN integrations i ON i.id = s.integration_id`;

/** Tickets des sources d'un projet, les plus récemment modifiés d'abord. */
export function listTickets(db: Db, projectId: string): Ticket[] {
  const rows = db
    .prepare(
      `${SELECT_TICKETS} WHERE s.project_id = ?
       ORDER BY COALESCE(t.updated_remote, t.synced_at) DESC, t.remote_key`,
    )
    .all(projectId) as TicketRow[];
  return rows.map(toTicket);
}

export function findTicket(db: Db, id: string): TicketDetail | undefined {
  const row = db
    .prepare(
      `SELECT t.id, t.source_id, i.kind, t.remote_key, t.title, t.status, t.status_category, t.type, t.priority,
              t.assignee, t.assigned_to_me, t.url, t.created_remote, t.updated_remote, t.description,
              s.remote_name AS source_name
       FROM tickets t
       JOIN ticket_sources s ON s.id = t.source_id
       JOIN integrations i ON i.id = s.integration_id
       WHERE t.id = ?`,
    )
    .get(id) as (TicketRow & { description: string; source_name: string }) | undefined;
  return row && { ...toTicket(row), description: row.description, sourceName: row.source_name };
}
