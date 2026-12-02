// Contexte envoyé au fournisseur : instructions système de l'agent, réglages hérités (décision D10)
// et historique de la conversation.
//
// L'historique est « en ajout seul » : chaque tour est renvoyé exactement comme la première fois,
// blocs de réflexion compris (ils sont liés à la conversation qui les a produits). Les réponses en échec
// sont toujours écartées, de la même façon d'un tour à l'autre. Si les instructions système changent,
// la réflexion des tours produits sous les anciennes est retirée en tête d'historique, jamais au milieu.
import { createHash } from 'node:crypto';
import { DEFAULT_MODEL, type Effort } from '../../shared/catalog';
import type { Conversation, Project } from '../../shared/types';
import type { Db } from '../db/connection';
import { findAgent } from '../db/repositories/agents';
import { findAgentType } from '../db/repositories/agentTypes';
import { currentLeafId, parseReplyData, pathRows, type MessageRow } from '../db/repositories/messages';
import { ConversationError, getConversation } from '../domain/conversations';
import { getProject } from '../domain/projects';
import type { ChatRequest, ProviderMessage } from './provider';

/** Longueur maximale de réponse quand aucun agent de la chaîne ne la fixe (réflexion comprise). */
export const DEFAULT_MAX_TOKENS = 16_000;

export interface EffectiveConfig {
  model: string;
  effort: Effort | null;
  maxTokens: number;
}

/** Réglages effectifs d'un agent : chaque champ vide hérite du plus proche parent qui le définit. */
export function effectiveAgentConfig(db: Db, agentId: string): EffectiveConfig {
  let model: string | null = null;
  let effort: Effort | null = null;
  let maxTokens: number | null = null;
  let current = findAgent(db, agentId);
  for (let depth = 0; current && depth < 64; depth++) {
    model ??= current.config.model;
    effort ??= current.config.effort;
    maxTokens ??= current.config.maxTokens;
    current = current.parentId ? findAgent(db, current.parentId) : undefined;
  }
  return { model: model ?? DEFAULT_MODEL, effort, maxTokens: maxTokens ?? DEFAULT_MAX_TOKENS };
}

/** Instructions d'une conversation au niveau du projet (sans agent). */
export function projectSystemPrompt(project: Project): string {
  return [
    `Tu es l’assistant du projet « ${project.name} ».`,
    ...(project.description ? ['', `Description du projet : ${project.description}`] : []),
    '',
    'Règles :',
    '- Réponds en français, de façon concise.',
    '- Signale clairement tes hypothèses.',
  ].join('\n');
}

export const systemHashOf = (system: string) =>
  createHash('sha256').update(system).digest('hex').slice(0, 16);

const isThinking = (block: unknown) => {
  const type = (block as { type?: unknown } | null)?.type;
  return type === 'thinking' || type === 'redacted_thinking';
};

export function hasThinking(messages: ProviderMessage[]): boolean {
  return messages.some((m) => Array.isArray(m.content) && m.content.some(isThinking));
}

/** Historique sans aucun bloc de réflexion (récupération ponctuelle après un refus de l'API). */
export function stripThinking(messages: ProviderMessage[]): ProviderMessage[] {
  return messages.map((m) => {
    if (!Array.isArray(m.content)) return m;
    const kept = m.content.filter((b) => !isThinking(b));
    return { ...m, content: kept.length ? kept : '…' };
  });
}

/** Messages à envoyer, du plus ancien au plus récent. Fonction pure : testée unitairement. */
export function buildHistory(rows: MessageRow[], systemHash: string): ProviderMessage[] {
  const turns = rows.filter((r) => r.role === 'user' || (r.role === 'assistant' && r.status === 'complete'));

  // Dernier tour produit sous d'autres instructions : sa réflexion et celle des tours précédents sont retirées.
  let cut = -1;
  turns.forEach((row, i) => {
    if (row.role !== 'assistant') return;
    const data = parseReplyData(row.content_json);
    if (data.blocks?.length && data.systemHash !== systemHash) cut = i;
  });

  return turns.map((row, i): ProviderMessage => {
    if (row.role === 'user') return { role: 'user', content: row.content };
    const blocks = parseReplyData(row.content_json).blocks;
    // Réponse sans blocs (exemple rédigé à la main) : simple texte.
    if (!blocks?.length) return { role: 'assistant', content: row.content || '…' };
    const kept = i <= cut ? blocks.filter((b) => !isThinking(b)) : blocks;
    return { role: 'assistant', content: kept.length ? kept : row.content || '…' };
  });
}

export interface ReplyContext {
  conversation: Conversation;
  agentId: string | null;
  systemHash: string;
  request: ChatRequest;
}

/** Réglages › IA appliqués à toutes les réponses. */
export interface ReplyOptions {
  /** Instructions ajoutées avant celles de chaque agent (et avant celles de son type). */
  commonInstructions?: string;
  /** Modèle des conversations au niveau d'un projet. */
  projectModel?: string;
}

/**
 * Assemble les instructions dans l'ordre reçu, en ignorant les parties vides :
 * communes à tous, puis communes au type de l'agent, puis celles de l'agent (ou du projet).
 */
export function combineInstructions(...parts: (string | undefined)[]): string {
  return parts
    .map((p) => p?.trim() ?? '')
    .filter(Boolean)
    .join('\n\n');
}

export interface ReplySetup {
  conversation: Conversation;
  agentId: string | null;
  system: string;
  config: EffectiveConfig;
}

/** Vérifie qu'une réponse est possible dans cette conversation et renvoie instructions et réglages. */
export function replySetup(db: Db, conversationId: string, options: ReplyOptions = {}): ReplySetup {
  const conversation = getConversation(db, conversationId);
  if (conversation.status === 'archived') {
    throw new ConversationError('Cette conversation est archivée : désarchivez-la pour la reprendre.');
  }
  const project = getProject(db, conversation.projectId);
  if (project.status === 'archived') {
    throw new ConversationError('Ce projet est archivé : restaurez-le pour reprendre ses conversations.');
  }

  if (conversation.agentId) {
    const agent = findAgent(db, conversation.agentId);
    if (!agent) throw new ConversationError('L’agent de cette conversation n’existe plus.');
    if (agent.status === 'paused') {
      throw new ConversationError(`« ${agent.name} » est en pause : réactivez-le pour obtenir une réponse.`);
    }
    return {
      conversation,
      agentId: agent.id,
      system: combineInstructions(
        options.commonInstructions,
        findAgentType(db, agent.kind)?.instructions,
        agent.config.systemPrompt,
      ),
      config: effectiveAgentConfig(db, agent.id),
    };
  }
  if (conversation.agentNameSnapshot) {
    throw new ConversationError(
      `L’agent « ${conversation.agentNameSnapshot} » a été supprimé : cette conversation reste consultable, mais ne peut plus recevoir de réponse.`,
    );
  }
  return {
    conversation,
    agentId: null,
    system: combineInstructions(options.commonInstructions, projectSystemPrompt(project)),
    config: { model: options.projectModel ?? DEFAULT_MODEL, effort: null, maxTokens: DEFAULT_MAX_TOKENS },
  };
}

/**
 * Prépare la réponse au message `replyToId` (par défaut, le dernier du fil affiché), ou explique
 * pourquoi elle n'est pas possible. L'historique envoyé est le fil qui mène à ce message.
 */
export function buildReplyContext(
  db: Db,
  conversationId: string,
  replyToId?: string,
  options: ReplyOptions = {},
): ReplyContext {
  const { conversation, agentId, system, config } = replySetup(db, conversationId, options);
  const systemHash = systemHashOf(system);
  const lastId = replyToId ?? currentLeafId(db, conversationId);
  const messages = buildHistory(lastId ? pathRows(db, lastId) : [], systemHash);
  if (messages.at(-1)?.role !== 'user') {
    throw new ConversationError('Aucun message n’attend de réponse : écrivez d’abord un message.');
  }
  return {
    conversation,
    agentId,
    systemHash,
    request: { model: config.model, system, messages, effort: config.effort, maxTokens: config.maxTokens },
  };
}
