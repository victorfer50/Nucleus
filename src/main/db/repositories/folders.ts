// Dossiers de conversations (migrations 004 et 010) : un arbre par projet.
import type { Folder } from '../../../shared/types';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

interface FolderRow {
  id: string;
  name: string;
  project_id: string;
  parent_id: string | null;
  collapsed: number;
  created_at: string;
}

const toFolder = (r: FolderRow): Folder => ({
  id: r.id,
  name: r.name,
  projectId: r.project_id,
  parentId: r.parent_id,
  collapsed: r.collapsed === 1,
  createdAt: r.created_at,
});

/** Tous les dossiers, par ordre alphabétique (sans tenir compte de la casse ni des accents). */
export function listFolderRows(db: Db): Folder[] {
  const rows = db.prepare('SELECT * FROM folders').all() as FolderRow[];
  const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
  return rows.map(toFolder).sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1));
}

export function findFolder(db: Db, id: string): Folder | undefined {
  const row = db.prepare('SELECT * FROM folders WHERE id = ?').get(id) as FolderRow | undefined;
  return row && toFolder(row);
}

export function insertFolder(db: Db, name: string, parentId: string | null, projectId: string): string {
  const id = uuidv7();
  db.prepare('INSERT INTO folders (id, name, project_id, parent_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    name,
    projectId,
    parentId,
    nowIso(),
  );
  return id;
}

export function updateFolderRow(
  db: Db,
  id: string,
  patch: { name?: string; parentId?: string | null; collapsed?: boolean },
): boolean {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    values.push(patch.name);
  }
  if (patch.parentId !== undefined) {
    sets.push('parent_id = ?');
    values.push(patch.parentId);
  }
  if (patch.collapsed !== undefined) {
    sets.push('collapsed = ?');
    values.push(patch.collapsed ? 1 : 0);
  }
  if (!sets.length) return true;
  return db.prepare(`UPDATE folders SET ${sets.join(', ')} WHERE id = ?`).run(...values, id).changes > 0;
}

/** Le dossier et tous ses sous-dossiers, à toute profondeur. */
export function folderBranchIds(db: Db, id: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE branch(id) AS (
         SELECT ? UNION ALL SELECT f.id FROM folders f JOIN branch ON f.parent_id = branch.id
       )
       SELECT id FROM branch`,
    )
    .all(id) as { id: string }[];
  return rows.map((r) => r.id);
}

/** Conversations rangées dans ces dossiers (toutes, archivées comprises). */
export function countFiledConversations(db: Db, folderIds: readonly string[]): number {
  return (
    db
      .prepare('SELECT COUNT(*) AS n FROM conversations WHERE folder_id IN (SELECT value FROM json_each(?))')
      .get(JSON.stringify(folderIds)) as { n: number }
  ).n;
}

/** Supprime le dossier ; ses sous-dossiers suivent et leurs conversations redeviennent non classées. */
export function deleteFolderRow(db: Db, id: string): boolean {
  return db.prepare('DELETE FROM folders WHERE id = ?').run(id).changes > 0;
}
