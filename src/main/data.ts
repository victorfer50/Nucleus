// Réglages › Données : sauvegardes, restauration, export et import de toute la base, effacement complet.
// Remplacer la base pendant qu'elle est ouverte est risqué : restauration, import et effacement sont
// programmés, puis appliqués au redémarrage, avant l'ouverture de la base (une copie est faite avant).
import Database from 'better-sqlite3';
import { copyFileSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BackupInfo } from '../shared/types';
import { backupDatabase, listBackups } from './db/backup';
import { openDatabase } from './db/connection';
import { UserError } from './errors';

export function listBackupInfos(dir: string): BackupInfo[] {
  return listBackups(dir).map((b) => {
    let size = 0;
    try {
      size = statSync(join(dir, b.name)).size;
    } catch {
      // Fichier disparu entre-temps.
    }
    return { name: b.name, kind: b.kind, date: b.date.toISOString(), size };
  });
}

export type PendingAction = { kind: 'restore'; source: string } | { kind: 'erase' };

const PENDING_FILE = 'pending-action.json';

/** Vérifie qu'un fichier est une base Nucléus utilisable par cette version. */
export function checkNucleusDatabase(file: string, latestSchema: number): void {
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const version = db.pragma('user_version', { simple: true }) as number;
    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
        (t) => t.name,
      ),
    );
    if (!tables.has('projects') || !tables.has('conversations') || version < 1) {
      throw new UserError('Ce fichier n’est pas une base de données Nucléus.');
    }
    if (version > latestSchema) {
      throw new UserError(
        'Cette base vient d’une version plus récente de Nucléus : mettez l’application à jour avant de l’importer.',
      );
    }
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('Ce fichier n’est pas une base de données lisible.');
  } finally {
    db?.close();
  }
}

/** Programme une restauration (ou un effacement), appliquée au prochain démarrage. */
export function schedulePendingAction(dataDir: string, action: PendingAction): void {
  writeFileSync(join(dataDir, PENDING_FILE), JSON.stringify(action), 'utf8');
}

/**
 * Au démarrage, avant d'ouvrir la base : applique l'action programmée, après une copie de la base actuelle.
 * Renvoie l'action appliquée, ou null s'il n'y en avait pas.
 */
export async function runPendingAction(
  dataDir: string,
  dbPath: string,
  backupDir: string,
  keep: number,
): Promise<PendingAction['kind'] | null> {
  const file = join(dataDir, PENDING_FILE);
  if (!existsSync(file)) return null;
  let action: PendingAction | null;
  try {
    action = JSON.parse(readFileSync(file, 'utf8')) as PendingAction;
  } catch {
    action = null;
  }
  // Retiré d'abord : une action qui échoue ne doit pas se rejouer à chaque démarrage.
  rmSync(file, { force: true });
  if (action?.kind !== 'restore' && action?.kind !== 'erase') return null;
  if (action.kind === 'restore' && !existsSync(action.source)) {
    console.warn('Restauration annulée : fichier introuvable', action.source);
    return null;
  }

  // La copie de la base actuelle peut faire le ménage parmi les sauvegardes : la source est mise de côté avant.
  const staged = `${dbPath}.restore`;
  if (action.kind === 'restore') copyFileSync(action.source, staged);

  if (existsSync(dbPath)) {
    const current = openDatabase(dbPath);
    try {
      await backupDatabase(current, backupDir, 'pre-restore', new Date(), keep);
    } finally {
      current.close();
    }
  }
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${dbPath}${suffix}`, { force: true });
  if (action.kind === 'restore') {
    copyFileSync(staged, dbPath);
    rmSync(staged, { force: true });
  } else {
    rmSync(join(dataDir, 'sounds'), { recursive: true, force: true });
  }
  return action.kind;
}
