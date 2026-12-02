import { create } from 'zustand';
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/types';
import { errorMessage } from '../lib/errors';
import { useToast } from './toast';

/** Réglages modifiables depuis la page Réglages (le thème et la disposition ont leurs propres magasins). */
export type UserSettingKey = 'general' | 'appearance' | 'conversations' | 'ai' | 'data';
const KEYS: UserSettingKey[] = ['general', 'appearance', 'conversations', 'ai', 'data'];

type UserSettings = Pick<Settings, UserSettingKey>;

interface SettingsState extends UserSettings {
  loaded: boolean;
  load: () => Promise<void>;
  /**
   * Modifie un réglage : affiché tout de suite, enregistré par le processus principal (qui peut le refuser,
   * par exemple un raccourci déjà pris). Renvoie false en cas de refus ; la valeur précédente revient alors.
   */
  update: <K extends UserSettingKey>(key: K, patch: Partial<Settings[K]>) => Promise<boolean>;
}

export const useSettings = create<SettingsState>()((set, get) => ({
  general: DEFAULT_SETTINGS.general,
  appearance: DEFAULT_SETTINGS.appearance,
  conversations: DEFAULT_SETTINGS.conversations,
  ai: DEFAULT_SETTINGS.ai,
  data: DEFAULT_SETTINGS.data,
  loaded: false,

  load: async () => {
    try {
      const values = await Promise.all(KEYS.map((key) => window.nucleus.settings.get(key)));
      set({ ...(Object.fromEntries(KEYS.map((key, i) => [key, values[i]])) as UserSettings), loaded: true });
    } catch {
      // Valeurs par défaut conservées.
      set({ loaded: true });
    }
  },

  update: async (key, patch) => {
    const previous = get()[key];
    const next = { ...previous, ...patch } as Settings[typeof key];
    set({ [key]: next } as Partial<SettingsState>);
    try {
      await window.nucleus.settings.set(key, next);
      return true;
    } catch (e) {
      set({ [key]: previous } as Partial<SettingsState>);
      useToast.getState().error(errorMessage(e));
      return false;
    }
  },
}));
