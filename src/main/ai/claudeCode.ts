// Fournisseur « Claude Code » : chaque réponse lance Claude Code installé sur le poste (`claude -p`), qui
// utilise la connexion par forfait claude.ai de l'utilisateur. Nucléus ne voit jamais d'identifiant.
//
// Claude Code est lancé « neutre » : aucun outil ni serveur MCP, aucune personnalisation de l'utilisateur
// (CLAUDE.md, plugins, automatismes), les seules instructions de l'agent, un dossier de travail vide, et
// aucune session enregistrée. Nucléus reste la mémoire : l'historique lui est renvoyé à chaque tour.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanEnv, inspectClaudeCode, type ClaudeCodeCommand } from './claudeCodeCli';
import {
  ProviderError,
  type ChatHandlers,
  type ChatProvider,
  type ChatRequest,
  type ChatResult,
  type ProviderErrorKind,
  type ProviderMessage,
} from './provider';

/** Instructions par défaut quand l'agent n'en a pas : elles remplacent celles de Claude Code (assistant de code). */
export const NEUTRAL_SYSTEM = 'Tu es Claude, un assistant conçu par Anthropic.';

/** Arguments de `claude -p` pour une réponse. */
export function buildArgs(request: ChatRequest, systemFile: string): string[] {
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Aucun outil, aucun serveur MCP, aucune commande : uniquement du texte.
    '--tools',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    // Ni CLAUDE.md, ni plugins, ni automatismes de l'utilisateur ; aucune session conservée sur le disque.
    '--safe-mode',
    '--no-session-persistence',
    // Remplace entièrement les instructions de Claude Code.
    '--system-prompt-file',
    systemFile,
    '--model',
    request.model,
    ...(request.effort ? ['--effort', request.effort] : []),
  ];
}

function plainText(message: ProviderMessage): string {
  if (typeof message.content === 'string') return message.content;
  const parts = message.content.flatMap((block) => {
    const b = block as { type?: unknown; text?: unknown };
    return b.type === 'text' && typeof b.text === 'string' ? [b.text] : [];
  });
  return parts.join('\n\n') || '…';
}

/**
 * Texte envoyé à Claude Code : le dernier message, précédé de l'historique quand il y en a un.
 * Seul le texte des réponses précédentes est transmis (pas leur réflexion).
 */
export function buildPrompt(messages: ProviderMessage[]): string {
  const last = messages.at(-1);
  if (!last) return '';
  if (messages.length === 1) return plainText(last);
  const history = messages
    .slice(0, -1)
    .map((m) => `<${m.role}>\n${plainText(m)}\n</${m.role}>`)
    .join('\n\n');
  return [
    'Voici notre conversation jusqu’ici ; tes réponses précédentes sont dans les balises <assistant>.',
    '',
    '<conversation>',
    history,
    '</conversation>',
    '',
    'Réponds maintenant à ce nouveau message, dans la continuité de la conversation :',
    '',
    '<message>',
    plainText(last),
    '</message>',
  ].join('\n');
}

/** Ce que Nucléus retient du flux de Claude Code pendant une réponse. */
export interface StreamState {
  model: string | null;
  text: string;
  reasoning: string;
  stopReason: string | null;
  refusalCategory: string | null;
  /** Limite du forfait atteinte : heure de réinitialisation (secondes) et fenêtre concernée. */
  rateLimit: { resetsAt: number | null; window: string | null } | null;
  result: Record<string, unknown> | null;
}

export const newStreamState = (): StreamState => ({
  model: null,
  text: '',
  reasoning: '',
  stopReason: null,
  refusalCategory: null,
  rateLimit: null,
  result: null,
});

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/**
 * Traite une ligne du flux `stream-json`. Lève une ProviderError si Claude Code annonce une autre
 * connexion que le forfait (clé API, autre service) : la réponse doit alors être arrêtée aussitôt.
 */
export function handleLine(state: StreamState, line: string, handlers: ChatHandlers): void {
  let message: Json | null;
  try {
    message = obj(JSON.parse(line));
  } catch {
    return; // Ligne qui n'est pas du JSON : ignorée.
  }
  if (!message) return;

  switch (message.type) {
    case 'system':
      if (message.subtype === 'init') {
        const viaKey = message.apiKeySource !== undefined && message.apiKeySource !== 'none';
        if (viaKey || message.served_by_anthropic === false) {
          throw new ProviderError(
            'auth',
            'Claude Code passerait par une clé API ou un autre service au lieu de votre forfait : réponse arrêtée pour éviter une facturation inattendue.',
          );
        }
        state.model ??= str(message.model);
      }
      return;
    case 'stream_event': {
      if (message.parent_tool_use_id) return;
      const event = obj(message.event);
      if (event?.type === 'message_start') {
        state.model = str(obj(event.message)?.model) ?? state.model;
      } else if (event?.type === 'content_block_delta') {
        const delta = obj(event.delta);
        const text = str(delta?.text);
        const thinking = str(delta?.thinking);
        if (delta?.type === 'text_delta' && text) {
          state.text += text;
          handlers.onText(text);
        } else if (delta?.type === 'thinking_delta' && thinking) {
          state.reasoning += thinking;
          handlers.onReasoning(thinking);
        }
      } else if (event?.type === 'message_delta') {
        const delta = obj(event.delta);
        state.stopReason = str(delta?.stop_reason) ?? state.stopReason;
        state.refusalCategory = str(obj(delta?.stop_details)?.category) ?? state.refusalCategory;
      }
      return;
    }
    case 'rate_limit_event': {
      const info = obj(message.rate_limit_info);
      const status = str(info?.status);
      if (info && status && status !== 'allowed') {
        handlers.onLimit?.({
          status,
          window: str(info.rateLimitType),
          resetsAt: typeof info.resetsAt === 'number' && info.resetsAt > 0 ? info.resetsAt : null,
          utilization: typeof info.utilization === 'number' ? info.utilization : null,
        });
      }
      if (info?.status === 'rejected') {
        state.rateLimit = {
          resetsAt: typeof info.resetsAt === 'number' ? info.resetsAt : null,
          window: str(info.rateLimitType),
        };
      }
      return;
    }
    case 'result':
      state.result = message;
      return;
  }
}

/** « le 27 novembre à 14:30 » (heure locale). */
export function formatReset(epochSeconds: number): string {
  const date = new Date(epochSeconds * 1000);
  const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(date);
  const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(date);
  return `le ${day} à ${time}`;
}

const WINDOWS: Record<string, string> = {
  five_hour: ' (fenêtre de 5 heures)',
  seven_day: ' (limite hebdomadaire)',
};

/** Erreur signalée par Claude Code → message lisible. */
export function errorFromResult(state: StreamState, model: string): ProviderError {
  const result = state.result ?? {};
  const status = num(result.api_error_status);
  const errors = Array.isArray(result.errors) ? result.errors.filter((e) => typeof e === 'string') : [];
  const detail = (str(result.result) ?? errors.join(' ')).trim();
  const make = (kind: ProviderErrorKind, message: string) => new ProviderError(kind, message);

  if (state.rateLimit || status === 429) {
    const window = (state.rateLimit?.window && WINDOWS[state.rateLimit.window]) ?? '';
    const reset = state.rateLimit?.resetsAt
      ? ` ; elle se réinitialise ${formatReset(state.rateLimit.resetsAt)}`
      : '';
    return make('rate_limit', `La limite d’utilisation de votre forfait est atteinte${window}${reset}.`);
  }
  if (status === 401) {
    return make(
      'auth',
      'Claude Code n’est plus connecté à votre compte : reconnectez-le avec « claude auth login ».',
    );
  }
  if (status === 403 || status === 404) {
    return make(
      'not_found',
      `Le modèle « ${model} » est introuvable ou n’est pas inclus dans votre forfait.`,
    );
  }
  if (status === 413) return make('too_large', 'Cette conversation est trop volumineuse pour être envoyée.');
  if (status === 529)
    return make('overloaded', 'Le service d’Anthropic est surchargé : réessayez dans un instant.');
  if (status >= 500) {
    return make('server', `Erreur du service d’Anthropic (code ${status}) : réessayez dans un instant.`);
  }
  if (status === 400) return make('bad_request', `Requête refusée${detail ? ` : ${detail}` : '.'}`);
  return make('unknown', `Claude Code a signalé une erreur${detail ? ` : ${detail}` : '.'}`);
}

function normalizeStop(reason: string | null): ChatResult['stopReason'] {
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

/** Fin du processus → résultat, ou erreur lisible. */
export function finish(
  state: StreamState,
  exitCode: number | null,
  stderr: string,
  model: string,
): ChatResult {
  const result = state.result;
  if (!result) {
    const last = stderr.trim().split('\n').at(-1)?.trim();
    throw new ProviderError(
      'unknown',
      `Claude Code s’est arrêté sans répondre${exitCode !== null ? ` (code ${exitCode})` : ''}${last ? ` : ${last}` : '.'}`,
    );
  }
  if (result.is_error === true || (result.subtype !== undefined && result.subtype !== 'success')) {
    throw errorFromResult(state, model);
  }
  const text = state.text || (str(result.result) ?? '');
  const usage = obj(result.usage) ?? {};
  return {
    // Seul le texte est conservé : il peut être renvoyé tel quel à n'importe quel moteur ensuite.
    blocks: text ? [{ type: 'text', text }] : [],
    text,
    reasoning: state.reasoning,
    stopReason: normalizeStop(state.stopReason ?? str(result.stop_reason)),
    refusalCategory: state.refusalCategory,
    model: state.model ?? model,
    inputTokens:
      num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens),
    outputTokens: num(usage.output_tokens),
    cacheReadTokens: num(usage.cache_read_input_tokens),
    cacheWriteTokens: num(usage.cache_creation_input_tokens),
  };
}

export interface ClaudeCodeProviderOptions {
  command: ClaudeCodeCommand;
  /** Dossier réservé à Nucléus : un sous-dossier vide sert de dossier de travail. */
  dataDir: string;
  /** Environnement de départ, nettoyé avant chaque lancement. */
  env?: NodeJS.ProcessEnv;
}

export class ClaudeCodeProvider implements ChatProvider {
  readonly id = 'claude-code' as const;
  readonly label = 'Claude Code';

  constructor(private readonly options: ClaudeCodeProviderOptions) {}

  private get env(): NodeJS.ProcessEnv {
    return this.options.env ?? process.env;
  }

  private get workDir(): string {
    return join(this.options.dataDir, 'workspace');
  }

  async check(): Promise<void> {
    await mkdir(this.options.dataDir, { recursive: true });
    const info = await inspectClaudeCode(this.options.command, { env: this.env, cwd: this.options.dataDir });
    if (info.problem) throw new ProviderError('unavailable', info.problem);
  }

  async stream(request: ChatRequest, handlers: ChatHandlers, signal: AbortSignal): Promise<ChatResult> {
    if (signal.aborted) throw new ProviderError('aborted', 'Réponse arrêtée.');
    const promptsDir = join(this.options.dataDir, 'instructions');
    await mkdir(this.workDir, { recursive: true });
    await mkdir(promptsDir, { recursive: true });
    // Instructions passées par un fichier : ni limite de longueur ni guillemets sur la ligne de commande.
    const systemFile = join(promptsDir, `${randomUUID()}.txt`);
    await writeFile(systemFile, request.system.trim() || NEUTRAL_SYSTEM, 'utf8');
    try {
      return await this.run(
        buildArgs(request, systemFile),
        buildPrompt(request.messages),
        request.model,
        handlers,
        signal,
      );
    } finally {
      await rm(systemFile, { force: true });
    }
  }

  private run(
    args: string[],
    prompt: string,
    model: string,
    handlers: ChatHandlers,
    signal: AbortSignal,
  ): Promise<ChatResult> {
    const { command } = this.options;
    return new Promise<ChatResult>((resolve, reject) => {
      const child = spawn(command.command, [...command.prefixArgs, ...args], {
        cwd: this.workDir,
        env: cleanEnv(this.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const state = newStreamState();
      let settled = false;
      let buffer = '';
      let stderr = '';

      const settle = (outcome: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        outcome();
      };
      const fail = (error: ProviderError) => {
        child.kill();
        settle(() => reject(error));
      };
      const onAbort = () => fail(new ProviderError('aborted', 'Réponse arrêtée.'));
      signal.addEventListener('abort', onAbort, { once: true });

      const consume = (line: string) => {
        if (settled || !line.trim()) return;
        try {
          handleLine(state, line, handlers);
        } catch (error) {
          fail(error instanceof ProviderError ? error : new ProviderError('unknown', String(error)));
        }
      };

      child.on('error', (error: NodeJS.ErrnoException) => {
        settle(() =>
          reject(
            new ProviderError(
              'unavailable',
              error.code === 'ENOENT'
                ? 'Claude Code est introuvable sur ce poste : vérifiez les réglages.'
                : `Claude Code ne démarre pas : ${error.message}`,
            ),
          ),
        );
      });
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        buffer += chunk;
        let end: number;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          consume(line);
        }
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-4000);
      });
      child.on('close', (code) => {
        consume(buffer);
        settle(() => {
          try {
            resolve(finish(state, code, stderr, model));
          } catch (error) {
            reject(error);
          }
        });
      });

      // Le processus peut s'arrêter avant d'avoir tout lu : l'erreur d'écriture est sans conséquence.
      child.stdin.on('error', () => undefined);
      child.stdin.end(prompt, 'utf8');
    });
  }
}
