// Fournisseur Anthropic (Claude), via le SDK officiel.
// Références : skill claude-api (TypeScript, streaming, modèles) — réflexion adaptative toujours active,
// effort réglé par `output_config.effort`, blocs de réflexion rejoués tels quels d'un tour à l'autre.
import Anthropic from '@anthropic-ai/sdk';
import type { ChatHandlers, ChatProvider, ChatRequest, ChatResult, ProviderErrorKind } from './provider';
import { ProviderError } from './provider';

/** Traduit une erreur du SDK en message lisible. Les classes typées du SDK font foi, jamais le texte. */
export function toProviderError(error: unknown, model: string): ProviderError {
  const make = (kind: ProviderErrorKind, message: string) => new ProviderError(kind, message);
  if (error instanceof ProviderError) return error;
  if (error instanceof Anthropic.APIUserAbortError) return make('aborted', 'Réponse arrêtée.');
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return make('timeout', 'Le service d’Anthropic n’a pas répondu à temps. Réessayez.');
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return make(
      'connection',
      'Connexion impossible au service d’Anthropic : vérifiez votre accès à Internet.',
    );
  }
  if (error instanceof Anthropic.AuthenticationError) {
    return make('auth', 'Clé API refusée par Anthropic : vérifiez-la dans les réglages.');
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return make('permission', `Cette clé API n’a pas accès au modèle « ${model} ».`);
  }
  if (error instanceof Anthropic.PaymentRequiredError) {
    return make(
      'billing',
      'Crédit insuffisant sur le compte Anthropic : vérifiez la facturation de la console.',
    );
  }
  if (error instanceof Anthropic.NotFoundError)
    return make('not_found', `Modèle introuvable : « ${model} ».`);
  if (error instanceof Anthropic.RateLimitError) {
    return make('rate_limit', 'Limite de requêtes atteinte : réessayez dans un instant.');
  }
  if (error instanceof Anthropic.OverloadedError) {
    return make('overloaded', 'Le service d’Anthropic est surchargé : réessayez dans un instant.');
  }
  if (error instanceof Anthropic.ContentTooLargeError) {
    return make('too_large', 'Cette conversation est trop volumineuse pour être envoyée.');
  }
  if (error instanceof Anthropic.InternalServerError) {
    return make(
      'server',
      `Erreur du service d’Anthropic (code ${error.status}) : réessayez dans un instant.`,
    );
  }
  if (error instanceof Anthropic.BadRequestError) {
    return make(
      'bad_request',
      `Requête refusée par l’API${error.apiMessage ? ` : ${error.apiMessage}` : '.'}`,
    );
  }
  if (error instanceof Anthropic.APIError) {
    return make('unknown', `Erreur de l’API Anthropic${error.status ? ` (code ${error.status})` : ''}.`);
  }
  return make('unknown', error instanceof Error ? error.message : String(error));
}

function normalizeStop(reason: string | null | undefined): ChatResult['stopReason'] {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end_turn';
    case 'max_tokens':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    case 'model_context_window_exceeded':
      return 'context_exceeded';
    default:
      return 'other';
  }
}

export class AnthropicProvider implements ChatProvider {
  readonly id = 'anthropic' as const;
  readonly label = 'Anthropic';
  private readonly client: Anthropic;

  constructor(apiKey: string, client?: Anthropic) {
    // Clé passée explicitement : le SDK ne va chercher aucune autre source d'identifiants.
    this.client = client ?? new Anthropic({ apiKey, maxRetries: 2 });
  }

  async check(model: string): Promise<void> {
    try {
      await this.client.models.retrieve(model);
    } catch (error) {
      throw toProviderError(error, model);
    }
  }

  async stream(request: ChatRequest, handlers: ChatHandlers, signal: AbortSignal): Promise<ChatResult> {
    const params: Anthropic.MessageStreamParams = {
      model: request.model,
      max_tokens: request.maxTokens,
      messages: request.messages as Anthropic.MessageParam[],
      // Réflexion adaptative (toujours active sur les modèles actuels), résumé lisible renvoyé.
      thinking: { type: 'adaptive', display: 'summarized' },
      // Mise en cache automatique de l'historique : les tours suivants coûtent beaucoup moins cher.
      cache_control: { type: 'ephemeral' },
    };
    if (request.system) params.system = request.system;
    if (request.effort) params.output_config = { effort: request.effort };

    try {
      const stream = this.client.messages.stream(params, { signal });
      stream.on('text', (delta) => handlers.onText(delta));
      stream.on('thinking', (delta) => handlers.onReasoning(delta));
      const message = await stream.finalMessage();

      let text = '';
      let reasoning = '';
      for (const block of message.content) {
        if (block.type === 'text') text += block.text;
        else if (block.type === 'thinking') reasoning += (reasoning ? '\n\n' : '') + block.thinking;
      }
      const usage = message.usage;
      return {
        blocks: message.content,
        text,
        reasoning,
        stopReason: normalizeStop(message.stop_reason),
        refusalCategory: message.stop_details?.category ?? null,
        model: message.model,
        inputTokens:
          usage.input_tokens +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
        outputTokens: usage.output_tokens,
        cacheReadTokens: usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
      };
    } catch (error) {
      throw toProviderError(error, request.model);
    }
  }
}
