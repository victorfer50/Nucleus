// Son de fin de réponse importé depuis le PC : copié dans le dossier de Nucléus (il reste disponible même
// si l'original est déplacé), puis lu par l'interface à partir de ses octets (aucun accès au disque côté interface).
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { Db } from './db/connection';
import { UserError } from './errors';

const SETTING = 'internal.sound';
const EXTENSIONS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.webm'];
const MAX_BYTES = 5 * 1024 * 1024;

export const SOUND_EXTENSIONS = EXTENSIONS.map((e) => e.slice(1));

interface StoredSound {
  file: string;
  name: string;
}

function readSetting(db: Db): StoredSound | null {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(SETTING) as
    { value_json: string } | undefined;
  try {
    const value = row ? (JSON.parse(row.value_json) as Partial<StoredSound>) : null;
    return value && typeof value.file === 'string' && typeof value.name === 'string'
      ? { file: value.file, name: value.name }
      : null;
  } catch {
    return null;
  }
}

/** Importe un fichier audio et renvoie son nom d'origine. */
export function importSound(db: Db, dataDir: string, source: string): string {
  const ext = extname(source).toLowerCase();
  if (!EXTENSIONS.includes(ext)) {
    throw new UserError(`Format non pris en charge : choisissez un fichier ${SOUND_EXTENSIONS.join(', ')}.`);
  }
  if (statSync(source).size > MAX_BYTES) throw new UserError('Ce son est trop lourd (5 Mo au plus).');
  const dir = join(dataDir, 'sounds');
  mkdirSync(dir, { recursive: true });
  const previous = readSetting(db);
  const file = `fin-de-reponse-${Date.now()}${ext}`;
  copyFileSync(source, join(dir, file));
  if (previous) rmSync(join(dir, previous.file), { force: true });
  const name = basename(source);
  db.prepare(
    `INSERT INTO settings (key, value_json) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`,
  ).run(SETTING, JSON.stringify({ file, name }));
  return name;
}

/** Son importé (nom et octets), ou null s'il n'y en a pas. */
export function readSound(db: Db, dataDir: string): { name: string; data: Uint8Array } | null {
  const stored = readSetting(db);
  if (!stored) return null;
  try {
    return { name: stored.name, data: new Uint8Array(readFileSync(join(dataDir, 'sounds', stored.file))) };
  } catch {
    return null;
  }
}

export function soundName(db: Db): string | null {
  return readSetting(db)?.name ?? null;
}

export function removeSound(db: Db, dataDir: string): void {
  const stored = readSetting(db);
  if (stored) rmSync(join(dataDir, 'sounds', stored.file), { force: true });
  db.prepare('DELETE FROM settings WHERE key = ?').run(SETTING);
}
