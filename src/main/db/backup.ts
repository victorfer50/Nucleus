import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './connection';

/** daily : copie quotidienne ; pre-migration : avant une mise à jour du schéma ; pre-delete : avant la suppression d'un projet. */
export type BackupKind = 'daily' | 'pre-migration' | 'pre-delete';

const DAY_MS = 24 * 60 * 60 * 1000;
const FILE_RE = /^nucleus-(\d{8}T\d{6}Z)-(daily|pre-migration|pre-delete)\.db$/;

/** 2026-11-26T10:45:03.120Z → 20261126T104503Z (ordre alphabétique = ordre chronologique). */
export function backupStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function stampToDate(stamp: string): Date {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
  if (!m) return new Date(0);
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!));
}

export interface BackupFile {
  name: string;
  kind: BackupKind;
  date: Date;
}

export function listBackups(dir: string): BackupFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((name) => {
      const m = FILE_RE.exec(name);
      return m ? { name, kind: m[2] as BackupKind, date: stampToDate(m[1]!) } : null;
    })
    .filter((b): b is BackupFile => b !== null)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** Copie à chaud de la base (API de sauvegarde SQLite : cohérente même pendant l'utilisation). */
export async function backupDatabase(
  db: Db,
  dir: string,
  kind: BackupKind,
  now = new Date(),
): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `nucleus-${backupStamp(now)}-${kind}.db`);
  await db.backup(file);
  pruneBackups(dir, kind);
  return file;
}

/** Garde les `keep` copies les plus récentes de chaque type. */
export function pruneBackups(dir: string, kind: BackupKind, keep = 7): string[] {
  const removed: string[] = [];
  listBackups(dir)
    .filter((b) => b.kind === kind)
    .slice(keep)
    .forEach((b) => {
      rmSync(join(dir, b.name), { force: true });
      removed.push(b.name);
    });
  return removed;
}

/** Sauvegarde quotidienne : seulement si la dernière a plus de 24 h. */
export async function dailyBackupIfDue(db: Db, dir: string, now = new Date()): Promise<string | null> {
  const last = listBackups(dir).find((b) => b.kind === 'daily');
  if (last && now.getTime() - last.date.getTime() < DAY_MS) return null;
  return backupDatabase(db, dir, 'daily', now);
}
