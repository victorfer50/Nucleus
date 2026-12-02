import { create } from 'zustand';
import type { AiEngine, AiStatus } from '../../../shared/types';
import { errorMessage } from '../lib/errors';

interface AiState {
  status: AiStatus | null;
  load: () => Promise<void>;
  /** Renvoie un message d'erreur, ou null si la clé est enregistrée. */
  setKey: (key: string) => Promise<string | null>;
  removeKey: () => Promise<void>;
  /** Renvoie un message d'erreur, ou null si le moteur est changé. */
  setEngine: (engine: AiEngine) => Promise<string | null>;
  /** Renvoie le résultat du test, lisible. */
  test: () => Promise<{ ok: boolean; message: string }>;
  /** Choisit le programme claude.exe à la main ; renvoie un message d'erreur, ou null. */
  chooseClaudeCode: () => Promise<string | null>;
  resetClaudeCode: () => Promise<void>;
}

const api = () => window.nucleus.ai;

/** « forfait team (Exemple SA) » : compte utilisé par Claude Code. */
export function claudeCodeAccount(status: AiStatus | null): string {
  const info = status?.claudeCode;
  return `forfait ${info?.plan ?? 'claude.ai'}${info?.organization ? ` (${info.organization})` : ''}`;
}

/** État du moteur d'IA (la clé elle-même ne quitte jamais le processus principal). */
export const useAi = create<AiState>()((set, get) => ({
  status: null,

  load: async () => {
    try {
      set({ status: await api().status() });
    } catch {
      set({ status: null });
    }
  },

  setKey: async (key) => {
    try {
      set({ status: await api().setKey(key) });
      return null;
    } catch (e) {
      return errorMessage(e);
    }
  },

  removeKey: async () => {
    set({ status: await api().removeKey() });
  },

  setEngine: async (engine) => {
    try {
      set({ status: await api().setEngine(engine) });
      return null;
    } catch (e) {
      return errorMessage(e);
    }
  },

  chooseClaudeCode: async () => {
    try {
      const status = await api().chooseClaudeCode();
      if (status) set({ status });
      return null;
    } catch (e) {
      return errorMessage(e);
    }
  },

  resetClaudeCode: async () => {
    try {
      set({ status: await api().resetClaudeCode() });
    } catch {
      // État inchangé.
    }
  },

  test: async () => {
    try {
      const { model } = await api().test();
      const status = await api().status();
      set({ status });
      return status.engine === 'claude-code'
        ? { ok: true, message: `Claude Code est prêt : connecté au ${claudeCodeAccount(status)}.` }
        : { ok: true, message: `Connexion réussie : ${model} est accessible avec cette clé.` };
    } catch (e) {
      void get().load();
      return { ok: false, message: errorMessage(e) };
    }
  },
}));
