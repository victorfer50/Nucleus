// Règles métier des dossiers de conversations : création, imbrication sans cycle, suppression sans perte.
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
import { NotFoundError } from './projects';

export class FolderError extends UserError {}

export function listFolders(db: Db): Folder[] {
  return listFolderRows(db);
}

export function getFolder(db: Db, id: string): Folder {
  const folder = findFolder(db, id);
  if (!folder) throw new NotFoundError('Ce dossier n’existe plus.');
  return folder;
}

export function createFolder(db: Db, name: string, parentId: string | null): Folder {
  const id = db.transaction(() => {
    if (parentId) getFolder(db, parentId);
    return insertFolder(db, name, parentId);
  })();
  return getFolder(db, id);
}

export function renameFolder(db: Db, id: string, name: string): Folder {
  if (!updateFolderRow(db, id, { name })) throw new NotFoundError('Ce dossier n’existe plus.');
  return getFolder(db, id);
}

/** Range un dossier dans un autre (null : à la racine). Un dossier ne peut pas entrer dans sa propre branche. */
export function moveFolder(db: Db, id: string, parentId: string | null): Folder {
  return db.transaction(() => {
    getFolder(db, id);
    if (parentId) {
      getFolder(db, parentId);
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

/** Range une conversation dans un dossier, ou la sort de son dossier (null). */
export function setConversationFolder(db: Db, conversationId: string, folderId: string | null): Conversation {
  return db.transaction(() => {
    getConversation(db, conversationId);
    if (folderId) getFolder(db, folderId);
    setConversationFolderRow(db, conversationId, folderId);
    return getConversation(db, conversationId);
  })();
}
