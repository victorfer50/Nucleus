import Database from 'better-sqlite3';
import { foldText } from '../../shared/text';

export type Db = Database.Database;

/** Ouvre la base et applique les réglages SQLite communs à toutes les connexions. */
export function openDatabase(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  // Repli des textes pour la recherche (sans accents ni casse), utilisé par les migrations.
  db.function('nucleus_fold', { deterministic: true }, (value: unknown) => foldText(String(value ?? '')));
  return db;
}

export function sqliteVersion(db: Db): string {
  return (db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v;
}

/** Nombre de tables métier (hors tables internes SQLite et tables techniques de l'index plein texte). */
export function countTables(db: Db): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'messages_fts%'`,
    )
    .get() as { n: number };
  return row.n;
}
