import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/main/db/connection';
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
import { createProject } from '../../src/main/domain/projects';
import { createSettingsStore } from '../../src/main/settings';
import { folderNameSchema } from '../../src/main/validation';
import { createTestDb } from './helpers';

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
  it('crée des dossiers et sous-dossiers, listés par ordre alphabétique', () => {
    const travail = createFolder(db, 'travail', null);
    createFolder(db, 'Écrits', null);
    createFolder(db, 'Archives 2', null);
    const sub = createFolder(db, 'Clients', travail.id);
    expect(listFolders(db).map((f) => f.name)).toEqual(['Archives 2', 'Clients', 'Écrits', 'travail']);
    expect(sub).toMatchObject({ parentId: travail.id, collapsed: false });
    expect(() => createFolder(db, 'Orphelin', 'inexistant')).toThrow('Ce dossier n’existe plus.');
    expect(renameFolder(db, sub.id, 'Clients VIP').name).toBe('Clients VIP');
    expect(setFolderCollapsed(db, travail.id, true).collapsed).toBe(true);
    expect(folderNameSchema.safeParse('   ').success).toBe(false);
  });

  it('range un dossier dans un autre, sans jamais le mettre dans sa propre branche', () => {
    const a = createFolder(db, 'A', null);
    const b = createFolder(db, 'B', a.id);
    const c = createFolder(db, 'C', b.id);
    expect(() => moveFolder(db, a.id, c.id)).toThrow(/lui-même ni dans un de ses sous-dossiers/);
    expect(() => moveFolder(db, a.id, a.id)).toThrow(/lui-même/);
    expect(moveFolder(db, c.id, a.id).parentId).toBe(a.id);
    expect(moveFolder(db, b.id, null).parentId).toBeNull();
  });

  it('range les conversations : « Récentes » ne garde que les non classées, dans la portée choisie', () => {
    const { alpha, beta, conv } = setup();
    const folder = createFolder(db, 'Important', null);
    const one = conv(alpha.id, 'Alpha un');
    conv(alpha.id, 'Alpha deux');
    const three = conv(beta.id, 'Beta trois');
    setConversationFolder(db, one.id, folder.id);
    setConversationFolder(db, three.id, folder.id);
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
    const parent = createFolder(db, 'Parent', null);
    const child = createFolder(db, 'Enfant', parent.id);
    createFolder(db, 'Petit-enfant', child.id);
    const kept = createFolder(db, 'Autre', null);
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

  it('retient les volets repliés du panneau', () => {
    const settings = createSettingsStore(db);
    expect(settings.get('sidebar')).toEqual({ pinnedCollapsed: false, recentCollapsed: false });
    settings.set('sidebar', { pinnedCollapsed: true, recentCollapsed: false });
    expect(settings.get('sidebar')).toEqual({ pinnedCollapsed: true, recentCollapsed: false });
    expect(() => settings.set('sidebar', { pinnedCollapsed: 'oui' })).toThrow();
  });
});
