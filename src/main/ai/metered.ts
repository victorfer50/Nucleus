// Journal de consommation : chaque appel au moteur laisse une ligne (tokens, durée, issue), quelle qu'en soit
// l'issue, et les limites du forfait signalées par Claude Code sont conservées. Une erreur d'écriture du
// journal ne doit jamais empêcher une réponse : elle est seulement signalée dans la console.
import type { UsageKind } from '../../shared/types';
import type { Db } from '../db/connection';
import { insertPlanLimit, insertUsageEvent } from '../db/repositories/usage';
import { ProviderError, type ChatHandlers, type ChatProvider, type ChatRequest } from './provider';

export interface MeterContext {
  kind: UsageKind;
  conversationId: string | null;
  /** Réponse enregistrée qui reçoit le texte (absent pour un titre). */
  messageId: string | null;
  /** Requête hors conversation (agents proposés par l'IA) : projet et agent concernés. */
  projectId?: string | null;
  agentId?: string | null;
}

/** Horloge injectable (tests) : millisecondes depuis 1970. */
type Clock = () => number;

function safely(action: () => void): void {
  try {
    action();
  } catch (error) {
    console.error('[consommation] écriture du journal impossible :', error);
  }
}

/**
 * Enveloppe le moteur : mêmes réponses, mêmes erreurs, mais chaque appel à `stream` est enregistré.
 * Les nouvelles tentatives comptent comme des requêtes à part entière (elles consomment aussi).
 */
export function metered(
  db: Db,
  provider: ChatProvider,
  context: MeterContext,
  clock: Clock = Date.now,
): ChatProvider {
  return {
    id: provider.id,
    label: provider.label,
    check: (model) => provider.check(model),
    async stream(request: ChatRequest, handlers: ChatHandlers, signal: AbortSignal) {
      const started = clock();
      let firstToken: number | null = null;
      const mark = () => {
        if (firstToken === null) firstToken = clock() - started;
      };
      const wrapped: ChatHandlers = {
        onText: (delta) => {
          mark();
          handlers.onText(delta);
        },
        onReasoning: (delta) => {
          mark();
          handlers.onReasoning(delta);
        },
        onLimit: (signal) => {
          safely(() =>
            insertPlanLimit(db, {
              at: new Date(clock()).toISOString(),
              engine: provider.id,
              status: signal.status,
              window: signal.window,
              resetsAt: signal.resetsAt ? new Date(signal.resetsAt * 1000).toISOString() : null,
              utilization: signal.utilization,
            }),
          );
          handlers.onLimit?.(signal);
        },
      };
      const record = (fields: {
        model: string;
        input: number;
        cacheRead: number;
        cacheWrite: number;
        output: number;
        outcome: 'complete' | 'error' | 'stopped';
        errorKind: string | null;
      }) =>
        safely(() =>
          insertUsageEvent(db, {
            at: new Date(started).toISOString(),
            kind: context.kind,
            engine: provider.id,
            model: fields.model,
            conversationId: context.conversationId,
            messageId: context.messageId,
            projectId: context.projectId ?? null,
            agentId: context.agentId ?? null,
            inputTokens: fields.input,
            cacheReadTokens: fields.cacheRead,
            cacheWriteTokens: fields.cacheWrite,
            outputTokens: fields.output,
            durationMs: clock() - started,
            firstTokenMs: firstToken,
            outcome: fields.outcome,
            errorKind: fields.errorKind,
          }),
        );

      try {
        const result = await provider.stream(request, wrapped, signal);
        const cacheRead = result.cacheReadTokens ?? 0;
        const cacheWrite = result.cacheWriteTokens ?? 0;
        record({
          model: result.model || request.model,
          // Le total d'entrée comprend le cache : seule la part hors cache est comptée ici.
          input: Math.max(0, result.inputTokens - cacheRead - cacheWrite),
          cacheRead,
          cacheWrite,
          output: result.outputTokens,
          outcome: 'complete',
          errorKind: null,
        });
        return result;
      } catch (error) {
        const stopped = signal.aborted || (error instanceof ProviderError && error.kind === 'aborted');
        record({
          model: request.model,
          input: 0,
          cacheRead: 0,
          cacheWrite: 0,
          output: 0,
          outcome: stopped ? 'stopped' : 'error',
          errorKind: stopped ? null : error instanceof ProviderError ? error.kind : 'unknown',
        });
        throw error;
      }
    },
  };
}
