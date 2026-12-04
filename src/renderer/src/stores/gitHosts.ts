import { create } from 'zustand';
import type { GitHost, GitHostAccount, GitHostInput } from '../../../shared/gitHosting';
import { errorMessage } from '../lib/errors';
import { useToast } from './toast';

interface GitHostsState {
  /** null : pas encore chargés. */
  accounts: GitHostAccount[] | null;
  /** Compte en cours de vérification (bouton « Tester »). */
  testing: GitHost | null;
  load: () => Promise<void>;
  /** Vérifie puis enregistre ; renvoie un message d'erreur, ou null si le compte est relié. */
  save: (input: GitHostInput) => Promise<string | null>;
  test: (kind: GitHost) => Promise<GitHostAccount | null>;
  remove: (kind: GitHost) => Promise<void>;
}

const api = () => window.nucleus.gitHosts;

const upsert = (accounts: GitHostAccount[] | null, account: GitHostAccount) =>
  [...(accounts ?? []).filter((a) => a.kind !== account.kind), account].sort((a, b) =>
    a.kind.localeCompare(b.kind),
  );

/** Comptes GitHub / GitLab reliés (les jetons ne quittent jamais le processus principal). */
export const useGitHosts = create<GitHostsState>()((set, get) => ({
  accounts: null,
  testing: null,

  load: async () => {
    try {
      set({ accounts: await api().list() });
    } catch (error) {
      useToast.getState().error(`Comptes GitHub / GitLab illisibles : ${errorMessage(error)}`);
      set({ accounts: [] });
    }
  },

  save: async (input) => {
    try {
      const saved = await api().save(input);
      set({ accounts: upsert(get().accounts, saved) });
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  },

  test: async (kind) => {
    set({ testing: kind });
    try {
      const tested = await api().test(kind);
      set({ accounts: upsert(get().accounts, tested) });
      return tested;
    } catch (error) {
      useToast.getState().error(errorMessage(error));
      return null;
    } finally {
      set({ testing: null });
    }
  },

  remove: async (kind) => {
    try {
      await api().remove(kind);
      set({ accounts: (get().accounts ?? []).filter((a) => a.kind !== kind) });
    } catch (error) {
      useToast.getState().error(`Déconnexion impossible : ${errorMessage(error)}`);
    }
  },
}));
