// Messages d'une conversation. Ils forment un arbre (migration 003) : chaque message a pour parent le
// message précédent du fil, et les messages qui partagent un même parent sont des versions les uns des
// autres (modifier un message ou recommencer une réponse ajoute une version, sans rien effacer).
// Le fil affiché va de la racine jusqu'au message `current_leaf_id` de la conversation.
import type { Message } from '../../../shared/types';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

export interface MessageRow {
  seq: number;
  id: string;
  conversation_id: string;
  parent_id: string | null;
  active_child_id: string | null;
  role: Message['role'];
  content: string;
  content_json: string | null;
  agent_id: string | null;
  provider: string | null;
  model: string | null;
  status: Message['status'];
  error: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  created_at: string;
}

/** Ligne lue avec son rang parmi les versions du même message. */
interface VersionedRow extends MessageRow {
  version_index: number;
  version_count: number;
}

/**
 * Données brutes d'une réponse, conservées dans `content_json` :
 * les blocs du fournisseur (renvoyés tels quels au tour suivant, raisonnement compris),
 * le motif de fin et l'empreinte des instructions système en vigueur.
 */
export interface ReplyData {
  blocks?: unknown[];
  stopReason?: string | null;
  systemHash?: string;
  reasoning?: string | null;
}

export function parseReplyData(json: string | null): ReplyData {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' ? (value as ReplyData) : {};
  } catch {
    return {};
  }
}

export const toMessage = (r: VersionedRow): Message => {
  const data = r.role === 'assistant' ? parseReplyData(r.content_json) : {};
  return {
    id: r.id,
    conversationId: r.conversation_id,
    role: r.role,
    content: r.content,
    agentId: r.agent_id,
    model: r.model,
    status: r.status,
    error: r.error,
    createdAt: r.created_at,
    reasoning: data.reasoning ?? null,
    stopReason: data.stopReason ?? null,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    versionIndex: r.version_index,
    versionCount: r.version_count,
  };
};

/** Colonnes d'un message (alias `m`), avec son rang parmi ses versions. */
const VERSIONED_COLUMNS = `m.*,
  (SELECT COUNT(*) FROM messages s
   WHERE s.conversation_id = m.conversation_id AND s.parent_id IS m.parent_id AND s.seq <= m.seq) AS version_index,
  (SELECT COUNT(*) FROM messages s
   WHERE s.conversation_id = m.conversation_id AND s.parent_id IS m.parent_id) AS version_count`;

export function findMessageRow(db: Db, id: string): MessageRow | undefined {
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow | undefined;
}

export function findMessage(db: Db, id: string): Message | undefined {
  const row = db.prepare(`SELECT ${VERSIONED_COLUMNS} FROM messages m WHERE m.id = ?`).get(id) as
    VersionedRow | undefined;
  return row && toMessage(row);
}

/** Dernier message du fil affiché d'une conversation (null si elle est vide). */
export function currentLeafId(db: Db, conversationId: string): string | null {
  const row = db.prepare('SELECT current_leaf_id FROM conversations WHERE id = ?').get(conversationId) as
    { current_leaf_id: string | null } | undefined;
  return row?.current_leaf_id ?? null;
}

function setCurrentLeaf(db: Db, conversationId: string, leafId: string | null): void {
  db.prepare('UPDATE conversations SET current_leaf_id = ? WHERE id = ?').run(leafId, conversationId);
}

/**
 * Fil menant à `lastId`, de la racine jusqu'à lui (au plus `limit` messages, les plus récents).
 * `hasOlder` : des messages plus anciens existent au-delà de la limite.
 */
function pathTo(db: Db, lastId: string, limit: number): { rows: VersionedRow[]; hasOlder: boolean } {
  const rows = db
    .prepare(
      `WITH RECURSIVE path(id, depth) AS (
         SELECT ?, 0
         UNION ALL
         SELECT m.parent_id, path.depth + 1 FROM path JOIN messages m ON m.id = path.id
         WHERE m.parent_id IS NOT NULL AND path.depth < ?
       )
       SELECT ${VERSIONED_COLUMNS} FROM path JOIN messages m ON m.id = path.id ORDER BY path.depth DESC`,
    )
    .all(lastId, limit) as VersionedRow[];
  return rows.length > limit ? { rows: rows.slice(1), hasOlder: true } : { rows, hasOlder: false };
}

/**
 * Page du fil affiché, du plus ancien au plus récent : les derniers messages, ou ceux qui précèdent
 * `beforeId` (curseur = identifiant du plus ancien message déjà chargé).
 */
export function listMessageRows(
  db: Db,
  conversationId: string,
  beforeId: string | null,
  limit: number,
): { items: Message[]; olderCursor: string | null } {
  let last: string | null;
  if (beforeId) {
    const before = findMessageRow(db, beforeId);
    last = before?.conversation_id === conversationId ? before.parent_id : null;
  } else {
    last = currentLeafId(db, conversationId);
  }
  if (!last) return { items: [], olderCursor: null };
  const { rows, hasOlder } = pathTo(db, last, limit);
  return { items: rows.map(toMessage), olderCursor: hasOlder ? rows[0]!.id : null };
}

/** Fil complet menant à `lastId` (racine comprise), avec les données brutes des réponses. */
export function pathRows(db: Db, lastId: string): MessageRow[] {
  return pathTo(db, lastId, Number.MAX_SAFE_INTEGER).rows;
}

/** Fil affiché complet d'une conversation, dans l'ordre. */
export function threadRows(db: Db, conversationId: string): MessageRow[] {
  const leaf = currentLeafId(db, conversationId);
  return leaf ? pathRows(db, leaf) : [];
}

export interface MessageInsert {
  conversationId: string;
  role: Message['role'];
  content: string;
  /** Message précédent ; par défaut, le dernier du fil affiché (ajout à la suite). */
  parentId?: string | null;
  agentId?: string | null;
  provider?: string | null;
  model?: string | null;
  status?: Message['status'];
  createdAt?: string;
}

/**
 * Ajoute un message, qui devient le dernier du fil affiché, et met à jour la dernière activité de la
 * conversation. Avec un `parentId` qui a déjà des suites, le message en devient une nouvelle version.
 */
export function insertMessage(db: Db, input: MessageInsert): Message {
  const id = uuidv7();
  const at = input.createdAt ?? nowIso();
  const parentId = input.parentId === undefined ? currentLeafId(db, input.conversationId) : input.parentId;
  db.prepare(
    `INSERT INTO messages (id, conversation_id, parent_id, role, content, agent_id, provider, model, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.conversationId,
    parentId,
    input.role,
    input.content,
    input.agentId ?? null,
    input.provider ?? null,
    input.model ?? null,
    input.status ?? 'complete',
    at,
  );
  if (parentId) db.prepare('UPDATE messages SET active_child_id = ? WHERE id = ?').run(id, parentId);
  db.prepare(
    `UPDATE conversations SET current_leaf_id = ?, last_message_at = MAX(COALESCE(last_message_at, ''), ?), updated_at = ?
     WHERE id = ?`,
  ).run(id, at, at, input.conversationId);
  return findMessage(db, id)!;
}

/**
 * Affiche une autre version d'un message (`offset` : -1 précédente, +1 suivante). Le fil suit ensuite,
 * à chaque étape, la suite affichée en dernier sous chaque message (à défaut, la plus récente) :
 * on retrouve une version telle qu'on l'avait laissée. Renvoie false si cette version n'existe pas.
 */
export function showVersion(db: Db, messageId: string, offset: number): boolean {
  const message = findMessageRow(db, messageId);
  if (!message) return false;
  const siblings = db
    .prepare('SELECT id FROM messages WHERE conversation_id = ? AND parent_id IS ? ORDER BY seq')
    .all(message.conversation_id, message.parent_id) as { id: string }[];
  const target = siblings[siblings.findIndex((s) => s.id === messageId) + offset];
  if (!target) return false;
  if (message.parent_id) {
    db.prepare('UPDATE messages SET active_child_id = ? WHERE id = ?').run(target.id, message.parent_id);
  }
  const next = db.prepare(
    `SELECT COALESCE(
       (SELECT c.id FROM messages c WHERE c.id = p.active_child_id AND c.parent_id = p.id),
       (SELECT c.id FROM messages c WHERE c.parent_id = p.id ORDER BY c.seq DESC LIMIT 1)
     ) AS id
     FROM messages p WHERE p.id = ?`,
  );
  let leaf = target.id;
  for (let depth = 0; depth < 100_000; depth++) {
    const child = (next.get(leaf) as { id: string | null } | undefined)?.id;
    if (!child) break;
    leaf = child;
  }
  setCurrentLeaf(db, message.conversation_id, leaf);
  return true;
}

export interface ReplyCompletion {
  content: string;
  status: 'complete' | 'error';
  error: string | null;
  data: ReplyData;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
}

/** Enregistre le résultat final d'une réponse (texte, blocs bruts, consommation). */
/** Renvoie undefined si le message n'existe plus (conversation supprimée pendant la rédaction). */
export function completeReply(db: Db, id: string, result: ReplyCompletion): Message | undefined {
  db.prepare(
    `UPDATE messages SET content = ?, content_json = ?, status = ?, error = ?, model = COALESCE(?, model),
            input_tokens = ?, output_tokens = ?
     WHERE id = ?`,
  ).run(
    result.content,
    JSON.stringify(result.data),
    result.status,
    result.error,
    result.model,
    result.inputTokens,
    result.outputTokens,
    id,
  );
  return findMessage(db, id);
}

/** Au démarrage : les réponses restées en cours (application fermée pendant la rédaction) passent en erreur. */
export function failInterruptedReplies(db: Db): number {
  return db
    .prepare(
      `UPDATE messages SET status = 'error', error = 'Réponse interrompue : l’application a été fermée.'
       WHERE status IN ('pending', 'streaming')`,
    )
    .run().changes;
}

/**
 * Supprime une réponse en échec restée vide et sans suite (avant de la remplacer par une nouvelle) :
 * elle n'a rien à conserver comme version. Le fil affiché revient alors à son parent.
 */
export function discardEmptyFailure(db: Db, messageId: string): boolean {
  const row = findMessageRow(db, messageId);
  if (!row || row.role !== 'assistant' || row.status !== 'error' || row.content.trim()) return false;
  if (db.prepare('SELECT 1 FROM messages WHERE parent_id = ? LIMIT 1').get(messageId)) return false;
  db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);
  if (currentLeafId(db, row.conversation_id) === messageId)
    setCurrentLeaf(db, row.conversation_id, row.parent_id);
  return true;
}
