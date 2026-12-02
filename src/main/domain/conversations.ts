// Règles métier des conversations : portée, création au premier message, épingle, archivage, recherche.
import { ticketTitle, titleFromMessage } from '../../shared/text';
import {
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  type Conversation,
  type ConversationPage,
  type ConversationQuery,
  type ConversationScope,
  type ConversationSearchResult,
  type ConversationStats,
  type Message,
  type MessagePage,
  type NewConversation,
} from '../../shared/types';
import type { Db } from '../db/connection';
import { UserError } from '../errors';
import { branchIds, findAgent } from '../db/repositories/agents';
import {
  countConversations,
  deleteConversationRow,
  findConversation,
  findConversations,
  insertConversation,
  listConversationRows,
  renameConversationRow,
  scopeFilter,
  searchMessages,
  searchTitles,
  setConversationFlags,
  type Filter,
  type ResolvedScope,
} from '../db/repositories/conversations';
import { findMessageRow, insertMessage, listMessageRows, showVersion } from '../db/repositories/messages';
import { HierarchyError } from './agents';
import { NotFoundError, getProject } from './projects';

export const PAGE_SIZE = 100;
export const MESSAGE_PAGE_SIZE = 100;
export const SEARCH_LIMIT = 200;

export class ConversationError extends UserError {}

/** Une portée « agent » couvre l'agent et tous ses sous-agents. */
function resolveScope(db: Db, scope: ConversationScope): ResolvedScope {
  if (scope.kind === 'agent') return { kind: 'agents', ids: branchIds(db, scope.id) };
  return scope;
}

const statusFilter = (status: Conversation['status']): Filter => ({ sql: 'c.status = ?', params: [status] });

export function getConversation(db: Db, id: string): Conversation {
  const conversation = findConversation(db, id);
  if (!conversation) throw new NotFoundError('Cette conversation n’existe plus.');
  return conversation;
}

export function listConversations(db: Db, query: ConversationQuery): ConversationPage {
  const filters = [scopeFilter(resolveScope(db, query.scope)), statusFilter(query.status)];
  if (query.pinned !== undefined) filters.push({ sql: 'c.pinned = ?', params: [query.pinned ? 1 : 0] });
  if (query.filed !== undefined) {
    filters.push({ sql: query.filed ? 'c.folder_id IS NOT NULL' : 'c.folder_id IS NULL', params: [] });
  }
  return listConversationRows(db, filters, query.cursor ?? null, Math.min(query.limit ?? PAGE_SIZE, 1000));
}

export function conversationStats(db: Db, scope: ConversationScope): ConversationStats {
  const base = scopeFilter(resolveScope(db, scope));
  return {
    active: countConversations(db, [base, statusFilter('active')]),
    archived: countConversations(db, [base, statusFilter('archived')]),
  };
}

/**
 * Recherche dans les titres et dans le contenu des messages, sans accents ni casse.
 * Les conversations sont renvoyées de la plus récente à la plus ancienne, avec un extrait du message trouvé.
 */
export function searchConversations(
  db: Db,
  text: string,
  scope: ConversationScope,
  status: Conversation['status'],
): ConversationSearchResult {
  if (!text.trim()) return { hits: [], truncated: false };
  const filters = [scopeFilter(resolveScope(db, scope)), statusFilter(status)];
  const byTitle = searchTitles(db, filters, text, SEARCH_LIMIT + 1);
  const excerpts = searchMessages(db, filters, text, HIGHLIGHT_START, HIGHLIGHT_END, SEARCH_LIMIT + 1);

  const conversations = new Map(byTitle.map((c) => [c.id, c]));
  const missing = [...excerpts.keys()].filter((id) => !conversations.has(id));
  for (const c of findConversations(db, missing)) conversations.set(c.id, c);

  const hits = [...conversations.values()]
    .sort((a, b) =>
      a.lastMessageAt === b.lastMessageAt
        ? a.id < b.id
          ? 1
          : -1
        : a.lastMessageAt < b.lastMessageAt
          ? 1
          : -1,
    )
    .map((conversation) => ({ conversation, excerpt: excerpts.get(conversation.id) ?? null }));
  return { hits: hits.slice(0, SEARCH_LIMIT), truncated: hits.length > SEARCH_LIMIT };
}

/** Vérifie qu'on peut écrire dans ce projet (et à cet agent). */
function checkTarget(db: Db, projectId: string, agentId: string | null): void {
  const project = getProject(db, projectId);
  if (project.status === 'archived') {
    throw new ConversationError('Ce projet est archivé : restaurez-le pour reprendre ses conversations.');
  }
  if (agentId === null) return;
  const agent = findAgent(db, agentId);
  if (!agent) throw new NotFoundError('Cet agent n’existe plus.');
  if (agent.projectId !== projectId) throw new HierarchyError('Cet agent n’appartient pas à ce projet.');
}

/** Crée la conversation avec son premier message, dont elle tire son titre. */
export function createConversation(db: Db, input: NewConversation): Conversation {
  const id = db.transaction(() => {
    checkTarget(db, input.projectId, input.agentId);
    const conversationId = insertConversation(db, {
      projectId: input.projectId,
      agentId: input.agentId,
      title: input.ticket ? ticketTitle(input.ticket) : titleFromMessage(input.text),
      ticket: input.ticket ?? null,
    });
    insertMessage(db, { conversationId, role: 'user', content: input.text });
    return conversationId;
  })();
  return getConversation(db, id);
}

export function renameConversation(db: Db, id: string, title: string): Conversation {
  if (!renameConversationRow(db, id, title)) throw new NotFoundError('Cette conversation n’existe plus.');
  return getConversation(db, id);
}

export function setConversationPinned(db: Db, id: string, pinned: boolean): Conversation {
  const conversation = getConversation(db, id);
  if (pinned && conversation.status === 'archived') {
    throw new ConversationError('Désarchivez la conversation pour l’épingler.');
  }
  setConversationFlags(db, id, { pinned });
  return getConversation(db, id);
}

/** Archiver retire l'épingle : une conversation archivée quitte toutes les listes actives. */
export function setConversationArchived(db: Db, id: string, archived: boolean): Conversation {
  getConversation(db, id);
  setConversationFlags(db, id, archived ? { status: 'archived', pinned: false } : { status: 'active' });
  return getConversation(db, id);
}

/**
 * Archive les conversations actives, non épinglées, sans activité depuis `days` jours
 * (Réglages › Conversations). Renvoie le nombre de conversations archivées.
 */
export function autoArchiveInactive(db: Db, days: number, now = new Date()): number {
  if (days <= 0) return 0;
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
  return db
    .prepare(
      `UPDATE conversations SET status = 'archived', updated_at = ?
       WHERE status = 'active' AND pinned = 0 AND COALESCE(last_message_at, created_at) < ?`,
    )
    .run(now.toISOString(), cutoff).changes;
}

export function removeConversation(db: Db, id: string): { messages: number } {
  return db.transaction(() => {
    const { messageCount } = getConversation(db, id);
    deleteConversationRow(db, id);
    return { messages: messageCount };
  })();
}

/** Fil affiché d'une conversation : derniers messages, ou ceux qui précèdent le curseur. */
export function listMessages(db: Db, conversationId: string, cursor: string | null): MessagePage {
  getConversation(db, conversationId);
  return listMessageRows(db, conversationId, cursor, MESSAGE_PAGE_SIZE);
}

/** Affiche la version précédente (-1) ou suivante (+1) d'un message ; renvoie le nouveau fil affiché. */
export function showMessageVersion(db: Db, messageId: string, offset: -1 | 1): MessagePage {
  return db.transaction(() => {
    const message = findMessageRow(db, messageId);
    if (!message) throw new NotFoundError('Ce message n’existe plus.');
    if (!showVersion(db, messageId, offset)) throw new ConversationError('Cette version n’existe pas.');
    return listMessageRows(db, message.conversation_id, null, MESSAGE_PAGE_SIZE);
  })();
}

/** Enregistre un message de l'utilisateur. La réponse de l'agent arrivera avec l'intégration IA (phase 6). */
export function sendMessage(db: Db, conversationId: string, text: string): Message {
  return db.transaction(() => {
    const conversation = getConversation(db, conversationId);
    if (conversation.status === 'archived') {
      throw new ConversationError('Cette conversation est archivée : désarchivez-la pour la reprendre.');
    }
    checkTarget(db, conversation.projectId, null);
    return insertMessage(db, { conversationId, role: 'user', content: text });
  })();
}
