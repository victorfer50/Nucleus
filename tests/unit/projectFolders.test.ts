// Dossiers des projets sur le disque (schéma 9) : nom proposé, vérifications Windows, création, Git, réglage.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../../src/main/db/connection';
import { MIGRATIONS, migrate } from '../../src/main/db/migrate';
import {
  NotFoundError,
  createProject,
  getProject,
  removeProject,
  setProjectFolder,
  updateProject,
} from '../../src/main/domain/projects';
import { UserError } from '../../src/main/errors';
import {
  checkDirectory,
  createProjectFolder,
  ensureDirectory,
  freeFolderName,
  gitAvailable,
  gitInit,
  planProjectFolder,
  projectFolderInfo,
} from '../../src/main/projectFolders';
import { createSettingsStore } from '../../src/main/settings';
import { newProjectSchema } from '../../src/main/validation';
import {
  PROJECT_FOLDER_NAME_MAX,
  projectFolderNameProblem,
  projectFolderSlug,
} from '../../src/shared/projectFolder';
import { createTestDb, insertProject } from './helpers';

const hasGit = await gitAvailable();

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nucleus-folders-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('nom proposé pour le dossier', () => {
  it('minuscules, sans accents, mots séparés par des tirets', () => {
    expect(projectFolderSlug('Projet Alpha')).toBe('projet-alpha');
    expect(projectFolderSlug('  Élan d’Été 2026 ! ')).toBe('elan-d-ete-2026');
    expect(projectFolderSlug('API — v2 (bêta)')).toBe('api-v2-beta');
    expect(projectFolderSlug('Œuvre & Cœur')).toBe('oeuvre-coeur');
  });

  it('repli sur « projet » et noms réservés par Windows évités', () => {
    expect(projectFolderSlug('')).toBe('projet');
    expect(projectFolderSlug('*** ???')).toBe('projet');
    expect(projectFolderSlug('CON')).toBe('con-projet');
    expect(projectFolderSlug('Com1')).toBe('com1-projet');
  });

  it('raccourci à 60 caractères sans tiret final', () => {
    const slug = projectFolderSlug('mot '.repeat(40));
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug).not.toMatch(/-$/);
    expect(projectFolderNameProblem(slug)).toBeNull();
  });
});

describe('vérification du nom saisi', () => {
  it('accepte un nom ordinaire, espaces et accents compris', () => {
    for (const name of ['mon-projet', 'Mon Projet', 'projet_2026', 'Été', 'v1.2']) {
      expect(projectFolderNameProblem(name)).toBeNull();
    }
  });

  it('refuse ce que Windows refuse', () => {
    const refused = [
      '',
      '   ',
      ' bord',
      'bord ',
      'a/b',
      'a\\b',
      'a:b',
      'a*b',
      'a?b',
      'a"b',
      'a<b',
      'a|b',
      `a${String.fromCharCode(1)}b`,
      '.',
      '..',
      'fin.',
      'nul',
      'AUX.txt',
      'lpt9',
      'x'.repeat(PROJECT_FOLDER_NAME_MAX + 1),
    ];
    for (const name of refused) expect(projectFolderNameProblem(name), name).not.toBeNull();
  });
});

describe('dossier prévu et création', () => {
  it('premier nom libre : nom, puis nom-2, nom-3', () => {
    expect(freeFolderName(dir, 'alpha')).toBe('alpha');
    mkdirSync(join(dir, 'alpha'));
    expect(freeFolderName(dir, 'alpha')).toBe('alpha-2');
    mkdirSync(join(dir, 'alpha-2'));
    expect(freeFolderName(dir, 'alpha')).toBe('alpha-3');
  });

  it('propose un nom libre, signale un dossier existant ou un nom invalide', () => {
    expect(planProjectFolder(dir, 'Projet Alpha', null)).toEqual({
      root: dir,
      name: 'projet-alpha',
      path: join(dir, 'projet-alpha'),
      exists: false,
      problem: null,
    });
    mkdirSync(join(dir, 'projet-alpha'));
    expect(planProjectFolder(dir, 'Projet Alpha', null)).toMatchObject({
      name: 'projet-alpha-2',
      problem: null,
    });
    expect(planProjectFolder(dir, 'Projet Alpha', 'projet-alpha')).toMatchObject({
      exists: true,
      problem: 'Ce dossier existe déjà : choisissez un autre nom.',
    });
    expect(planProjectFolder(dir, 'Projet Alpha', 'a:b')).toMatchObject({ exists: false });
    expect(planProjectFolder(dir, 'Projet Alpha', 'a:b').problem).toContain('ne peut pas contenir');
  });

  it('crée l’emplacement au besoin puis le dossier du projet', () => {
    const root = join(dir, 'Documents', 'Nucléus');
    const path = createProjectFolder(root, 'projet-alpha');
    expect(path).toBe(join(root, 'projet-alpha'));
    expect(existsSync(path)).toBe(true);
  });

  it('refuse un dossier existant, un nom invalide ou un emplacement relatif', () => {
    mkdirSync(join(dir, 'pris'));
    writeFileSync(join(dir, 'pris', 'travail.txt'), 'à garder');
    expect(() => createProjectFolder(dir, 'pris')).toThrow(UserError);
    expect(() => createProjectFolder(dir, 'pris')).toThrow(/existe déjà/);
    expect(existsSync(join(dir, 'pris', 'travail.txt'))).toBe(true);
    expect(() => createProjectFolder(dir, '..')).toThrow(UserError);
    expect(() => createProjectFolder(dir, 'a/b')).toThrow(UserError);
    expect(() => createProjectFolder('relatif', 'ok')).toThrow(/chemin complet/);
  });

  it('vérifie un dossier choisi : chemin complet et dossier existant', () => {
    expect(checkDirectory(join(dir, '.', 'x', '..'))).toBe(dir);
    expect(() => checkDirectory('relatif')).toThrow(UserError);
    expect(() => checkDirectory(join(dir, 'absent'))).toThrow(/introuvable/);
    writeFileSync(join(dir, 'fichier.txt'), '');
    expect(() => checkDirectory(join(dir, 'fichier.txt'))).toThrow(/introuvable/);
  });

  it('recrée un dossier disparu, parents compris, sans toucher à un dossier présent', () => {
    const path = join(dir, 'a', 'b');
    ensureDirectory(path);
    expect(existsSync(path)).toBe(true);
    writeFileSync(join(path, 'garde.txt'), 'x');
    ensureDirectory(path);
    expect(existsSync(join(path, 'garde.txt'))).toBe(true);
  });
});

describe('état du dossier et Git', () => {
  it('aucun, introuvable ou présent', async () => {
    expect(await projectFolderInfo(null)).toEqual({
      path: null,
      status: 'none',
      repositories: [],
      gitAvailable: hasGit,
    });
    expect(await projectFolderInfo(join(dir, 'disparu'))).toMatchObject({
      status: 'missing',
      repositories: [],
    });
    expect(await projectFolderInfo(dir)).toMatchObject({ path: dir, status: 'ok', repositories: [] });
  });

  it.runIf(hasGit)('initialise un dépôt Git (sans commit)', async () => {
    const path = createProjectFolder(dir, 'depot');
    await gitInit(path);
    expect(existsSync(join(path, '.git'))).toBe(true);
    expect(await projectFolderInfo(path)).toMatchObject({
      status: 'ok',
      repositories: [{ path: '', remote: null }],
      gitAvailable: true,
    });
  });

  it('refuse d’initialiser Git dans un dossier introuvable', async () => {
    await expect(gitInit(join(dir, 'absent'))).rejects.toThrow(/introuvable/);
  });
});

describe('projets et dossiers dans la base', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });
  afterEach(() => db.close());

  it('la migration 9 ajoute le chemin du dossier, vide pour les projets existants', async () => {
    const old = openDatabase(':memory:');
    await migrate(old, { migrations: MIGRATIONS.slice(0, 8) });
    insertProject(old, 'p1', 'Ancien');
    expect(await migrate(old)).toEqual([9, 10]);
    expect(getProject(old, 'p1').folderPath).toBeNull();
    old.close();
  });

  it('crée un projet relié à son dossier ; renommer le projet ne change pas le dossier', () => {
    const path = join(dir, 'alpha');
    const project = createProject(db, { name: 'Alpha', color: 'orange', icon: 'atom' }, path);
    expect(project.folderPath).toBe(path);
    updateProject(db, project.id, { name: 'Alpha renommé' });
    expect(getProject(db, project.id)).toMatchObject({ name: 'Alpha renommé', folderPath: path });
    expect(createProject(db, { name: 'Sans dossier', color: 'violet', icon: 'atom' }).folderPath).toBeNull();
  });

  it('relie un autre dossier, et supprimer le projet laisse le dossier sur le disque', () => {
    const path = createProjectFolder(dir, 'beta');
    const project = createProject(db, { name: 'Beta', color: 'orange', icon: 'atom' });
    expect(setProjectFolder(db, project.id, path).folderPath).toBe(path);
    expect(() => setProjectFolder(db, 'inconnu', path)).toThrow(NotFoundError);
    removeProject(db, project.id);
    expect(existsSync(path)).toBe(true);
  });

  it('le nom du dossier passe par la création ; le chemin ne vient jamais de l’interface', () => {
    const base = { name: 'Alpha', color: 'orange', icon: 'atom' };
    expect(newProjectSchema.safeParse(base).success).toBe(true);
    expect(newProjectSchema.safeParse({ ...base, folder: null }).success).toBe(true);
    expect(newProjectSchema.safeParse({ ...base, folder: { name: 'alpha' } }).success).toBe(true);
    expect(newProjectSchema.safeParse({ ...base, folder: { name: 'x'.repeat(201) } }).success).toBe(false);
    expect(newProjectSchema.safeParse({ ...base, folder: { name: 'a', path: 'C:\\' } }).success).toBe(false);
    expect(newProjectSchema.safeParse({ ...base, folderPath: 'C:\\' }).success).toBe(false);
  });

  it('retient l’emplacement choisi, et revient à l’emplacement par défaut', () => {
    const settings = createSettingsStore(db);
    expect(settings.getProjectsRoot()).toBeNull();
    settings.setProjectsRoot(dir);
    expect(settings.getProjectsRoot()).toBe(dir);
    expect(() => settings.setProjectsRoot('')).toThrow();
    settings.setProjectsRoot(null);
    expect(settings.getProjectsRoot()).toBeNull();
  });
});
