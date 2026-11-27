import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../../src/main/db/connection';
import {
  backupDatabase,
  backupStamp,
  dailyBackupIfDue,
  listBackups,
  pruneBackups,
} from '../../src/main/db/backup';
import { createTestDb, insertProject } from './helpers';

describe('sauvegardes', () => {
  let dir: string;
  let db: Db;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'nucleus-backup-'));
    db = await createTestDb();
    insertProject(db, 'p1', 'Projet Alpha');
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('produit une copie lisible de la base', async () => {
    const file = await backupDatabase(db, dir, 'daily', new Date('2026-11-26T10:00:00Z'));
    const copy = openDatabase(file);
    expect(copy.prepare('SELECT name FROM projects').get()).toEqual({ name: 'Projet Alpha' });
    copy.close();
  });

  it('ne fait qu’une sauvegarde quotidienne par 24 heures', async () => {
    const t0 = new Date('2026-11-26T10:00:00Z');
    expect(await dailyBackupIfDue(db, dir, t0)).not.toBeNull();
    expect(await dailyBackupIfDue(db, dir, new Date('2026-11-27T09:00:00Z'))).toBeNull();
    expect(await dailyBackupIfDue(db, dir, new Date('2026-11-27T10:00:01Z'))).not.toBeNull();
    expect(listBackups(dir)).toHaveLength(2);
  });

  it('garde les sept copies les plus récentes de chaque type', () => {
    for (let day = 1; day <= 9; day++) {
      const stamp = backupStamp(new Date(Date.UTC(2026, 10, day, 8)));
      writeFileSync(join(dir, `nucleus-${stamp}-daily.db`), '');
    }
    writeFileSync(join(dir, `nucleus-${backupStamp(new Date(Date.UTC(2026, 9, 1)))}-pre-migration.db`), '');

    const removed = pruneBackups(dir, 'daily');
    expect(removed).toHaveLength(2);
    const remaining = listBackups(dir);
    expect(remaining.filter((b) => b.kind === 'daily')).toHaveLength(7);
    expect(remaining.filter((b) => b.kind === 'pre-migration')).toHaveLength(1);
    expect(remaining[0]?.date.toISOString()).toBe('2026-11-09T08:00:00.000Z');
  });
});
