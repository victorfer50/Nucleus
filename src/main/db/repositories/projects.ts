import type { ColorKey, ProjectIcon } from '../../../shared/catalog';
import type { Project, ProjectPatch } from '../../../shared/types';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  color: ColorKey;
  icon: ProjectIcon;
  status: Project['status'];
  position: number;
  folder_path: string | null;
  created_at: string;
  updated_at: string;
}

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  description: r.description,
  color: r.color,
  icon: r.icon,
  status: r.status,
  position: r.position,
  folderPath: r.folder_path,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function listProjects(db: Db): Project[] {
  const rows = db.prepare('SELECT * FROM projects ORDER BY position, created_at').all() as ProjectRow[];
  return rows.map(toProject);
}

export function findProject(db: Db, id: string): Project | undefined {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
  return row && toProject(row);
}

export function countProjects(db: Db): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }).n;
}

/** Position suivant la dernière : un nouveau projet prend place au bout de l'orbite. */
export function nextProjectPosition(db: Db): number {
  return (db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS n FROM projects').get() as { n: number }).n;
}

export interface ProjectInsert {
  name: string;
  description?: string;
  color: ColorKey;
  icon: ProjectIcon;
  position?: number;
  folderPath?: string | null;
}

export function insertProject(db: Db, input: ProjectInsert): string {
  const id = uuidv7();
  const now = nowIso();
  db.prepare(
    `INSERT INTO projects (id, name, description, color, icon, position, folder_path, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name,
    input.description ?? '',
    input.color,
    input.icon,
    input.position ?? 0,
    input.folderPath ?? null,
    now,
    now,
  );
  return id;
}

/** Relie le projet à un dossier (ou le détache avec null). */
export function setProjectFolderPath(db: Db, id: string, folderPath: string | null): boolean {
  return (
    db
      .prepare('UPDATE projects SET folder_path = ?, updated_at = ? WHERE id = ?')
      .run(folderPath, nowIso(), id).changes > 0
  );
}

/** Colonnes modifiables : la clé du patch donne la colonne, jamais une saisie libre. */
const PROJECT_COLUMNS = { name: 'name', description: 'description', color: 'color', icon: 'icon' } as const;

export function updateProjectRow(db: Db, id: string, patch: ProjectPatch): boolean {
  const entries = Object.entries(patch).filter(
    (e): e is [keyof typeof PROJECT_COLUMNS, string] => e[0] in PROJECT_COLUMNS && e[1] !== undefined,
  );
  const sets = entries.map(([key]) => `${PROJECT_COLUMNS[key]} = ?`);
  const result = db
    .prepare(`UPDATE projects SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ?`)
    .run(...entries.map(([, value]) => value), nowIso(), id);
  return result.changes > 0;
}

export function setProjectStatus(db: Db, id: string, status: Project['status']): boolean {
  const now = nowIso();
  const result = db
    .prepare('UPDATE projects SET status = ?, archived_at = ?, updated_at = ? WHERE id = ?')
    .run(status, status === 'archived' ? now : null, now, id);
  return result.changes > 0;
}

/** Supprime le projet ; agents, configurations, conversations et messages suivent (ON DELETE CASCADE). */
export function deleteProjectRow(db: Db, id: string): boolean {
  return db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
}

export function countProjectContents(db: Db, id: string): { agents: number; conversations: number } {
  return db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM agents WHERE project_id = ?) AS agents,
              (SELECT COUNT(*) FROM conversations WHERE project_id = ?) AS conversations`,
    )
    .get(id, id) as { agents: number; conversations: number };
}
