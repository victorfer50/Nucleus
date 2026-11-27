// Rédaction des réponses : une à la fois par conversation, en continu, interruptible.
// Le texte arrive par petits paquets (événements IPC regroupés) ; le résultat final est enregistré en base.
import type { AiEvent, Message } from '../../shared/types';
import type { Db } from '../db/connection';
import {
  completeReply,
  deleteEmptyFailedTail,
  insertMessage,
  type ReplyCompletion,
} from '../db/repositories/messages';
import { ConversationError } from '../domain/conversations';
import { buildReplyContext, hasThinking, stripThinking, type ReplyContext } from './context';
import { ProviderError, type ChatProvider, type ChatResult } from './provider';

export interface GenerationDeps {
  db: Db;
  /** Fournisseur à utiliser ; lève une erreur lisible s'il n'est pas configuré (pas de clé). */
  provider: () => ChatProvider | Promise<ChatProvider>;
  emit: (event: AiEvent) => void;
  /** Intervalle de regroupement des morceaux de texte envoyés à l'interface. */
  flushMs?: number;
}

interface Active {
  messageId: string;
  controller: AbortController;
  done: Promise<void>;
}

export class GenerationManager {
  private readonly active = new Map<string, Active>();

  constructor(private readonly deps: GenerationDeps) {}

  isActive(conversationId: string): boolean {
    return this.active.has(conversationId);
  }

  /** Lance la réponse au dernier message et renvoie le message en cours de rédaction. */
  async start(conversationId: string): Promise<Message> {
    const { db } = this.deps;
    // Vérifications lisibles d'abord (agent en pause, rien à répondre…), puis le fournisseur (clé).
    buildReplyContext(db, conversationId);
    const provider = await this.deps.provider();
    // Après l'attente : la suite est synchrone, donc sans course entre deux demandes.
    if (this.active.has(conversationId)) {
      throw new ConversationError('Une réponse est déjà en cours dans cette conversation.');
    }
    const context = buildReplyContext(db, conversationId);
    const pending = db.transaction(() => {
      deleteEmptyFailedTail(db, conversationId);
      return insertMessage(db, {
        conversationId,
        role: 'assistant',
        content: '',
        agentId: context.agentId,
        provider: provider.id,
        model: context.request.model,
        status: 'streaming',
      });
    })();
    const controller = new AbortController();
    const entry: Active = { messageId: pending.id, controller, done: Promise.resolve() };
    this.active.set(conversationId, entry);
    entry.done = this.run(pending, context, provider, controller);
    return pending;
  }

  /** Arrête la réponse en cours d'une conversation (le texte déjà reçu est conservé). */
  cancel(conversationId: string): void {
    this.active.get(conversationId)?.controller.abort();
  }

  cancelAll(): void {
    for (const entry of this.active.values()) entry.controller.abort();
  }

  /** Attend la fin de la réponse en cours (tests). */
  async settled(conversationId: string): Promise<void> {
    await this.active.get(conversationId)?.done;
  }

  private async run(
    pending: Message,
    context: ReplyContext,
    provider: ChatProvider,
    controller: AbortController,
  ): Promise<void> {
    const { db, emit } = this.deps;
    const conversationId = pending.conversationId;
    const messageId = pending.id;
    let text = '';
    let reasoning = '';
    let pendingText = '';
    let pendingReasoning = '';
    const flush = () => {
      if (pendingReasoning) emit({ type: 'reasoning', conversationId, messageId, delta: pendingReasoning });
      if (pendingText) emit({ type: 'text', conversationId, messageId, delta: pendingText });
      pendingText = '';
      pendingReasoning = '';
    };
    const timer = setInterval(flush, this.deps.flushMs ?? 40);
    const handlers = {
      onText: (delta: string) => {
        text += delta;
        pendingText += delta;
      },
      onReasoning: (delta: string) => {
        reasoning += delta;
        pendingReasoning += delta;
      },
    };

    let completion: ReplyCompletion;
    try {
      let result: ChatResult;
      try {
        result = await provider.stream(context.request, handlers, controller.signal);
      } catch (error) {
        // Refus avant toute sortie alors que l'historique rejoue des blocs de réflexion (instructions ou
        // historique modifiés) : on réessaie une seule fois sans ces blocs, comme le recommande l'API.
        // (Claude Code ne reçoit jamais ces blocs : rien à réessayer.)
        const retry =
          provider.id !== 'claude-code' &&
          error instanceof ProviderError &&
          error.kind === 'bad_request' &&
          !text &&
          !reasoning &&
          hasThinking(context.request.messages);
        if (!retry) throw error;
        result = await provider.stream(
          { ...context.request, messages: stripThinking(context.request.messages) },
          handlers,
          controller.signal,
        );
      }
      completion = toCompletion(result, context);
    } catch (error) {
      const message =
        error instanceof ProviderError
          ? error.message
          : `Erreur inattendue : ${error instanceof Error ? error.message : String(error)}`;
      completion = {
        content: text,
        status: 'error',
        error: message,
        data: { stopReason: null, systemHash: context.systemHash, reasoning: reasoning || null },
        model: null,
        inputTokens: null,
        outputTokens: null,
      };
    } finally {
      clearInterval(timer);
      flush();
      this.active.delete(conversationId);
    }

    // La conversation a pu être supprimée pendant la rédaction : rien à enregistrer.
    const final = completeReply(db, messageId, completion);
    if (final) emit({ type: 'done', conversationId, message: final });
  }
}

/** Résultat du fournisseur → message enregistré. Refus et dépassements deviennent des erreurs lisibles. */
function toCompletion(result: ChatResult, context: ReplyContext): ReplyCompletion {
  const data = {
    blocks: result.blocks,
    stopReason: result.stopReason,
    systemHash: context.systemHash,
    reasoning: result.reasoning || null,
  };
  const base = {
    content: result.text,
    data,
    model: result.model,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  };
  const fail = (error: string): ReplyCompletion => ({ ...base, status: 'error', error });
  if (result.stopReason === 'refusal') {
    return fail(
      `L’agent a refusé de répondre à cette demande${result.refusalCategory ? ` (filtre « ${result.refusalCategory} »)` : ''}.`,
    );
  }
  if (result.stopReason === 'context_exceeded') {
    return fail('Cette conversation dépasse la taille que le modèle peut lire : commencez-en une nouvelle.');
  }
  if (!result.text.trim()) {
    return fail(
      result.stopReason === 'max_tokens'
        ? 'La longueur maximale de réponse a été atteinte avant le début du texte : augmentez-la dans l’onglet Modèle de l’agent.'
        : 'L’agent n’a rien répondu.',
    );
  }
  return { ...base, status: 'complete', error: null };
}
