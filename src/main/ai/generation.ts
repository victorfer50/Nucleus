// Rédaction des réponses : une à la fois par conversation, en continu, interruptible.
// Le texte arrive par petits paquets (événements IPC regroupés) ; le résultat final est enregistré en base.
import type { AiEvent, Message, ReplyStart } from '../../shared/types';
import type { Db } from '../db/connection';
import {
  completeReply,
  currentLeafId,
  discardEmptyFailure,
  findMessageRow,
  insertMessage,
  listMessageRows,
  type ReplyCompletion,
} from '../db/repositories/messages';
import { ConversationError, MESSAGE_PAGE_SIZE } from '../domain/conversations';
import { NotFoundError } from '../domain/projects';
import {
  buildReplyContext,
  hasThinking,
  replySetup,
  stripThinking,
  type ReplyContext,
  type ReplyOptions,
} from './context';
import { metered } from './metered';
import { ProviderError, type ChatProvider, type ChatResult } from './provider';

/** Ce qui est demandé : répondre au fil affiché, recommencer une réponse, ou modifier un message. */
type Launch =
  | { kind: 'reply'; conversationId: string }
  | { kind: 'regenerate'; messageId: string }
  | { kind: 'edit'; messageId: string; text: string };

/** Où insérer la nouvelle réponse. Pour une modification, le message modifié n'existe pas encore. */
interface Plan {
  conversationId: string;
  /** Message de l'utilisateur auquel répondre (absent pour une modification). */
  replyTo: string | null;
  /** Réponse en échec à remplacer : supprimée si elle est restée vide, gardée comme version sinon. */
  replaces: string | null;
  /** Modification : nouvelle version du message, placée après le même parent. */
  edit: { parentId: string | null; text: string } | null;
}

export interface GenerationDeps {
  db: Db;
  /** Fournisseur à utiliser ; lève une erreur lisible s'il n'est pas configuré (pas de clé). */
  provider: () => ChatProvider | Promise<ChatProvider>;
  emit: (event: AiEvent) => void;
  /** Intervalle de regroupement des morceaux de texte envoyés à l'interface. */
  flushMs?: number;
  /** Réglages › IA lus à chaque réponse (instructions communes, modèle de projet, nouvelle tentative). */
  options?: () => ReplyOptions & { autoRetry?: boolean };
  /** Attente avant la nouvelle tentative automatique (tests : plus court). */
  retryDelayMs?: number;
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

  /**
   * Répond au dernier message du fil affiché. S'il s'agit d'une réponse en échec (« Réessayer »),
   * une nouvelle version la remplace.
   */
  start(conversationId: string): Promise<ReplyStart> {
    return this.launch({ kind: 'reply', conversationId });
  }

  /** Recommence une réponse : la nouvelle devient une autre version, l'ancienne reste consultable. */
  regenerate(messageId: string): Promise<ReplyStart> {
    return this.launch({ kind: 'regenerate', messageId });
  }

  /** Modifie un message de l'utilisateur (nouvelle version), puis lance la réponse qui le suit. */
  edit(messageId: string, text: string): Promise<ReplyStart> {
    return this.launch({ kind: 'edit', messageId, text });
  }

  private plan(launch: Launch): Plan {
    const { db } = this.deps;
    if (launch.kind === 'reply') {
      const leafId = currentLeafId(db, launch.conversationId);
      const leaf = leafId ? findMessageRow(db, leafId) : undefined;
      const retry = leaf?.role === 'assistant' && leaf.status === 'error';
      return {
        conversationId: launch.conversationId,
        replyTo: retry ? leaf.parent_id : (leafId ?? null),
        replaces: retry ? leaf.id : null,
        edit: null,
      };
    }
    const message = findMessageRow(db, launch.messageId);
    if (!message) throw new NotFoundError('Ce message n’existe plus.');
    if (launch.kind === 'regenerate') {
      if (message.role !== 'assistant')
        throw new ConversationError('Seule une réponse peut être recommencée.');
      return {
        conversationId: message.conversation_id,
        replyTo: message.parent_id,
        replaces: message.id,
        edit: null,
      };
    }
    if (message.role !== 'user') throw new ConversationError('Seuls vos messages peuvent être modifiés.');
    return {
      conversationId: message.conversation_id,
      replyTo: null,
      replaces: null,
      edit: { parentId: message.parent_id, text: launch.text },
    };
  }

  /**
   * Rédige la réponse ; après une panne passagère survenue avant tout texte, réessaie une fois
   * (Réglages › IA › Nouvelle tentative automatique).
   */
  private async streamWithRetry(
    provider: ChatProvider,
    context: ReplyContext,
    handlers: Parameters<ChatProvider['stream']>[1],
    signal: AbortSignal,
    nothingYet: () => boolean,
  ): Promise<ChatResult> {
    try {
      return await provider.stream(context.request, handlers, signal);
    } catch (error) {
      const retry =
        (this.deps.options?.().autoRetry ?? false) &&
        error instanceof ProviderError &&
        TRANSIENT.has(error.kind) &&
        nothingYet();
      if (!retry) throw error;
      await sleep(this.deps.retryDelayMs ?? 2000, signal);
      return provider.stream(context.request, handlers, signal);
    }
  }

  /** Vérifie, insère (version modifiée, réponse en cours) puis lance la rédaction. */
  private async launch(launch: Launch): Promise<ReplyStart> {
    const { db } = this.deps;
    // Vérifications lisibles d'abord (agent en pause, rien à répondre…), puis le fournisseur (clé) :
    // rien n'est enregistré si la réponse ne peut pas être lancée.
    const first = this.plan(launch);
    const options = this.deps.options?.() ?? {};
    if (first.edit) replySetup(db, first.conversationId, options);
    else buildReplyContext(db, first.conversationId, first.replyTo ?? undefined, options);
    const provider = await this.deps.provider();
    // Après l'attente : la suite est synchrone, donc sans course entre deux demandes.
    if (this.active.has(first.conversationId)) {
      throw new ConversationError('Une réponse est déjà en cours dans cette conversation.');
    }
    const { pending, context, conversationId } = db.transaction(() => {
      const plan = this.plan(launch);
      let replyTo = plan.replyTo;
      if (plan.edit) {
        replyTo = insertMessage(db, {
          conversationId: plan.conversationId,
          role: 'user',
          content: plan.edit.text,
          parentId: plan.edit.parentId,
        }).id;
      }
      if (plan.replaces) discardEmptyFailure(db, plan.replaces);
      if (!replyTo)
        throw new ConversationError('Aucun message n’attend de réponse : écrivez d’abord un message.');
      const context = buildReplyContext(db, plan.conversationId, replyTo, options);
      const pending = insertMessage(db, {
        conversationId: plan.conversationId,
        parentId: replyTo,
        role: 'assistant',
        content: '',
        agentId: context.agentId,
        provider: provider.id,
        model: context.request.model,
        status: 'streaming',
      });
      return { pending, context, conversationId: plan.conversationId };
    })();
    const thread = listMessageRows(db, conversationId, null, MESSAGE_PAGE_SIZE);
    const controller = new AbortController();
    const entry: Active = { messageId: pending.id, controller, done: Promise.resolve() };
    this.active.set(conversationId, entry);
    entry.done = this.run(pending, context, provider, controller);
    return { reply: pending, thread };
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
    engine: ChatProvider,
    controller: AbortController,
  ): Promise<void> {
    const { db, emit } = this.deps;
    const conversationId = pending.conversationId;
    const messageId = pending.id;
    // Chaque appel (nouvelles tentatives comprises) est inscrit au journal de consommation.
    const provider = metered(db, engine, { kind: 'reply', conversationId, messageId });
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
        result = await this.streamWithRetry(
          provider,
          context,
          handlers,
          controller.signal,
          () => !text && !reasoning,
        );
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

/** Pannes passagères : une nouvelle tentative a de bonnes chances de réussir. */
const TRANSIENT = new Set(['connection', 'timeout', 'overloaded', 'server']);

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new ProviderError('aborted', 'Réponse arrêtée.'));
      },
      { once: true },
    );
  });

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
