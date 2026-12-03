// Règles métier des projets : création en bout d'orbite, archivage réversible, suppression définitive.
import type { NewProject, Project, ProjectPatch, RemovalImpact } from '../../shared/types';
import type { Db } from '../db/connection';
import { UserError } from '../errors';
import {
  countProjectContents,
  deleteProjectRow,
  findProject,
  insertProject,
  nextProjectPosition,
  setProjectFolderPath,
  setProjectStatus,
  updateProjectRow,
} from '../db/repositories/projects';

export class NotFoundError extends UserError {}

export function getProject(db: Db, id: string): Project {
  const project = findProject(db, id);
  if (!project) throw new NotFoundError('Ce projet n’existe plus.');
  return project;
}

/** Crée le projet ; `folderPath` = dossier déjà créé sur le disque pour lui (sinon aucun). */
export function createProject(db: Db, input: NewProject, folderPath: string | null = null): Project {
  const { name, description, color, icon } = input;
  const id = db.transaction(() =>
    insertProject(db, { name, description, color, icon, folderPath, position: nextProjectPosition(db) }),
  )();
  return getProject(db, id);
}

/** Relie le projet à un dossier du disque ; le dossier précédent n'est pas touché. */
export function setProjectFolder(db: Db, id: string, folderPath: string | null): Project {
  if (!setProjectFolderPath(db, id, folderPath)) throw new NotFoundError('Ce projet n’existe plus.');
  return getProject(db, id);
}

export function updateProject(db: Db, id: string, patch: ProjectPatch): Project {
  if (!updateProjectRow(db, id, patch)) throw new NotFoundError('Ce projet n’existe plus.');
  return getProject(db, id);
}

export function archiveProject(db: Db, id: string): Project {
  if (!setProjectStatus(db, id, 'archived')) throw new NotFoundError('Ce projet n’existe plus.');
  return getProject(db, id);
}

export function restoreProject(db: Db, id: string): Project {
  if (!setProjectStatus(db, id, 'active')) throw new NotFoundError('Ce projet n’existe plus.');
  return getProject(db, id);
}

export function projectRemovalImpact(db: Db, id: string): RemovalImpact {
  getProject(db, id);
  return countProjectContents(db, id);
}

/**
 * Suppression définitive (décision D5) : le projet, ses agents, ses conversations et leurs messages.
 * L'appelant fait une sauvegarde de la base juste avant.
 */
export function removeProject(db: Db, id: string): RemovalImpact {
  return db.transaction(() => {
    const impact = projectRemovalImpact(db, id);
    deleteProjectRow(db, id);
    return impact;
  })();
}
