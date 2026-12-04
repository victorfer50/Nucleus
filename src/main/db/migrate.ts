import type { Db } from './connection';
import init001 from './migrations/001_init.sql?raw';
import conversationSearch002 from './migrations/002_conversation_search.sql?raw';
import messageVersions003 from './migrations/003_message_versions.sql?raw';
import folders004 from './migrations/004_folders.sql?raw';
import agentTypes005 from './migrations/005_agent_types.sql?raw';
import usage006 from './migrations/006_usage.sql?raw';
import integrations007 from './migrations/007_integrations.sql?raw';
import agentDesign008 from './migrations/008_agent_design.sql?raw';
import projectFolders009 from './migrations/009_project_folders.sql?raw';
import folderProjects010 from './migrations/010_folder_projects.sql?raw';
import { folderProjects010 as assignFolderProjects } from './migrations/folderProjects';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** Reprise des données qui ne s'écrit pas en SQL, dans la même transaction, après `sql`. */
  up?: (db: Db) => void;
}

/** Migrations dans l'ordre. Une migration publiée ne se modifie plus : on en ajoute une nouvelle. */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: 'init', sql: init001 },
  { version: 2, name: 'conversation-search', sql: conversationSearch002 },
  { version: 3, name: 'message-versions', sql: messageVersions003 },
  { version: 4, name: 'folders', sql: folders004 },
  { version: 5, name: 'agent-types', sql: agentTypes005 },
  { version: 6, name: 'usage', sql: usage006 },
  { version: 7, name: 'integrations', sql: integrations007 },
  { version: 8, name: 'agent-design', sql: agentDesign008 },
  { version: 9, name: 'project-folders', sql: projectFolders009 },
  { version: 10, name: 'folder-projects', sql: folderProjects010, up: assignFolderProjects },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

export function schemaVersion(db: Db): number {
  return db.pragma('user_version', { simple: true }) as number;
}

export interface MigrateOptions {
  /** Appelée avant de modifier une base qui contient déjà des données (version > 0). */
  backupBeforeMigration?: (fromVersion: number) => Promise<unknown>;
  migrations?: readonly Migration[];
}

/**
 * Applique les migrations manquantes, chacune dans sa propre transaction.
 * Refuse d'ouvrir une base créée par une version plus récente de l'application.
 */
export async function migrate(db: Db, options: MigrateOptions = {}): Promise<number[]> {
  const migrations = options.migrations ?? MIGRATIONS;
  const latest = migrations[migrations.length - 1]?.version ?? 0;
  const current = schemaVersion(db);

  if (current > latest) {
    throw new Error(
      `La base de données (schéma ${current}) a été créée par une version plus récente de Nucléus (schéma ${latest}).`,
    );
  }

  const pending = migrations.filter((m) => m.version > current);
  if (pending.length === 0) return [];

  if (current > 0 && options.backupBeforeMigration) {
    await options.backupBeforeMigration(current);
  }

  for (const migration of pending) {
    db.transaction(() => {
      db.exec(migration.sql);
      migration.up?.(db);
      db.pragma(`user_version = ${migration.version}`);
    })();
  }
  return pending.map((m) => m.version);
}
