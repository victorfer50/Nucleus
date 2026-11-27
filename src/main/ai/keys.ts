// Clé API chiffrée par le système (Electron safeStorage, API asynchrone : DPAPI sous Windows).
// Elle est lue uniquement dans le processus principal et n'est jamais renvoyée à l'interface ni journalisée.
import type { Db } from '../db/connection';
import { UserError } from '../errors';

/** Chiffrement du système, injecté (safeStorage en production, une imitation dans les tests). */
export interface Encryptor {
  isAvailable(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  /** `reEncrypt` : la clé de chiffrement du système a changé, la valeur doit être chiffrée à nouveau. */
  decrypt(data: Buffer): Promise<{ value: string; reEncrypt: boolean }>;
}

const KEY_SETTING = 'internal.anthropic-key';

export class KeyError extends UserError {}

export interface KeyStore {
  hasKey(): boolean;
  /** Quatre derniers caractères, pour reconnaître la clé sans l'exposer. */
  hint(): string | null;
  get(): Promise<string | null>;
  set(key: string): Promise<void>;
  remove(): void;
  encryptionAvailable(): Promise<boolean>;
}

export function createKeyStore(db: Db, encryptor: Encryptor): KeyStore {
  const read = () =>
    (
      db.prepare('SELECT value_json FROM settings WHERE key = ?').get(KEY_SETTING) as
        { value_json: string } | undefined
    )?.value_json;

  const decode = (): { data: string; hint: string } | null => {
    const raw = read();
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as { data?: unknown; hint?: unknown };
      return typeof value.data === 'string' && typeof value.hint === 'string'
        ? { data: value.data, hint: value.hint }
        : null;
    } catch {
      return null;
    }
  };

  const write = async (clean: string) => {
    const value = {
      data: (await encryptor.encrypt(clean)).toString('base64'),
      hint: clean.slice(-4),
    };
    db.prepare(
      `INSERT INTO settings (key, value_json) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`,
    ).run(KEY_SETTING, JSON.stringify(value));
  };

  return {
    hasKey: () => decode() !== null,
    hint: () => decode()?.hint ?? null,
    encryptionAvailable: () => encryptor.isAvailable(),
    get: async () => {
      const stored = decode();
      if (!stored || !(await encryptor.isAvailable())) return null;
      try {
        const { value, reEncrypt } = await encryptor.decrypt(Buffer.from(stored.data, 'base64'));
        if (reEncrypt) await write(value);
        return value;
      } catch {
        // Clé chiffrée sur un autre poste ou un autre compte Windows : illisible ici.
        return null;
      }
    },
    set: async (key) => {
      const clean = key.trim();
      if (!/^\S{20,400}$/.test(clean)) throw new KeyError('Cette clé API ne semble pas valide.');
      if (!(await encryptor.isAvailable())) {
        throw new KeyError(
          'Le chiffrement du système est indisponible : la clé ne peut pas être enregistrée.',
        );
      }
      await write(clean);
    },
    remove: () => {
      db.prepare('DELETE FROM settings WHERE key = ?').run(KEY_SETTING);
    },
  };
}
