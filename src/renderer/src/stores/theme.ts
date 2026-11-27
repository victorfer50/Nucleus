import { create } from 'zustand';
import type { Theme } from '../../../shared/types';
import { applyTheme } from '../lib/theme';

interface ThemeState {
  theme: Theme;
  error: string | null;
  toggle: () => void;
}

export const useTheme = create<ThemeState>()((set, get) => ({
  theme: window.nucleus.initialTheme,
  error: null,
  toggle: () => {
    const previous = get().theme;
    const next: Theme = previous === 'dark' ? 'light' : 'dark';
    set({ theme: next, error: null });
    applyTheme(next);
    window.nucleus.settings.set('theme', next).catch((e: unknown) => {
      set({ theme: previous, error: e instanceof Error ? e.message : String(e) });
      applyTheme(previous);
    });
  },
}));
