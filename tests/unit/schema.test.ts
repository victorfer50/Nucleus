import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countTables, openDatabase, type Db } from '../../src/main/db/connection';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, migrate, schemaVersion } from '../../src/main/db/migrate';
import { createTestDb, insertAgent, insertConversation, insertMessage, insertProject } from './helpers';

describe('migrations', () => {
  it('crée le schéma complet sur une base vide', async () => {
    const db = openDatabase(':memory:');
    expect(schemaVersion(db)).toBe(0);
    expect(await migrate(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    expect(countTables(db)).toBe(14);
    db.close();
  });

  it('relie les messages existants en fil et retient le dernier comme fil affiché (schéma 3)', async () => {
    const db = openDatabase(':memory:');
    await migrate(db, { migrations: MIGRATIONS.slice(0, 2) });
    insertProject(db, 'p1');
    insertConversation(db, 'c1', 'p1', null);
    insertConversation(db, 'c2', 'p1', null);
    const add = db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, '2026-11-26')`,
    );
    add.run('m1', 'c1', 'user', 'un');
    add.run('x1', 'c2', 'user', 'autre');
    add.run('m2', 'c1', 'assistant', 'deux');
    add.run('m3', 'c1', 'user', 'trois');

    expect(await migrate(db)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    const parents = db.prepare('SELECT id, parent_id FROM messages ORDER BY seq').all();
    expect(parents).toEqual([
      { id: 'm1', parent_id: null },
      { id: 'x1', parent_id: null },
      { id: 'm2', parent_id: 'm1' },
      { id: 'm3', parent_id: 'm2' },
    ]);
    const leaves = db.prepare('SELECT id, current_leaf_id FROM conversations ORDER BY id').all();
    expect(leaves).toEqual([
      { id: 'c1', current_leaf_id: 'm3' },
      { id: 'c2', current_leaf_id: 'x1' },
    ]);
    db.close();
  });

  it('ne fait rien si la base est à jour', async () => {
    const db = await createTestDb();
    expect(await migrate(db)).toEqual([]);
    db.close();
  });

  it('sauvegarde avant de migrer une base existante, jamais une base neuve', async () => {
    const calls: number[] = [];
    const backup = async (from: number) => calls.push(from);

    const fresh = openDatabase(':memory:');
    await migrate(fresh, { backupBeforeMigration: backup });
    expect(calls).toEqual([]);

    const next = [
      { version: 1, name: 'init', sql: 'CREATE TABLE a (x INTEGER)' },
      { version: 2, name: 'more', sql: 'CREATE TABLE b (y INTEGER)' },
    ];
    const existing = openDatabase(':memory:');
    await migrate(existing, { migrations: next.slice(0, 1) });
    await migrate(existing, { migrations: next, backupBeforeMigration: backup });
    expect(calls).toEqual([1]);
    expect(schemaVersion(existing)).toBe(2);
    fresh.close();
    existing.close();
  });

  it('annule entièrement une migration en échec', async () => {
    const db = openDatabase(':memory:');
    const broken = [
      { version: 1, name: 'broken', sql: 'CREATE TABLE ok (x INTEGER); CREATE TABLE ok (x INTEGER);' },
    ];
    await expect(migrate(db, { migrations: broken })).rejects.toThrow();
    expect(schemaVersion(db)).toBe(0);
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'ok'`).get()).toBeUndefined();
    db.close();
  });

  it('refuse une base créée par une version plus récente', async () => {
    const db = openDatabase(':memory:');
    db.pragma('user_version = 99');
    await expect(migrate(db)).rejects.toThrow(/plus récente/);
    db.close();
  });
});

describe('règles du schéma', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
    insertProject(db, 'p1');
    insertProject(db, 'p2');
  });
  afterEach(() => db.close());

  it('accepte une hiérarchie d’agents sur plusieurs niveaux', () => {
    insertAgent(db, 'a1', 'p1');
    insertAgent(db, 'a2', 'p1', 'a1');
    insertAgent(db, 'a3', 'p1', 'a2');
    insertAgent(db, 'a4', 'p1', 'a3');
    const depth = db
      .prepare(
        `WITH RECURSIVE up(id, parent_id, depth) AS (
           SELECT id, parent_id, 1 FROM agents WHERE id = 'a4'
           UNION ALL SELECT a.id, a.parent_id, up.depth + 1 FROM agents a JOIN up ON a.id = up.parent_id
         ) SELECT MAX(depth) AS d FROM up`,
      )
      .get() as { d: number };
    expect(depth.d).toBe(4);
  });

  it('refuse un parent appartenant à un autre projet', () => {
    insertAgent(db, 'a1', 'p1');
    expect(() => insertAgent(db, 'b1', 'p2', 'a1')).toThrow(/same project/);
    insertAgent(db, 'b1', 'p2');
    expect(() => db.prepare(`UPDATE agents SET parent_id = 'a1' WHERE id = 'b1'`).run()).toThrow(
      /same project/,
    );
  });

  it('conserve les conversations quand une branche d’agents est supprimée', () => {
    insertAgent(db, 'a1', 'p1');
    insertAgent(db, 'a2', 'p1', 'a1');
    insertConversation(db, 'c1', 'p1', 'a2');
    insertMessage(db, 'm1', 'c1', 'Bonjour');

    db.prepare(`DELETE FROM agents WHERE id = 'a1'`).run();

    expect(db.prepare('SELECT COUNT(*) AS n FROM agents').get()).toEqual({ n: 0 });
    expect(db.prepare(`SELECT agent_id FROM conversations WHERE id = 'c1'`).get()).toEqual({
      agent_id: null,
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual({ n: 1 });
  });

  it('supprime tout le contenu d’un projet supprimé', () => {
    insertAgent(db, 'a1', 'p1');
    insertConversation(db, 'c1', 'p1', 'a1');
    insertMessage(db, 'm1', 'c1', 'Bonjour');

    db.prepare(`DELETE FROM projects WHERE id = 'p1'`).run();

    for (const table of ['agents', 'conversations', 'messages']) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  });
});

describe('recherche plein texte', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
    insertProject(db, 'p1');
    insertConversation(db, 'c1', 'p1', null);
  });
  afterEach(() => db.close());

  const search = (q: string) =>
    (
      db
        .prepare(
          `SELECT m.id FROM messages_fts f JOIN messages m ON m.seq = f.rowid WHERE messages_fts MATCH ? ORDER BY m.seq`,
        )
        .all(q) as { id: string }[]
    ).map((r) => r.id);

  it('ignore les accents et la casse', () => {
    insertMessage(db, 'm1', 'c1', 'Le modèle de données est validé.');
    insertMessage(db, 'm2', 'c1', 'Rien à voir.');
    expect(search('MODELE')).toEqual(['m1']);
    expect(search('donnees')).toEqual(['m1']);
  });

  it('suit les modifications et suppressions de messages', () => {
    insertMessage(db, 'm1', 'c1', 'Première version');
    db.prepare(`UPDATE messages SET content = 'Version révisée' WHERE id = 'm1'`).run();
    expect(search('premiere')).toEqual([]);
    expect(search('revisee')).toEqual(['m1']);
    db.prepare(`DELETE FROM messages WHERE id = 'm1'`).run();
    expect(search('revisee')).toEqual([]);
  });
});
