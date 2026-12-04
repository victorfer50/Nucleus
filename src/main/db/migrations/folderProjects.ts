// Migration 10 : rattache chaque dossier de conversations existant au projet de ses conversations.
// - Un dossier dont les conversations (sous-dossiers compris) sont toutes d'un projet lui est rattaché.
// - Un dossier qui mélange plusieurs projets est dédoublé : il reste au projet qui y a le plus de conversations,
//   et chaque autre projet reçoit un dossier du même nom, au même endroit de son arbre, avec ses conversations.
// - Un dossier vide (aucune conversation, même dans ses sous-dossiers) est supprimé : il n'a pas de projet.
// La base est sauvegardée avant toute migration (backupBeforeMigration).
import { uuidv7 } from '../../ids';
import type { Db } from '../connection';

interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
  collapsed: number;
  created_at: string;
}

export function folderProjects010(db: Db): void {
  const folders = db
    .prepare('SELECT id, name, parent_id, collapsed, created_at FROM folders')
    .all() as FolderRow[];
  if (folders.length === 0) return;
  const filed = db
    .prepare('SELECT id, project_id, folder_id FROM conversations WHERE folder_id IS NOT NULL')
    .all() as { id: string; project_id: string; folder_id: string }[];

  const children = new Map<string | null, FolderRow[]>();
  for (const f of folders) {
    const list = children.get(f.parent_id) ?? [];
    list.push(f);
    children.set(f.parent_id, list);
  }
  const direct = new Map<string, { id: string; project: string }[]>();
  for (const c of filed) {
    const list = direct.get(c.folder_id) ?? [];
    list.push({ id: c.id, project: c.project_id });
    direct.set(c.folder_id, list);
  }

  // Conversations par projet dans chaque dossier, sous-dossiers compris.
  const counts = new Map<string, Map<string, number>>();
  const countOf = (folder: FolderRow): Map<string, number> => {
    const known = counts.get(folder.id);
    if (known) return known;
    const total = new Map<string, number>();
    for (const c of direct.get(folder.id) ?? []) total.set(c.project, (total.get(c.project) ?? 0) + 1);
    for (const sub of children.get(folder.id) ?? []) {
      for (const [project, n] of countOf(sub)) total.set(project, (total.get(project) ?? 0) + n);
    }
    counts.set(folder.id, total);
    return total;
  };

  const assign = db.prepare('UPDATE folders SET project_id = ?, parent_id = ? WHERE id = ?');
  const copy = db.prepare(
    'INSERT INTO folders (id, name, parent_id, collapsed, created_at, project_id) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const refile = db.prepare('UPDATE conversations SET folder_id = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM folders WHERE id = ?');

  // `parents` : pour chaque projet, le dossier qui tient lieu du parent dans ce projet (null : racine).
  const visit = (folder: FolderRow, parents: ReadonlyMap<string, string | null> | null) => {
    const projects = [...countOf(folder)].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    if (projects.length === 0) {
      remove.run(folder.id); // ses sous-dossiers, vides eux aussi, suivent (ON DELETE CASCADE)
      return;
    }
    const mine = new Map<string, string>();
    projects.forEach(([project], i) => {
      const parent = parents ? (parents.get(project) ?? null) : null;
      if (i === 0) {
        assign.run(project, parent, folder.id);
        mine.set(project, folder.id);
      } else {
        const id = uuidv7();
        copy.run(id, folder.name, parent, folder.collapsed, folder.created_at, project);
        mine.set(project, id);
      }
    });
    for (const c of direct.get(folder.id) ?? []) {
      const target = mine.get(c.project)!;
      if (target !== folder.id) refile.run(target, c.id);
    }
    for (const sub of children.get(folder.id) ?? []) visit(sub, mine);
  };
  for (const root of children.get(null) ?? []) visit(root, null);
}
