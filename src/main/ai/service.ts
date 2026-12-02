// Point d'entrée de l'IA pour le processus principal : moteur choisi, clé, rédaction des réponses.
import { statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { DEFAULT_MODEL } from '../../shared/catalog';
import {
  AI_ENGINES,
  type AiEngine,
  type AiEvent,
  type AiStatus,
  type ClaudeCodeInfo,
} from '../../shared/types';
import type { Db } from '../db/connection';
import { AnthropicProvider } from './anthropic';
import { ClaudeCodeProvider } from './claudeCode';
import { findClaudeCode, inspectClaudeCode, type ClaudeCodeCommand } from './claudeCodeCli';
import type { ReplyOptions } from './context';
import { FakeProvider } from './fake';
import { GenerationManager } from './generation';
import { createKeyStore, type Encryptor, type KeyStore } from './keys';
import { ProviderError, type ChatProvider } from './provider';
import { UserError } from '../errors';

export interface AiServiceOptions {
  db: Db;
  encryptor: Encryptor;
  emit: (event: AiEvent) => void;
  /** Fournisseur simulé à la place de l'API Anthropic (développement et tests uniquement). */
  fake?: boolean;
  /** Réglages › IA lus à chaque réponse. */
  options?: () => ReplyOptions & { autoRetry?: boolean };
  claudeCode: {
    /** Dossier réservé à Nucléus pour lancer Claude Code. */
    dataDir: string;
    /** Commande imposée (développement et tests) ; sinon, l'installation officielle est recherchée. */
    command?: ClaudeCodeCommand;
    /** Environnement de départ (tests) ; nettoyé avant chaque lancement. */
    env?: NodeJS.ProcessEnv;
  };
}

export interface AiService {
  status(): Promise<AiStatus>;
  setKey(key: string): Promise<AiStatus>;
  removeKey(): Promise<AiStatus>;
  setEngine(engine: AiEngine): Promise<AiStatus>;
  test(): Promise<{ model: string }>;
  /** Claude Code choisi à la main (null : retour à la recherche automatique). */
  setClaudeCodePath(path: string | null): Promise<AiStatus>;
  /** Fournisseur du moteur choisi (titres rédigés par l'IA). */
  provider(): Promise<ChatProvider>;
  generation: GenerationManager;
  keys: KeyStore;
}

const ENGINE_SETTING = 'internal.ai-engine';
const CLAUDE_CODE_PATH_SETTING = 'internal.claude-code-path';
/** Au-delà, l'état de Claude Code est revérifié à l'ouverture des réglages. */
const INSPECT_FRESH_MS = 10_000;

export function createAiService({
  db,
  encryptor,
  emit,
  fake,
  claudeCode,
  options,
}: AiServiceOptions): AiService {
  const keys = createKeyStore(db, encryptor);
  const simulated = fake ? new FakeProvider() : null;
  const env = claudeCode.env ?? process.env;
  let cached: { key: string; provider: AnthropicProvider } | null = null;

  const readInternal = (key: string): unknown => {
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as
      { value_json: string } | undefined;
    try {
      return row ? (JSON.parse(row.value_json) as unknown) : null;
    } catch {
      return null;
    }
  };
  const writeInternal = (key: string, value: unknown) =>
    db
      .prepare(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(key, JSON.stringify(value));
  /** Claude Code choisi à la main dans les réglages, prioritaire sur la recherche automatique. */
  const customPath = (): string | null => {
    const value = readInternal(CLAUDE_CODE_PATH_SETTING);
    return typeof value === 'string' && value ? value : null;
  };

  const engine = (): AiEngine => {
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(ENGINE_SETTING) as
      { value_json: string } | undefined;
    try {
      const value: unknown = row ? JSON.parse(row.value_json) : null;
      return (AI_ENGINES as readonly unknown[]).includes(value) ? (value as AiEngine) : 'anthropic';
    } catch {
      return 'anthropic';
    }
  };

  // État de Claude Code, mis en cache : le vérifier lance deux petites commandes (version, connexion).
  type Inspection = { at: number; info: ClaudeCodeInfo; command: ClaudeCodeCommand | null };
  let inspected: Inspection | null = null;
  let inspecting: Promise<Inspection> | null = null;
  const inspect = (maxAgeMs: number): Promise<Inspection> => {
    if (inspected && Date.now() - inspected.at <= maxAgeMs) return Promise.resolve(inspected);
    inspecting ??= (async () => {
      const found = claudeCode.command ? null : (customPath() ?? findClaudeCode(env));
      const command = claudeCode.command ?? (found ? { command: found, prefixArgs: [] } : null);
      await mkdir(claudeCode.dataDir, { recursive: true });
      const info = await inspectClaudeCode(command, { env, cwd: claudeCode.dataDir });
      const result: Inspection = { at: Date.now(), info, command };
      inspected = result;
      return result;
    })().finally(() => {
      inspecting = null;
    });
    return inspecting;
  };

  const claudeCodeProvider = async (): Promise<ChatProvider> => {
    // Un état valide reste en cache pour ne pas ralentir chaque réponse ; un problème est revérifié.
    let state = await inspect(Infinity);
    if (state.info.problem) state = await inspect(0);
    if (state.info.problem || !state.command) {
      throw new ProviderError(
        'unavailable',
        `${state.info.problem ?? 'Claude Code est introuvable.'} Voir les réglages.`,
      );
    }
    return new ClaudeCodeProvider({ command: state.command, dataDir: claudeCode.dataDir, env });
  };

  const provider = async (): Promise<ChatProvider> => {
    if (engine() === 'claude-code') return claudeCodeProvider();
    if (simulated) return simulated;
    const key = await keys.get();
    if (!key) {
      throw new ProviderError(
        'auth',
        keys.hasKey()
          ? 'La clé API enregistrée ne peut pas être déchiffrée sur ce poste : saisissez-la à nouveau dans les réglages.'
          : 'Ajoutez votre clé API Anthropic dans les réglages pour obtenir les réponses des agents.',
      );
    }
    if (cached?.key !== key) cached = { key, provider: new AnthropicProvider(key) };
    return cached.provider;
  };

  const status = async (maxAgeMs = INSPECT_FRESH_MS): Promise<AiStatus> => {
    const current = engine();
    const base = {
      engine: current,
      keyHint: keys.hint(),
      claudeCodeCustom: customPath() !== null,
      encryptionAvailable: await keys.encryptionAvailable(),
    };
    if (current === 'claude-code') {
      const { info } = await inspect(maxAgeMs);
      return {
        ...base,
        provider: 'claude-code',
        providerLabel: 'Claude Code',
        configured: !info.problem,
        claudeCode: info,
      };
    }
    return {
      ...base,
      provider: simulated ? 'fake' : 'anthropic',
      providerLabel: simulated ? simulated.label : 'Anthropic',
      configured: simulated ? true : keys.hasKey(),
      claudeCode: null,
    };
  };

  return {
    keys,
    status: () => status(),
    setKey: async (key) => {
      await keys.set(key);
      cached = null;
      return status();
    },
    removeKey: async () => {
      keys.remove();
      cached = null;
      return status();
    },
    setEngine: async (next) => {
      db.prepare(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`,
      ).run(ENGINE_SETTING, JSON.stringify(next));
      return status();
    },
    test: async () => {
      if (engine() === 'claude-code') {
        // Revérifie l'installation et la connexion, sans rien générer (aucun quota consommé).
        const { info } = await inspect(0);
        if (info.problem) throw new ProviderError('unavailable', info.problem);
        return { model: DEFAULT_MODEL };
      }
      await (await provider()).check(DEFAULT_MODEL);
      return { model: DEFAULT_MODEL };
    },
    setClaudeCodePath: async (chosen) => {
      if (chosen !== null) {
        const isFile = (() => {
          try {
            return statSync(chosen).isFile();
          } catch {
            return false;
          }
        })();
        const expected = process.platform === 'win32' ? 'claude.exe' : 'claude';
        if (!isFile || basename(chosen).toLowerCase() !== expected) {
          throw new UserError('Choisissez le programme claude.exe de Claude Code.');
        }
      }
      writeInternal(CLAUDE_CODE_PATH_SETTING, chosen);
      inspected = null;
      return status(0);
    },
    provider,
    generation: new GenerationManager({ db, provider, emit, options }),
  };
}
