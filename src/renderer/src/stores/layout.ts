import { create } from 'zustand';
import { DEFAULT_SETTINGS, type LayoutSettings } from '../../../shared/types';

interface LayoutState extends LayoutSettings {
  init: () => Promise<void>;
  /** Met à jour la disposition ; l'enregistrement est regroupé pour ne pas écrire à chaque pixel. */
  update: (patch: Partial<LayoutSettings>) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useLayout = create<LayoutState>()((set, get) => ({
  ...DEFAULT_SETTINGS.layout,

  init: async () => {
    try {
      set(await window.nucleus.settings.get('layout'));
    } catch {
      // Valeurs par défaut conservées.
    }
  },

  update: (patch) => {
    set(patch);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const { leftOpen, rightOpen, leftWidth, rightWidth } = get();
      void window.nucleus.settings
        .set('layout', { leftOpen, rightOpen, leftWidth, rightWidth })
        .catch(() => undefined);
    }, 400);
  },
}));
