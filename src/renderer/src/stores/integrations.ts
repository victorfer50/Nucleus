import { create } from 'zustand';
import type { Integration, IntegrationInput } from '../../../shared/types';
import { errorMessage } from '../lib/errors';
import { useToast } from './toast';

interface IntegrationsState {
  /** null : pas encore chargées. */
  items: Integration[] | null;
  /** Connexion en cours de test (bouton « Tester »). */
  testing: string | null;
  load: () => Promise<void>;
  /** Teste puis enregistre ; renvoie un message d'erreur, ou null si la connexion est enregistrée. */
  save: (id: string | null, input: IntegrationInput) => Promise<string | null>;
  test: (id: string) => Promise<Integration | null>;
  remove: (id: string) => Promise<void>;
}

const api = () => window.nucleus.integrations;

const upsert = (items: Integration[] | null, item: Integration) =>
  items?.some((i) => i.id === item.id)
    ? items.map((i) => (i.id === item.id ? item : i))
    : [...(items ?? []), item];

/** Connexions aux services de tickets (les jetons ne quittent jamais le processus principal). */
export const useIntegrations = create<IntegrationsState>()((set, get) => ({
  items: null,
  testing: null,

  load: async () => {
    try {
      set({ items: await api().list() });
    } catch (error) {
      useToast.getState().error(`Connexions illisibles : ${errorMessage(error)}`);
      set({ items: [] });
    }
  },

  save: async (id, input) => {
    try {
      const saved = await api().save(id, input);
      set({ items: upsert(get().items, saved) });
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  },

  test: async (id) => {
    set({ testing: id });
    try {
      const tested = await api().test(id);
      set({ items: upsert(get().items, tested) });
      return tested;
    } catch (error) {
      useToast.getState().error(errorMessage(error));
      return null;
    } finally {
      set({ testing: null });
    }
  },

  remove: async (id) => {
    try {
      await api().remove(id);
      set({ items: (get().items ?? []).filter((i) => i.id !== id) });
    } catch (error) {
      useToast.getState().error(`Suppression impossible : ${errorMessage(error)}`);
    }
  },
}));
