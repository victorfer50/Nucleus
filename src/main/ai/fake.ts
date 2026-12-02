// Fournisseur simulé : développement et tests uniquement (NUCLEUS_AI_PROVIDER=fake, jamais dans l'application installée).
// Il rédige une réponse en continu sans réseau ni clé, ce qui permet de tester flux, arrêt et erreurs.
import type { ChatHandlers, ChatProvider, ChatRequest, ChatResult } from './provider';
import { ProviderError } from './provider';

const wait = (ms: number, signal: AbortSignal) =>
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

function lastUserText(request: ChatRequest): string {
  const last = [...request.messages].reverse().find((m) => m.role === 'user');
  if (!last) return '';
  return typeof last.content === 'string' ? last.content : '';
}

export class FakeProvider implements ChatProvider {
  readonly id = 'fake' as const;
  readonly label = 'Fournisseur simulé';
  /** Dernière requête reçue (inspection dans les tests). */
  lastRequest: ChatRequest | null = null;

  constructor(private readonly delayMs = 12) {}

  async check(): Promise<void> {}

  async stream(request: ChatRequest, handlers: ChatHandlers, signal: AbortSignal): Promise<ChatResult> {
    this.lastRequest = request;
    const asked = lastUserText(request);
    const slow = asked.includes('[lent]');
    const delay = slow ? 150 : this.delayMs;

    const reasoning = 'Je relis la demande et je prépare une réponse courte.';
    for (const word of reasoning.split(/(?<= )/)) {
      await wait(this.delayMs, signal);
      handlers.onReasoning(word);
    }
    if (asked.includes('[limite]')) {
      // Avertissement du forfait, comme Claude Code le signale (journal de consommation).
      handlers.onLimit?.({
        status: 'allowed_warning',
        window: 'five_hour',
        resetsAt: Math.floor(Date.now() / 1000) + 3600,
        utilization: 0.92,
      });
    }
    if (asked.includes('[erreur]')) {
      await wait(delay, signal);
      throw new ProviderError('rate_limit', 'Limite de requêtes atteinte : réessayez dans un instant.');
    }
    const refused = asked.includes('[refus]');
    const text = refused
      ? ''
      : [
          `Réponse simulée de **${request.model}** à : « ${asked.replace(/\s+/g, ' ').slice(0, 80)} ».`,
          '',
          '1. Premier point',
          '2. Second point',
          '',
          `Historique reçu : ${request.messages.length} message${request.messages.length > 1 ? 's' : ''}.`,
          ...(slow
            ? ['', ...Array.from({ length: 40 }, (_, i) => `Ligne ${i + 1} d’une longue réponse.`)]
            : []),
        ].join('\n');
    for (const chunk of text.split(/(?<= )/)) {
      await wait(delay, signal);
      handlers.onText(chunk);
    }
    return {
      blocks: [
        { type: 'thinking', thinking: reasoning, signature: 'simulé' },
        ...(text ? [{ type: 'text', text }] : []),
      ],
      text,
      reasoning,
      stopReason: refused ? 'refusal' : 'end_turn',
      refusalCategory: refused ? 'cyber' : null,
      model: request.model,
      inputTokens: 100 * request.messages.length,
      outputTokens: Math.ceil(text.length / 4),
    };
  }
}
