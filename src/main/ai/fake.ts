// Fournisseur simulé : développement et tests uniquement (NUCLEUS_AI_PROVIDER=fake, jamais dans l'application installée).
// Il rédige une réponse en continu sans réseau ni clé, ce qui permet de tester flux, arrêt et erreurs.
import { DESIGN_INTRO } from './agentDesigner';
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

/** Agent proposé par le fournisseur simulé (format attendu du moteur). */
function fakeAgent(
  name: string,
  type: string,
  role: string,
  tools: string[],
  permission: 'read' | 'ask',
  extra: { model?: string; effort?: string; subagents?: unknown[] } = {},
) {
  return {
    name,
    type,
    role,
    description: `${role}. Proposé par le fournisseur simulé pour les tests.`,
    instructions: `Tu es « ${name} ». ${role}. Tu travailles par petites étapes et tu expliques tes choix.`,
    tools,
    permission,
    model: extra.model ?? null,
    effort: extra.effort ?? null,
    subagents: extra.subagents ?? [],
  };
}

/**
 * Proposition d'agents simulée : une équipe fixe pour un projet, deux sous-agents pour un agent ; un affinage
 * ajoute un agent de documentation. « [illisible] » dans la demande donne une réponse sans JSON.
 */
function fakeDesign(request: ChatRequest): string {
  const asked = request.messages
    .filter((m) => m.role === 'user')
    .map((m) => (typeof m.content === 'string' ? m.content : ''))
    .join('\n');
  if (asked.includes('[illisible]')) return 'Voici quelques idées d’agents, sans format particulier.';
  if (request.system.includes('Un seul niveau')) {
    return JSON.stringify({
      summary: 'Deux sous-agents pour répartir le travail de cet agent.',
      agents: [
        fakeAgent('Schéma de données', 'arch', 'Conçoit le schéma et les migrations', ['fs.read'], 'read'),
        fakeAgent('Requêtes SQL', 'dev', 'Écrit et optimise les requêtes', ['fs.read', 'fs.write'], 'ask', {
          model: 'claude-haiku-5-5',
        }),
      ],
    });
  }
  const refined = request.messages.some((m) => m.role === 'assistant');
  return JSON.stringify({
    summary: 'Une équipe resserrée : le développement de l’API, sa revue et ses tests.',
    agents: [
      fakeAgent(
        'Développement API',
        'dev',
        'Conçoit et code l’API REST du projet',
        ['fs.read', 'fs.write', 'shell', 'git'],
        'ask',
        {
          subagents: [
            fakeAgent(
              'Base de données',
              'dev',
              'Gère le schéma, les migrations et les requêtes',
              ['fs.read', 'fs.write'],
              'ask',
              {
                model: 'claude-haiku-5-5',
              },
            ),
            fakeAgent(
              'Sécurité de l’API',
              'review',
              'Relit l’authentification et les droits d’accès',
              ['fs.read'],
              'read',
              {
                model: 'claude-opus-5-5',
                effort: 'high',
              },
            ),
          ],
        },
      ),
      fakeAgent(
        'Revue de code',
        'review',
        'Relit chaque modification avant sa fusion',
        ['fs.read', 'git'],
        'read',
      ),
      fakeAgent(
        'Tests automatisés',
        'tests',
        'Écrit et lance les tests',
        ['fs.read', 'fs.write', 'shell'],
        'ask',
      ),
      ...(refined
        ? [
            fakeAgent(
              'Documentation technique',
              'docs',
              'Tient à jour la documentation',
              ['fs.read', 'fs.write'],
              'ask',
            ),
          ]
        : []),
    ],
  });
}

export class FakeProvider implements ChatProvider {
  readonly id = 'fake' as const;
  readonly label = 'Fournisseur simulé';
  /** Dernière requête reçue (inspection dans les tests). */
  lastRequest: ChatRequest | null = null;

  constructor(private readonly delayMs = 12) {}

  async check(): Promise<void> {}

  /** Proposition d'agents : la réponse JSON arrive par morceaux, comme celle d'un vrai moteur. */
  private async design(
    request: ChatRequest,
    handlers: ChatHandlers,
    signal: AbortSignal,
  ): Promise<ChatResult> {
    const asked = lastUserText(request);
    const delay = asked.includes('[lent]') ? 400 : this.delayMs;
    if (asked.includes('[erreur]')) {
      await wait(delay, signal);
      throw new ProviderError('rate_limit', 'Limite de requêtes atteinte : réessayez dans un instant.');
    }
    const text = fakeDesign(request);
    for (let i = 0; i < text.length; i += 120) {
      await wait(delay, signal);
      handlers.onText(text.slice(i, i + 120));
    }
    return {
      blocks: [{ type: 'text', text }],
      text,
      reasoning: '',
      stopReason: 'end_turn',
      refusalCategory: null,
      model: request.model,
      inputTokens: 1200 * request.messages.length,
      outputTokens: Math.ceil(text.length / 4),
    };
  }

  async stream(request: ChatRequest, handlers: ChatHandlers, signal: AbortSignal): Promise<ChatResult> {
    this.lastRequest = request;
    if (request.system.startsWith(DESIGN_INTRO)) return this.design(request, handlers, signal);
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
