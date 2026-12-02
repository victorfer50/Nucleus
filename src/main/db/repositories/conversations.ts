import type { Conversation, ConversationTicket } from '../../../shared/types';
import { foldText } from '../../../shared/text';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

interface ConversationRow {
  id: string;
  project_id: string;
  agent_id: string | null;
  agent_name_snapshot: string | null;
  title: string;
  pinned: number;
  status: Conversation['status'];
  created_at: string;
  updated_at: string;
  last_message_at: string | null;
  message_count: number;
  folder_id: string | null;
  ticket_json: string | null;
}

function parseTicket(json: string | null): ConversationTicket | null {
  if (!json) return null;
  try {
    const t = JSON.parse(json) as Partial<ConversationTicket>;
    return t.kind && typeof t.key === 'string' && typeof t.title === 'string' && typeof t.url === 'string'
      ? { kind: t.kind, key: t.key, title: t.title, url: t.url }
      : null;
  } catch {
    return null;
  }
}

const toConversation = (r: ConversationRow): Conversation => ({
  id: r.id,
  projectId: r.project_id,
  agentId: r.agent_id,
  agentNameSnapshot: r.agent_name_snapshot,
  title: r.title,
  pinned: r.pinned === 1,
  status: r.status,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  lastMessageAt: r.last_message_at ?? r.created_at,
  messageCount: r.message_count,
  folderId: r.folder_id,
  ticket: parseTicket(r.ticket_json),
});

const SELECT_CONVERSATIONS = `
  SELECT c.id, c.project_id, c.agent_id, c.agent_name_snapshot, c.title, c.pinned, c.status,
         c.created_at, c.updated_at, c.last_message_at, c.folder_id, c.ticket_json,
         (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
  FROM conversations c`;

/** Filtre SQL (alias `c`) et ses paramètres. */
export interface Filter {
  sql: string;
  params: unknown[];
}

/** Portée résolue : tout (projets actifs), un projet, ou une liste d'agents (un agent et sa branche). */
export type ResolvedScope =
  { kind: 'all' } | { kind: 'project'; id: string } | { kind: 'agents'; ids: string[] };

export function scopeFilter(scope: ResolvedScope): Filter {
  switch (scope.kind) {
    case 'all':
      return { sql: `c.project_id IN (SELECT id FROM projects WHERE status = 'active')`, params: [] };
    case 'project':
      return { sql: 'c.project_id = ?', params: [scope.id] };
    case 'agents':
      return { sql: 'c.agent_id IN (SELECT value FROM json_each(?))', params: [JSON.stringify(scope.ids)] };
  }
}

function combine(filters: Filter[]): Filter {
  return {
    sql: filters.map((f) => `(${f.sql})`).join(' AND ') || '1',
    params: filters.flatMap((f) => f.params),
  };
}

export function findConversation(db: Db, id: string): Conversation | undefined {
  const row = db.prepare(`${SELECT_CONVERSATIONS} WHERE c.id = ?`).get(id) as ConversationRow | undefined;
  return row && toConversation(row);
}

export function findConversations(db: Db, ids: readonly string[]): Conversation[] {
  if (ids.length === 0) return [];
  const rows = db
    .prepare(`${SELECT_CONVERSATIONS} WHERE c.id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(ids)) as ConversationRow[];
  return rows.map(toConversation);
}

/** Curseur de pagination : dernière activité et identifiant du dernier élément de la page. */
const encodeCursor = (c: Conversation) => `${c.lastMessageAt}|${c.id}`;
function decodeCursor(cursor: string): [string, string] | null {
  const [at, id] = cursor.split('|');
  return at && id ? [at, id] : null;
}

export function listConversationRows(
  db: Db,
  filters: Filter[],
  cursor: string | null,
  limit: number,
): { items: Conversation[]; nextCursor: string | null; total: number } {
  const total = countConversations(db, filters);
  const after = cursor ? decodeCursor(cursor) : null;
  const page = combine(
    after ? [...filters, { sql: '(c.last_message_at, c.id) < (?, ?)', params: after }] : filters,
  );
  const rows = db
    .prepare(`${SELECT_CONVERSATIONS} WHERE ${page.sql} ORDER BY c.last_message_at DESC, c.id DESC LIMIT ?`)
    .all(...page.params, limit + 1) as ConversationRow[];
  const items = rows.slice(0, limit).map(toConversation);
  return { items, nextCursor: rows.length > limit ? encodeCursor(items[items.length - 1]!) : null, total };
}

export function countConversations(db: Db, filters: Filter[]): number {
  const where = combine(filters);
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM conversations c WHERE ${where.sql}`).get(...where.params) as {
      n: number;
    }
  ).n;
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (ch) => `\\${ch}`);

/** Conversations dont le titre contient le texte (sans accents ni casse), les plus récentes d'abord. */
export function searchTitles(db: Db, filters: Filter[], text: string, limit: number): Conversation[] {
  const where = combine([
    ...filters,
    { sql: "c.title_search LIKE ? ESCAPE '\\'", params: [`%${escapeLike(foldText(text))}%`] },
  ]);
  const rows = db
    .prepare(`${SELECT_CONVERSATIONS} WHERE ${where.sql} ORDER BY c.last_message_at DESC, c.id DESC LIMIT ?`)
    .all(...where.params, limit) as ConversationRow[];
  return rows.map(toConversation);
}

/**
 * Requête plein texte : chaque mot devient un préfixe (« deploi » trouve « déploiement »).
 * Les mots sont mis entre guillemets : aucun opérateur FTS5 ne peut être injecté.
 */
export function ftsQuery(text: string): string | null {
  const words = foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 12);
  return words.length ? words.map((w) => `"${w}"*`).join(' ') : null;
}

/** Messages correspondant à la recherche : un extrait par conversation, les plus récentes d'abord. */
export function searchMessages(
  db: Db,
  filters: Filter[],
  text: string,
  start: string,
  end: string,
  limit: number,
): Map<string, string> {
  const query = ftsQuery(text);
  const excerpts = new Map<string, string>();
  if (!query) return excerpts;
  const where = combine(filters);
  const rows = db
    .prepare(
      `SELECT m.conversation_id AS id, snippet(messages_fts, 0, ?, ?, '…', 14) AS excerpt
       FROM messages_fts
       JOIN messages m ON m.seq = messages_fts.rowid
       JOIN conversations c ON c.id = m.conversation_id
       WHERE messages_fts MATCH ? AND ${where.sql}
       ORDER BY c.last_message_at DESC, m.seq DESC
       LIMIT ?`,
    )
    .all(start, end, query, ...where.params, limit * 8) as { id: string; excerpt: string }[];
  for (const row of rows) {
    if (!excerpts.has(row.id)) excerpts.set(row.id, row.excerpt);
    if (excerpts.size > limit) break;
  }
  return excerpts;
}

export interface ConversationInsert {
  projectId: string;
  agentId: string | null;
  title: string;
  createdAt?: string;
  pinned?: boolean;
  status?: Conversation['status'];
  ticket?: ConversationTicket | null;
}

export function insertConversation(db: Db, input: ConversationInsert): string {
  const id = uuidv7();
  const now = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO conversations (id, project_id, agent_id, title, title_search, pinned, status, created_at, updated_at, last_message_at, ticket_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.agentId,
    input.title,
    foldText(input.title),
    input.pinned ? 1 : 0,
    input.status ?? 'active',
    now,
    now,
    now,
    input.ticket ? JSON.stringify(input.ticket) : null,
  );
  return id;
}

export function renameConversationRow(db: Db, id: string, title: string): boolean {
  return (
    db
      .prepare('UPDATE conversations SET title = ?, title_search = ?, updated_at = ? WHERE id = ?')
      .run(title, foldText(title), nowIso(), id).changes > 0
  );
}

export function setConversationFlags(
  db: Db,
  id: string,
  flags: { pinned?: boolean; status?: Conversation['status'] },
): boolean {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (flags.pinned !== undefined) {
    sets.push('pinned = ?');
    values.push(flags.pinned ? 1 : 0);
  }
  if (flags.status !== undefined) {
    sets.push('status = ?');
    values.push(flags.status);
  }
  sets.push('updated_at = ?');
  values.push(nowIso());
  return (
    db.prepare(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`).run(...values, id).changes > 0
  );
}

/** Range la conversation dans un dossier (null : non classée). */
export function setConversationFolderRow(db: Db, id: string, folderId: string | null): boolean {
  return db.prepare('UPDATE conversations SET folder_id = ? WHERE id = ?').run(folderId, id).changes > 0;
}

/** Supprime la conversation ; ses messages et leur index suivent (ON DELETE CASCADE, déclencheurs FTS). */
export function deleteConversationRow(db: Db, id: string): boolean {
  return db.prepare('DELETE FROM conversations WHERE id = ?').run(id).changes > 0;
}
