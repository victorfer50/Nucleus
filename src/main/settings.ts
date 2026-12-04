import { z } from 'zod';
import { COLOR_KEYS, EFFORTS, LIMITS, type ColorKey } from '../shared/catalog';
import {
  AUTO_ARCHIVE_DAYS,
  DEFAULT_SETTINGS,
  GLOBAL_SHORTCUTS,
  THEME_PREFERENCES,
  ZOOM_LEVELS,
  type SettingKey,
  type Settings,
} from '../shared/types';
import type { GitHost } from '../shared/gitHosting';
import { CURRENCIES } from '../shared/money';
import type { Db } from './db/connection';
import { UserError } from './errors';

/** Schéma de validation de chaque réglage exposé à l'interface. */
const SETTING_SCHEMAS: { [K in SettingKey]: z.ZodType<Settings[K]> } = {
  theme: z.enum(THEME_PREFERENCES),
  layout: z.object({
    leftOpen: z.boolean(),
    rightOpen: z.boolean(),
    leftWidth: z.number().int().min(220).max(560),
    rightWidth: z.number().int().min(280).max(640),
  }),
  sidebar: z.object({ pinnedCollapsed: z.boolean(), recentCollapsed: z.boolean() }),
  general: z.object({
    startupView: z.enum(['space', 'last-conversation']),
    closeToTray: z.boolean(),
    globalShortcut: z.enum(GLOBAL_SHORTCUTS).nullable(),
    confirmArchive: z.boolean(),
    currency: z.enum(CURRENCIES),
  }),
  appearance: z.object({
    zoom: z.union(
      ZOOM_LEVELS.map((z1) => z.literal(z1)) as [z.ZodLiteral<number>, ...z.ZodLiteral<number>[]],
    ),
    reduceMotion: z.boolean(),
    accent: z.enum(COLOR_KEYS as [ColorKey, ...ColorKey[]]),
    density: z.enum(['comfortable', 'compact']),
    showLegend: z.boolean(),
    showLabels: z.boolean(),
    chatWidth: z.enum(['narrow', 'normal', 'wide', 'full']),
  }),
  conversations: z.object({
    sendKey: z.enum(['enter', 'ctrl-enter']),
    reasoning: z.enum(['expanded', 'collapsed', 'hidden']),
    notify: z.boolean(),
    showMeta: z.boolean(),
    recentCount: z.number().int().min(3).max(20),
    autoTitle: z.enum(['first-message', 'ai']),
    autoArchiveDays: z.union(
      AUTO_ARCHIVE_DAYS.map((d) => z.literal(d)) as [z.ZodLiteral<number>, ...z.ZodLiteral<number>[]],
    ),
    sound: z.enum(['none', 'chime', 'custom']),
  }),
  ai: z.object({
    defaultModel: z.string().trim().min(1).max(100),
    defaultEffort: z.enum(EFFORTS).nullable(),
    defaultMaxTokens: z.number().int().min(1).max(LIMITS.maxTokens),
    commonInstructions: z.string().max(LIMITS.systemPrompt),
    projectModel: z.string().trim().min(1).max(100),
    autoRetry: z.boolean(),
  }),
  data: z.object({ backupKeep: z.number().int().min(1).max(60) }),
  session: z.object({ lastConversationId: z.string().max(64).nullable() }),
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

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
/** Choisi par le sélecteur de dossiers de Windows, jamais saisi par l'interface. */
const PROJECTS_ROOT_KEY = 'internal.projects-root';
const projectsRootSchema = z.string().min(3).max(1000);
/** Derniers taux de change de la BCE téléchargés, avec le moment du téléchargement. */
const EXCHANGE_RATES_KEY = 'internal.exchange-rates';
const exchangeRatesSchema = z.object({
  EUR: z.number().positive(),
  GBP: z.number().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  source: z.literal('ecb'),
  fetchedAt: z.number().int().nonnegative(),
});
export type CachedExchangeRates = z.infer<typeof exchangeRatesSchema>;
/** Compte GitHub ou GitLab relié (un par service) : jeton chiffré par le système, encodé en base64. */
const gitHostKey = (kind: GitHost) => `internal.git-host.${kind}`;
const storedGitHostSchema = z.object({
  baseUrl: z.string().url(),
  login: z.string().min(1).max(200),
  displayName: z.string().max(300).nullable(),
  profileUrl: z.string().url(),
  secret: z.string().min(1),
  secretHint: z.string().max(8),
  status: z.enum(['ok', 'error']),
  statusMessage: z.string().max(1000).nullable(),
  checkedAt: z.string(),
  createdAt: z.string(),
});
export type StoredGitHost = z.infer<typeof storedGitHostSchema>;

export interface SettingsStore {
  get<K extends SettingKey>(key: K): Settings[K];
  /** Valide une valeur sans l'enregistrer ; lève une UserError lisible si elle ne convient pas. */
  parse<K extends SettingKey>(key: K, value: unknown): Settings[K];
  /** Valide la valeur ; lève une erreur si elle ne correspond pas au réglage. */
  set<K extends SettingKey>(key: K, value: unknown): Settings[K];
  getWindowState(): WindowState | undefined;
  setWindowState(state: WindowState): void;
  /** Emplacement des dossiers des projets choisi par l'utilisateur ; null = emplacement par défaut. */
  getProjectsRoot(): string | null;
  setProjectsRoot(path: string | null): void;
  getExchangeRates(): CachedExchangeRates | undefined;
  setExchangeRates(rates: CachedExchangeRates): void;
  getGitHost(kind: GitHost): StoredGitHost | undefined;
  setGitHost(kind: GitHost, host: StoredGitHost): void;
  removeGitHost(kind: GitHost): void;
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
      // Un réglage enregistré par une version précédente reçoit les valeurs par défaut des champs ajoutés depuis.
      const raw = read(key);
      const fallback = DEFAULT_SETTINGS[key];
      const value = isPlainObject(raw) && isPlainObject(fallback) ? { ...(fallback as object), ...raw } : raw;
      const parsed = SETTING_SCHEMAS[key].safeParse(value);
      return parsed.success ? parsed.data : fallback;
    },
    parse(key, value) {
      const parsed = SETTING_SCHEMAS[key].safeParse(value);
      if (!parsed.success) throw new UserError('Ce réglage n’est pas valide.');
      return parsed.data;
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
    getProjectsRoot() {
      const parsed = projectsRootSchema.safeParse(read(PROJECTS_ROOT_KEY));
      return parsed.success ? parsed.data : null;
    },
    setProjectsRoot(path) {
      if (path === null) db.prepare('DELETE FROM settings WHERE key = ?').run(PROJECTS_ROOT_KEY);
      else upsert.run(PROJECTS_ROOT_KEY, JSON.stringify(projectsRootSchema.parse(path)));
    },
    getExchangeRates() {
      const parsed = exchangeRatesSchema.safeParse(read(EXCHANGE_RATES_KEY));
      return parsed.success ? parsed.data : undefined;
    },
    setExchangeRates(rates) {
      upsert.run(EXCHANGE_RATES_KEY, JSON.stringify(exchangeRatesSchema.parse(rates)));
    },
    getGitHost(kind) {
      const parsed = storedGitHostSchema.safeParse(read(gitHostKey(kind)));
      return parsed.success ? parsed.data : undefined;
    },
    setGitHost(kind, host) {
      upsert.run(gitHostKey(kind), JSON.stringify(storedGitHostSchema.parse(host)));
    },
    removeGitHost(kind) {
      db.prepare('DELETE FROM settings WHERE key = ?').run(gitHostKey(kind));
    },
  };
}
