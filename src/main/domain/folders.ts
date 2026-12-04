// Règles métier des dossiers de conversations : un arbre par projet, imbrication sans cycle, suppression sans perte.
// Un dossier, ses sous-dossiers et ses conversations sont toujours du même projet.
import type { Conversation, Folder, FolderRemovalImpact } from '../../shared/types';
import type { Db } from '../db/connection';
import { setConversationFolderRow } from '../db/repositories/conversations';
import {
  countFiledConversations,
  deleteFolderRow,
  findFolder,
  folderBranchIds,
  insertFolder,
  listFolderRows,
  updateFolderRow,
} from '../db/repositories/folders';
import { UserError } from '../errors';
import { getConversation } from './conversations';
import { getProject, NotFoundError } from './projects';

export class FolderError extends UserError {}

export function listFolders(db: Db): Folder[] {
  return listFolderRows(db);
}

export function getFolder(db: Db, id: string): Folder {
  const folder = findFolder(db, id);
  if (!folder) throw new NotFoundError('Ce dossier n’existe plus.');
  return folder;
}

const OTHER_PROJECT = 'Ce dossier appartient à un autre projet.';

/**
 * Crée un dossier dans un projet ; un sous-dossier prend le projet de son parent
 * (`projectId`, s'il est donné, doit être le même).
 */
export function createFolder(
  db: Db,
  name: string,
  parentId: string | null,
  projectId: string | null,
): Folder {
  const id = db.transaction(() => {
    let project = projectId;
    if (parentId) {
      const parent = getFolder(db, parentId);
      if (project && project !== parent.projectId) throw new FolderError(OTHER_PROJECT);
      project = parent.projectId;
    }
    if (!project) throw new FolderError('Sélectionnez un projet pour créer un dossier.');
    getProject(db, project);
    return insertFolder(db, name, parentId, project);
  })();
  return getFolder(db, id);
}

export function renameFolder(db: Db, id: string, name: string): Folder {
  if (!updateFolderRow(db, id, { name })) throw new NotFoundError('Ce dossier n’existe plus.');
  return getFolder(db, id);
}

/**
 * Range un dossier dans un autre du même projet (null : à la racine de son projet).
 * Un dossier ne peut pas entrer dans sa propre branche.
 */
export function moveFolder(db: Db, id: string, parentId: string | null): Folder {
  return db.transaction(() => {
    const folder = getFolder(db, id);
    if (parentId) {
      if (getFolder(db, parentId).projectId !== folder.projectId) {
        throw new FolderError('Un dossier reste dans son projet : choisissez un dossier du même projet.');
      }
      if (folderBranchIds(db, id).includes(parentId)) {
        throw new FolderError(
          'Un dossier ne peut pas être rangé dans lui-même ni dans un de ses sous-dossiers.',
        );
      }
    }
    updateFolderRow(db, id, { parentId });
    return getFolder(db, id);
  })();
}

export function setFolderCollapsed(db: Db, id: string, collapsed: boolean): Folder {
  if (!updateFolderRow(db, id, { collapsed })) throw new NotFoundError('Ce dossier n’existe plus.');
  return getFolder(db, id);
}

export function folderRemovalImpact(db: Db, id: string): FolderRemovalImpact {
  getFolder(db, id);
  const branch = folderBranchIds(db, id);
  return { folders: branch.length - 1, conversations: countFiledConversations(db, branch) };
}

/** Supprime le dossier et ses sous-dossiers ; leurs conversations redeviennent non classées. */
export function removeFolder(db: Db, id: string): FolderRemovalImpact {
  return db.transaction(() => {
    const impact = folderRemovalImpact(db, id);
    deleteFolderRow(db, id);
    return impact;
  })();
}

/** Range une conversation dans un dossier de son projet, ou la sort de son dossier (null). */
export function setConversationFolder(db: Db, conversationId: string, folderId: string | null): Conversation {
  return db.transaction(() => {
    const conversation = getConversation(db, conversationId);
    if (folderId && getFolder(db, folderId).projectId !== conversation.projectId) {
      throw new FolderError('Une conversation ne se range que dans un dossier de son projet.');
    }
    setConversationFolderRow(db, conversationId, folderId);
    return getConversation(db, conversationId);
  })();
}
