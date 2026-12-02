import { create } from 'zustand';
import type { Theme, ThemePreference } from '../../../shared/types';
import { applyTheme } from '../lib/theme';

interface ThemeState {
  /** Choix de l'utilisateur : clair, sombre, ou celui de Windows. */
  preference: ThemePreference;
  /** Thème affiché. */
  theme: Theme;
  error: string | null;
  init: () => Promise<void>;
  setPreference: (preference: ThemePreference) => void;
  /** Bouton de la barre de titre : passe au thème opposé à celui affiché. */
  toggle: () => void;
}

const systemQuery = () => window.matchMedia?.('(prefers-color-scheme: dark)');
const systemTheme = (): Theme => (systemQuery()?.matches === false ? 'light' : 'dark');
const resolve = (preference: ThemePreference): Theme =>
  preference === 'system' ? systemTheme() : preference;

export const useTheme = create<ThemeState>()((set, get) => {
  // Thème « suivre Windows » : l'interface suit les changements du système.
  systemQuery()?.addEventListener('change', () => {
    if (get().preference !== 'system') return;
    const theme = systemTheme();
    set({ theme });
    applyTheme(theme);
  });

  return {
    preference: window.nucleus.initialTheme,
    theme: window.nucleus.initialTheme,
    error: null,

    init: async () => {
      try {
        const preference = await window.nucleus.settings.get('theme');
        const theme = resolve(preference);
        set({ preference, theme });
        applyTheme(theme);
      } catch {
        // Thème de départ conservé.
      }
    },

    setPreference: (preference) => {
      const previous = { preference: get().preference, theme: get().theme };
      const theme = resolve(preference);
      set({ preference, theme, error: null });
      applyTheme(theme);
      window.nucleus.settings.set('theme', preference).catch((e: unknown) => {
        set({ ...previous, error: e instanceof Error ? e.message : String(e) });
        applyTheme(previous.theme);
      });
    },

    toggle: () => get().setPreference(get().theme === 'dark' ? 'light' : 'dark'),
  };
});
