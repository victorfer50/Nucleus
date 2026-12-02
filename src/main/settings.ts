import { z } from 'zod';
import { DEFAULT_SETTINGS, THEMES, type SettingKey, type Settings } from '../shared/types';
import type { Db } from './db/connection';

/** Schéma de validation de chaque réglage exposé à l'interface. */
const SETTING_SCHEMAS: { [K in SettingKey]: z.ZodType<Settings[K]> } = {
  theme: z.enum(THEMES),
  layout: z.object({
    leftOpen: z.boolean(),
    rightOpen: z.boolean(),
    leftWidth: z.number().int().min(220).max(560),
    rightWidth: z.number().int().min(280).max(640),
  }),
  sidebar: z.object({ pinnedCollapsed: z.boolean(), recentCollapsed: z.boolean() }),
};

export const settingKeySchema = z.enum(Object.keys(SETTING_SCHEMAS) as [SettingKey, ...SettingKey[]]);

/** État de la fenêtre : réservé au processus principal, jamais modifiable depuis l'interface. */
const windowStateSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().min(320),
  height: z.number().int().min(240),
  maximized: z.boolean(),
});
export type WindowState = z.infer<typeof windowStateSchema>;

const WINDOW_STATE_KEY = 'internal.window';

export interface SettingsStore {
  get<K extends SettingKey>(key: K): Settings[K];
  /** Valide la valeur ; lève une erreur si elle ne correspond pas au réglage. */
  set<K extends SettingKey>(key: K, value: unknown): Settings[K];
  getWindowState(): WindowState | undefined;
  setWindowState(state: WindowState): void;
}

export function createSettingsStore(db: Db): SettingsStore {
  const select = db.prepare('SELECT value_json FROM settings WHERE key = ?');
  const upsert = db.prepare(
    'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json',
  );

  const read = (key: string): unknown => {
    const row = select.get(key) as { value_json: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value_json);
    } catch {
      return undefined;
    }
  };

  return {
    get(key) {
      const parsed = SETTING_SCHEMAS[key].safeParse(read(key));
      return parsed.success ? parsed.data : DEFAULT_SETTINGS[key];
    },
    set(key, value) {
      const valid = SETTING_SCHEMAS[key].parse(value);
      upsert.run(key, JSON.stringify(valid));
      return valid;
    },
    getWindowState() {
      const parsed = windowStateSchema.safeParse(read(WINDOW_STATE_KEY));
      return parsed.success ? parsed.data : undefined;
    },
    setWindowState(state) {
      upsert.run(WINDOW_STATE_KEY, JSON.stringify(windowStateSchema.parse(state)));
    },
  };
}
