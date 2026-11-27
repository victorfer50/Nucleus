import type { Message } from '../../../shared/types';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

export interface MessageRow {
  seq: number;
  id: string;
  conversation_id: string;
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

export const toMessage = (r: MessageRow): Message => {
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
  };
};

export function findMessage(db: Db, id: string): Message | undefined {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow | undefined;
  return row && toMessage(row);
}

/** Derniers messages (avant `beforeSeq`), renvoyés du plus ancien au plus récent. */
export function listMessageRows(
  db: Db,
  conversationId: string,
  beforeSeq: number | null,
  limit: number,
): { items: Message[]; olderCursor: string | null } {
  const rows = db
    .prepare(`SELECT * FROM messages WHERE conversation_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`)
    .all(conversationId, beforeSeq ?? Number.MAX_SAFE_INTEGER, limit + 1) as MessageRow[];
  const page = rows.slice(0, limit);
  return {
    items: page.reverse().map(toMessage),
    olderCursor: rows.length > limit ? String(page[0]!.seq) : null,
  };
}

/** Historique complet d'une conversation, dans l'ordre, avec les données brutes des réponses. */
export function historyRows(db: Db, conversationId: string): MessageRow[] {
  return db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq')
    .all(conversationId) as MessageRow[];
}

export interface MessageInsert {
  conversationId: string;
  role: Message['role'];
  content: string;
  agentId?: string | null;
  provider?: string | null;
  model?: string | null;
  status?: Message['status'];
  createdAt?: string;
}

/** Ajoute un message et met à jour la dernière activité de sa conversation. */
export function insertMessage(db: Db, input: MessageInsert): Message {
  const id = uuidv7();
  const at = input.createdAt ?? nowIso();
  db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, agent_id, provider, model, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.conversationId,
    input.role,
    input.content,
    input.agentId ?? null,
    input.provider ?? null,
    input.model ?? null,
    input.status ?? 'complete',
    at,
  );
  db.prepare(
    `UPDATE conversations SET last_message_at = MAX(COALESCE(last_message_at, ''), ?), updated_at = ? WHERE id = ?`,
  ).run(at, at, input.conversationId);
  return findMessage(db, id)!;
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

/** Supprime les réponses en échec et vides à la fin d'une conversation (avant de réessayer). */
export function deleteEmptyFailedTail(db: Db, conversationId: string): number {
  let removed = 0;
  for (;;) {
    const last = db
      .prepare(
        'SELECT id, role, status, content FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1',
      )
      .get(conversationId) as { id: string; role: string; status: string; content: string } | undefined;
    if (!last || last.role !== 'assistant' || last.status !== 'error' || last.content.trim()) return removed;
    db.prepare('DELETE FROM messages WHERE id = ?').run(last.id);
    removed++;
  }
}
