// Dossiers des projets sur le disque : emplacement commun, création d'un dossier par projet, dépôt Git.
// Nucléus crée des dossiers et lance `git init` à la demande ; il ne supprime, ne déplace ni ne renomme
// jamais un dossier (décision D6).
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { isAbsolute, join, normalize } from 'node:path';
import { projectFolderNameProblem, projectFolderSlug } from '../shared/projectFolder';
import type { ProjectFolderInfo, ProjectFolderPlan } from '../shared/types';
import { UserError } from './errors';

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Vérifie un chemin choisi pour l'emplacement ou relié à un projet : absolu, et dossier existant. */
export function checkDirectory(path: string): string {
  const clean = normalize(path);
  if (!isAbsolute(clean)) throw new UserError('Choisissez un dossier avec son chemin complet.');
  if (!isDirectory(clean)) throw new UserError(`Le dossier « ${clean} » est introuvable.`);
  return clean;
}

/** Premier nom libre dans l'emplacement : « nom », puis « nom-2 », « nom-3 »… */
export function freeFolderName(root: string, base: string): string {
  if (!existsSync(join(root, base))) return base;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base}-${n}`;
    if (!existsSync(join(root, candidate))) return candidate;
  }
  return `${base}-${Date.now()}`;
}

/**
 * Dossier prévu pour un nouveau projet : le nom saisi, sinon un nom tiré du nom du projet et encore libre.
 * Indique s'il existe déjà ou s'il ne convient pas.
 */
export function planProjectFolder(
  root: string,
  projectName: string,
  folderName: string | null,
): ProjectFolderPlan {
  const name = folderName ?? freeFolderName(root, projectFolderSlug(projectName));
  const problem = projectFolderNameProblem(name);
  const path = join(root, name);
  const exists = problem === null && existsSync(path);
  return {
    root,
    name,
    path,
    exists,
    problem: problem ?? (exists ? 'Ce dossier existe déjà : choisissez un autre nom.' : null),
  };
}

/** Crée le dossier d'un nouveau projet dans l'emplacement (créé au besoin) ; refuse un dossier existant. */
export function createProjectFolder(root: string, name: string): string {
  const problem = projectFolderNameProblem(name);
  if (problem) throw new UserError(problem);
  if (!isAbsolute(root)) throw new UserError('L’emplacement des projets doit être un chemin complet.');
  const path = join(root, name);
  try {
    mkdirSync(root, { recursive: true });
    mkdirSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST')
      throw new UserError(`Le dossier « ${path} » existe déjà : choisissez un autre nom.`);
    if (code === 'EACCES' || code === 'EPERM') {
      throw new UserError(`Nucléus n’a pas le droit de créer « ${path} » : choisissez un autre emplacement.`);
    }
    throw new UserError(`Impossible de créer le dossier « ${path} » : ${(error as Error).message}`);
  }
  return path;
}

/** Crée le dossier (et ses parents) s'il n'existe pas : emplacement des projets, dossier disparu. */
export function ensureDirectory(path: string): void {
  try {
    mkdirSync(path, { recursive: true });
  } catch (error) {
    throw new UserError(`Impossible de créer « ${path} » : ${(error as Error).message}`);
  }
}

const run = (args: string[], cwd?: string) =>
  new Promise<string>((resolve, reject) => {
    execFile('git', args, { cwd, timeout: 15_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).trim()));
      else resolve(stdout.trim());
    });
  });

let gitCheck: Promise<boolean> | null = null;

/** Git est-il installé sur le poste ? (vérifié une fois) */
export function gitAvailable(): Promise<boolean> {
  gitCheck ??= run(['--version']).then(
    () => true,
    () => false,
  );
  return gitCheck;
}

/** Initialise un dépôt Git dans le dossier (sans commit ni dépôt distant). */
export async function gitInit(path: string): Promise<void> {
  if (!isDirectory(path)) throw new UserError(`Le dossier « ${path} » est introuvable.`);
  if (!(await gitAvailable())) throw new UserError('Git n’est pas installé sur ce poste.');
  try {
    await run(['init'], path);
  } catch (error) {
    throw new UserError(`Git n’a pas pu initialiser le dépôt : ${(error as Error).message}`);
  }
}

/** État du dossier d'un projet : aucun, présent (dépôt Git ou non) ou introuvable. */
export async function projectFolderInfo(path: string | null): Promise<ProjectFolderInfo> {
  const git = await gitAvailable();
  if (!path) return { path: null, status: 'none', repository: false, gitAvailable: git };
  const ok = isDirectory(path);
  return {
    path,
    status: ok ? 'ok' : 'missing',
    repository: ok && existsSync(join(path, '.git')),
    gitAvailable: git,
  };
}
