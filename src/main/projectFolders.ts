// Dossiers des projets sur le disque : emplacement commun, création d'un dossier par projet, dépôt Git.
// Nucléus crée des dossiers et lance `git init` à la demande ; il ne supprime, ne déplace ni ne renomme
// jamais un dossier (décision D6).
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { isAbsolute, join, normalize } from 'node:path';
import { originFromGitConfig, parseGitRemote } from '../shared/gitHosting';
import { projectFolderNameProblem, projectFolderSlug } from '../shared/projectFolder';
import type { FolderRepository, ProjectFolderInfo, ProjectFolderPlan } from '../shared/types';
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

/** Relie le dépôt du dossier à son dépôt distant `origin`. */
export async function gitAddOrigin(path: string, url: string): Promise<void> {
  try {
    await run(['remote', 'add', 'origin', url], path);
  } catch (error) {
    throw new UserError(`Git n’a pas pu relier le dépôt distant : ${(error as Error).message}`);
  }
}

/** Adresse du dépôt distant `origin` ; null s'il n'y en a pas (ou pas de dépôt). */
export async function gitOrigin(path: string): Promise<string | null> {
  const dotGit = join(path, '.git');
  try {
    // Cas courant : un dossier .git, dont la configuration se lit directement (sans lancer Git).
    if (statSync(dotGit).isDirectory())
      return originFromGitConfig(readFileSync(join(dotGit, 'config'), 'utf8'));
  } catch {
    return null;
  }
  // .git est un fichier (dépôt lié, sous-module) : Git sait où trouver la configuration.
  return run(['remote', 'get-url', 'origin'], path).then(
    (url) => url || null,
    () => null,
  );
}

/** Dossiers jamais parcourus : dépendances, compilations, environnements (et les dossiers cachés). */
const SKIPPED_FOLDERS = new Set([
  'node_modules',
  'bower_components',
  'vendor',
  'bin',
  'obj',
  'dist',
  'build',
  'out',
  'target',
  'venv',
  '__pycache__',
]);
/** Au plus : dépôts montrés, sous-dossiers parcourus (un dossier relié par erreur reste rapide à lire). */
const MAX_REPOSITORIES = 30;
const MAX_FOLDERS = 400;

const byName = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' }).compare;

const isRepository = (path: string) => existsSync(join(path, '.git'));

/** Sous-dossiers à parcourir, triés par nom (ni liens, ni dossiers cachés ou ignorés). */
async function subfolders(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIPPED_FOLDERS.has(e.name.toLowerCase()))
      .map((e) => e.name)
      .sort(byName);
  } catch {
    return [];
  }
}

/**
 * Dépôts Git d'un dossier : le dossier lui-même s'il en est un (sans regarder dedans : ses dépôts internes
 * lui appartiennent), sinon ceux de ses sous-dossiers, puis de leurs sous-dossiers (deux niveaux).
 * `gitlabHosts` : serveurs GitLab reliés, pour reconnaître leurs dépôts.
 */
export async function findRepositories(
  path: string,
  gitlabHosts: readonly string[] = [],
): Promise<FolderRepository[]> {
  const found: { dir: string; path: string }[] = [];
  if (isRepository(path)) {
    found.push({ dir: path, path: '' });
  } else {
    let visited = 0;
    for (const first of await subfolders(path)) {
      if (found.length >= MAX_REPOSITORIES || visited >= MAX_FOLDERS) break;
      visited++;
      const dir = join(path, first);
      if (isRepository(dir)) {
        found.push({ dir, path: first });
        continue;
      }
      for (const second of await subfolders(dir)) {
        if (found.length >= MAX_REPOSITORIES || visited >= MAX_FOLDERS) break;
        visited++;
        const inner = join(dir, second);
        if (isRepository(inner)) found.push({ dir: inner, path: `${first}/${second}` });
      }
    }
  }
  return Promise.all(
    found.map(async ({ dir, path: relative }) => {
      const origin = await gitOrigin(dir);
      return {
        path: relative,
        remote: origin
          ? (parseGitRemote(origin, gitlabHosts) ?? { kind: null, host: '', path: origin, webUrl: null })
          : null,
      };
    }),
  );
}

/**
 * État du dossier d'un projet : aucun, présent ou introuvable, avec ses dépôts Git et leurs dépôts distants.
 * `gitlabHosts` : serveurs GitLab reliés, pour reconnaître leurs dépôts.
 */
export async function projectFolderInfo(
  path: string | null,
  gitlabHosts: readonly string[] = [],
): Promise<ProjectFolderInfo> {
  const git = await gitAvailable();
  if (!path) return { path: null, status: 'none', repositories: [], gitAvailable: git };
  const ok = isDirectory(path);
  return {
    path,
    status: ok ? 'ok' : 'missing',
    repositories: ok ? await findRepositories(path, gitlabHosts) : [],
    gitAvailable: git,
  };
}
