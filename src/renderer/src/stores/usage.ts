import { create } from 'zustand';
import { DEFAULT_USAGE_FILTER, type UsageFilter, type UsageReport } from '../../../shared/types';
import { errorMessage } from '../lib/errors';
import { useToast } from './toast';

interface UsageState {
  filter: UsageFilter;
  /** Dernier rapport reçu : gardé (atténué) pendant le calcul du suivant, sans saut de mise en page. */
  report: UsageReport | null;
  loading: boolean;
  error: string | null;
  load: () => Promise<void>;
  setFilter: (patch: Partial<UsageFilter>) => void;
  resetFilter: () => void;
  exportCsv: () => Promise<void>;
}

let request = 0;

/** Page Consommation : filtre courant et rapport calculé par le processus principal. */
export const useUsage = create<UsageState>()((set, get) => ({
  filter: DEFAULT_USAGE_FILTER,
  report: null,
  loading: false,
  error: null,
  load: async () => {
    const id = ++request;
    set({ loading: true });
    try {
      const report = await window.nucleus.usage.report(get().filter);
      // Une demande plus récente (filtre changé entre-temps) l'emporte.
      if (id === request) set({ report, loading: false, error: null });
    } catch (error) {
      if (id === request) set({ loading: false, error: errorMessage(error) });
    }
  },
  setFilter: (patch) => {
    set((s) => ({ filter: { ...s.filter, ...patch } }));
    void get().load();
  },
  resetFilter: () => {
    set((s) => ({ filter: { ...DEFAULT_USAGE_FILTER, period: s.filter.period } }));
    void get().load();
  },
  exportCsv: async () => {
    try {
      const file = await window.nucleus.usage.exportCsv(get().filter);
      if (file) useToast.getState().show(`Consommation exportée : ${file}`);
    } catch (error) {
      useToast.getState().error(`Export impossible : ${errorMessage(error)}`);
    }
  },
}));
