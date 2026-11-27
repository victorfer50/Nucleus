import { app, BrowserWindow, dialog, Menu, safeStorage } from 'electron';
import { AI_EVENT_CHANNEL } from '../shared/api';
import { join } from 'node:path';
import type { AppInfo } from '../shared/types';
import { backupDatabase, dailyBackupIfDue } from './db/backup';
import { countTables, openDatabase, sqliteVersion, type Db } from './db/connection';
import { migrate, schemaVersion } from './db/migrate';
import { listAgents } from './db/repositories/agents';
import { failInterruptedReplies } from './db/repositories/messages';
import { listProjects } from './db/repositories/projects';
import { createAiService, type AiService } from './ai/service';
import { loadExample, loadStressData } from './db/seed';
import { registerIpcHandlers } from './ipc';
import { rendererOrigin } from './policy';
import { applyContentSecurity, registerAppProtocol, registerAppScheme } from './security';
import { createSettingsStore } from './settings';
import { applyWindowTheme, createMainWindow } from './window';

const devServerUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;

// Développement et tests uniquement : dossier de données isolé.
if (!app.isPackaged && process.env.NUCLEUS_USER_DATA) {
  app.setPath('userData', process.env.NUCLEUS_USER_DATA);
}

registerAppScheme();

let mainWindow: BrowserWindow | null = null;
let db: Db | null = null;
let aiService: AiService | null = null;

const BACKUP_CHECK_MS = 6 * 60 * 60 * 1000;

async function start(): Promise<void> {
  const dataDir = app.getPath('userData');
  const dbPath = join(dataDir, 'nucleus.db');
  const backupDir = join(dataDir, 'backups');

  const database = openDatabase(dbPath);
  db = database;
  await migrate(database, {
    backupBeforeMigration: () => backupDatabase(database, backupDir, 'pre-migration'),
  });

  // Développement et tests uniquement : jeu volumineux pour mesurer la fluidité de l'espace.
  if (!app.isPackaged && process.env.NUCLEUS_SEED === 'stress') loadStressData(database);

  const settings = createSettingsStore(database);

  // Réponses restées en cours lors de la dernière fermeture de l'application.
  failInterruptedReplies(database);
  const ai = createAiService({
    db: database,
    // Clé API chiffrée par le système (DPAPI sous Windows).
    encryptor: {
      isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptStringAsync(plain),
      decrypt: async (data) => {
        const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(data);
        return { value: result, reEncrypt: shouldReEncrypt };
      },
    },
    emit: (event) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(AI_EVENT_CHANNEL, event);
    },
    // Fournisseur simulé : développement et tests uniquement.
    fake: !app.isPackaged && process.env.NUCLEUS_AI_PROVIDER === 'fake',
    claudeCode: {
      dataDir: join(dataDir, 'claude-code'),
      // Développement et tests uniquement : une imitation de Claude Code (exécutable + script).
      command:
        !app.isPackaged && process.env.NUCLEUS_CLAUDE_CODE
          ? {
              command: process.env.NUCLEUS_CLAUDE_CODE,
              prefixArgs: process.env.NUCLEUS_CLAUDE_CODE_SCRIPT
                ? [process.env.NUCLEUS_CLAUDE_CODE_SCRIPT]
                : [],
            }
          : undefined,
    },
  });
  aiService = ai;
  const getSpace = () => ({ projects: listProjects(database), agents: listAgents(database) });
  const allowedOrigin = rendererOrigin(devServerUrl);

  applyContentSecurity(allowedOrigin, !!devServerUrl);
  registerAppProtocol(join(__dirname, '../renderer'));
  Menu.setApplicationMenu(null);

  const getAppInfo = (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      sqlite: sqliteVersion(database),
    },
    dataDir,
    database: { path: dbPath, schemaVersion: schemaVersion(database), tables: countTables(database) },
  });

  registerIpcHandlers({
    allowedOrigin,
    db: database,
    settings,
    getAppInfo,
    getSpace,
    loadExample: () => {
      loadExample(database);
      return getSpace();
    },
    backupBeforeDelete: () => backupDatabase(database, backupDir, 'pre-delete'),
    onThemeChange: (theme) => {
      if (mainWindow && !mainWindow.isDestroyed()) applyWindowTheme(mainWindow, theme);
    },
    ai,
  });

  mainWindow = createMainWindow({
    settings,
    devServerUrl,
    iconPath: app.isPackaged ? undefined : join(app.getAppPath(), 'resources', 'icon.png'),
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Sauvegarde quotidienne, vérifiée au démarrage puis toutes les 6 heures.
  const runBackup = () =>
    dailyBackupIfDue(database, backupDir).catch((error: unknown) =>
      console.error('Sauvegarde échouée', error),
    );
  void runBackup();
  setInterval(runBackup, BACKUP_CHECK_MS).unref();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox('Nucléus ne peut pas démarrer', message);
      app.exit(1);
    });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    aiService?.generation.cancelAll();
    db?.close();
    db = null;
  });
}
