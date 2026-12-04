import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../../src/main/db/connection';
import { MIGRATIONS, migrate } from '../../src/main/db/migrate';
import {
  createConversation,
  getConversation,
  listConversations,
  setConversationArchived,
} from '../../src/main/domain/conversations';
import {
  createFolder,
  folderRemovalImpact,
  listFolders,
  moveFolder,
  removeFolder,
  renameFolder,
  setConversationFolder,
  setFolderCollapsed,
} from '../../src/main/domain/folders';
import { createProject, removeProject } from '../../src/main/domain/projects';
import { createSettingsStore } from '../../src/main/settings';
import { folderNameSchema } from '../../src/main/validation';
import { createTestDb, insertConversation, insertProject, NOW } from './helpers';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(() => db.close());

function setup() {
  const alpha = createProject(db, { name: 'Alpha', description: '', color: 'violet', icon: 'atom' });
  const beta = createProject(db, { name: 'Beta', description: '', color: 'orange', icon: 'atom' });
  const conv = (projectId: string, text: string) =>
    createConversation(db, { projectId, agentId: null, text });
  return { alpha, beta, conv };
}

const titles = (items: { title: string }[]) => items.map((c) => c.title).sort();

describe('dossiers de conversations', () => {
  it('crée des dossiers et sous-dossiers dans un projet, listés par ordre alphabétique', () => {
    const { alpha } = setup();
    const travail = createFolder(db, 'travail', null, alpha.id);
    createFolder(db, 'Écrits', null, alpha.id);
    createFolder(db, 'Archives 2', null, alpha.id);
    const sub = createFolder(db, 'Clients', travail.id, null);
    expect(listFolders(db).map((f) => f.name)).toEqual(['Archives 2', 'Clients', 'Écrits', 'travail']);
    expect(sub).toMatchObject({ parentId: travail.id, projectId: alpha.id, collapsed: false });
    expect(() => createFolder(db, 'Orphelin', 'inexistant', null)).toThrow('Ce dossier n’existe plus.');
    expect(renameFolder(db, sub.id, 'Clients VIP').name).toBe('Clients VIP');
    expect(setFolderCollapsed(db, travail.id, true).collapsed).toBe(true);
    expect(folderNameSchema.safeParse('   ').success).toBe(false);
  });

  it('range un dossier dans un autre, sans jamais le mettre dans sa propre branche', () => {
    const { alpha } = setup();
    const a = createFolder(db, 'A', null, alpha.id);
    const b = createFolder(db, 'B', a.id, null);
    const c = createFolder(db, 'C', b.id, null);
    expect(() => moveFolder(db, a.id, c.id)).toThrow(/lui-même ni dans un de ses sous-dossiers/);
    expect(() => moveFolder(db, a.id, a.id)).toThrow(/lui-même/);
    expect(moveFolder(db, c.id, a.id).parentId).toBe(a.id);
    expect(moveFolder(db, b.id, null).parentId).toBeNull();
  });

  it('range les conversations : « Récentes » ne garde que les non classées, dans la portée choisie', () => {
    const { alpha, beta, conv } = setup();
    const folder = createFolder(db, 'Important', null, alpha.id);
    const betaFolder = createFolder(db, 'Important', null, beta.id);
    const one = conv(alpha.id, 'Alpha un');
    conv(alpha.id, 'Alpha deux');
    const three = conv(beta.id, 'Beta trois');
    setConversationFolder(db, one.id, folder.id);
    setConversationFolder(db, three.id, betaFolder.id);
    expect(getConversation(db, one.id).folderId).toBe(folder.id);

    const all = { kind: 'all' } as const;
    const project = { kind: 'project', id: alpha.id } as const;
    expect(titles(listConversations(db, { scope: all, status: 'active', filed: false }).items)).toEqual([
      'Alpha deux',
    ]);
    expect(titles(listConversations(db, { scope: all, status: 'active', filed: true }).items)).toEqual([
      'Alpha un',
      'Beta trois',
    ]);
    expect(titles(listConversations(db, { scope: project, status: 'active', filed: true }).items)).toEqual([
      'Alpha un',
    ]);

    setConversationFolder(db, one.id, null);
    expect(getConversation(db, one.id).folderId).toBeNull();
    expect(() => setConversationFolder(db, one.id, 'inexistant')).toThrow('Ce dossier n’existe plus.');
  });

  it('supprimer un dossier supprime ses sous-dossiers mais aucune conversation', () => {
    const { alpha, conv } = setup();
    const parent = createFolder(db, 'Parent', null, alpha.id);
    const child = createFolder(db, 'Enfant', parent.id, null);
    createFolder(db, 'Petit-enfant', child.id, null);
    const kept = createFolder(db, 'Autre', null, alpha.id);
    const a = conv(alpha.id, 'Dans le parent');
    const b = conv(alpha.id, 'Dans l’enfant, archivée');
    const c = conv(alpha.id, 'Ailleurs');
    setConversationFolder(db, a.id, parent.id);
    setConversationFolder(db, b.id, child.id);
    setConversationArchived(db, b.id, true);
    setConversationFolder(db, c.id, kept.id);

    expect(folderRemovalImpact(db, parent.id)).toEqual({ folders: 2, conversations: 2 });
    expect(removeFolder(db, parent.id)).toEqual({ folders: 2, conversations: 2 });
    expect(listFolders(db).map((f) => f.name)).toEqual(['Autre']);
    expect(getConversation(db, a.id).folderId).toBeNull();
    expect(getConversation(db, b.id)).toMatchObject({ folderId: null, status: 'archived' });
    expect(getConversation(db, c.id).folderId).toBe(kept.id);
  });

  it('un dossier, ses sous-dossiers et ses conversations restent dans leur projet', () => {
    const { alpha, beta, conv } = setup();
    const alphaFolder = createFolder(db, 'Clients', null, alpha.id);
    const betaFolder = createFolder(db, 'Clients', null, beta.id);
    expect(() => createFolder(db, 'Sans projet', null, null)).toThrow(
      'Sélectionnez un projet pour créer un dossier.',
    );
    expect(() => createFolder(db, 'Fantôme', null, 'inexistant')).toThrow('Ce projet n’existe plus.');
    expect(() => createFolder(db, 'Croisé', alphaFolder.id, beta.id)).toThrow(
      'Ce dossier appartient à un autre projet.',
    );
    expect(createFolder(db, 'Sous', alphaFolder.id, alpha.id).projectId).toBe(alpha.id);

    // Un dossier ne passe pas dans un autre projet ; une conversation non plus.
    expect(() => moveFolder(db, betaFolder.id, alphaFolder.id)).toThrow(/reste dans son projet/);
    const talk = conv(alpha.id, 'Alpha');
    expect(() => setConversationFolder(db, talk.id, betaFolder.id)).toThrow(
      'Une conversation ne se range que dans un dossier de son projet.',
    );
    expect(setConversationFolder(db, talk.id, alphaFolder.id).folderId).toBe(alphaFolder.id);

    // Supprimer un projet supprime ses dossiers, pas ceux des autres.
    removeProject(db, alpha.id);
    expect(listFolders(db).map((f) => [f.name, f.projectId])).toEqual([['Clients', beta.id]]);
  });

  it('retient les volets repliés du panneau', () => {
    const settings = createSettingsStore(db);
    expect(settings.get('sidebar')).toEqual({ pinnedCollapsed: false, recentCollapsed: false });
    settings.set('sidebar', { pinnedCollapsed: true, recentCollapsed: false });
    expect(settings.get('sidebar')).toEqual({ pinnedCollapsed: true, recentCollapsed: false });
    expect(() => settings.set('sidebar', { pinnedCollapsed: 'oui' })).toThrow();
  });
});

describe('migration des dossiers vers les projets (schéma 10)', () => {
  it('rattache chaque dossier au projet de ses conversations, dédouble les mixtes et supprime les vides', async () => {
    const old = openDatabase(':memory:');
    await migrate(old, { migrations: MIGRATIONS.slice(0, 9) });
    insertProject(old, 'p1', 'Projet un');
    insertProject(old, 'p2', 'Projet deux');
    const folder = (id: string, name: string, parent: string | null, collapsed = 0) =>
      old
        .prepare('INSERT INTO folders (id, name, parent_id, collapsed, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, name, parent, collapsed, NOW);
    const file = (id: string, project: string, folderId: string) => {
      insertConversation(old, id, project, null);
      old.prepare('UPDATE conversations SET folder_id = ? WHERE id = ?').run(folderId, id);
    };
    // « Mixte » : trois conversations du projet un (dont une dans un sous-dossier), deux du projet deux.
    folder('mixte', 'Mixte', null, 1);
    folder('sous2', 'Sous deux', 'mixte');
    folder('vide-sous', 'Vide', 'sous2');
    folder('sous1', 'Sous un', 'mixte');
    folder('vide', 'Vide racine', null);
    folder('vide-enfant', 'Vide enfant', 'vide');
    folder('seul', 'Seul', null);
    file('c1', 'p1', 'mixte');
    file('c2', 'p1', 'mixte');
    file('c3', 'p2', 'mixte');
    file('c4', 'p2', 'sous2');
    file('c5', 'p1', 'sous1');
    file('c6', 'p2', 'seul');

    expect(await migrate(old)).toEqual([10]);
    const rows = old
      .prepare('SELECT id, name, parent_id, project_id, collapsed FROM folders ORDER BY name, project_id')
      .all() as {
      id: string;
      name: string;
      parent_id: string | null;
      project_id: string;
      collapsed: number;
    }[];
    const copy = rows.find((r) => r.name === 'Mixte' && r.project_id === 'p2')!;
    expect(rows).toEqual([
      // Le projet un, majoritaire, garde le dossier d'origine ; le projet deux reçoit un dossier du même nom.
      { id: 'mixte', name: 'Mixte', parent_id: null, project_id: 'p1', collapsed: 1 },
      { id: copy.id, name: 'Mixte', parent_id: null, project_id: 'p2', collapsed: 1 },
      { id: 'seul', name: 'Seul', parent_id: null, project_id: 'p2', collapsed: 0 },
      { id: 'sous2', name: 'Sous deux', parent_id: copy.id, project_id: 'p2', collapsed: 0 },
      { id: 'sous1', name: 'Sous un', parent_id: 'mixte', project_id: 'p1', collapsed: 0 },
    ]);
    const folderOf = (id: string) =>
      (old.prepare('SELECT folder_id FROM conversations WHERE id = ?').get(id) as { folder_id: string })
        .folder_id;
    expect(['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map(folderOf)).toEqual([
      'mixte',
      'mixte',
      copy.id,
      'sous2',
      'sous1',
      'seul',
    ]);
    old.close();
  });
});
