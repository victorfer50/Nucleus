import { app, BrowserWindow, dialog, Menu, net, safeStorage, systemPreferences } from 'electron';
import { AI_EVENT_CHANNEL } from '../shared/api';
import { join } from 'node:path';
import {
  APP_EVENT_CHANNEL,
  type AppEvent,
  type AppearanceSettings,
  type AppInfo,
  type GeneralSettings,
  type Message,
  type ThemePreference,
} from '../shared/types';
import { generateTitle } from './ai/titles';
import { runPendingAction } from './data';
import { backupDatabase, dailyBackupIfDue } from './db/backup';
import { countTables, openDatabase, sqliteVersion, type Db } from './db/connection';
import { migrate, schemaVersion } from './db/migrate';
import { listAgents } from './db/repositories/agents';
import { failInterruptedReplies } from './db/repositories/messages';
import { listProjects } from './db/repositories/projects';
import { createAiService, type AiService } from './ai/service';
import type { Encryptor } from './ai/keys';
import { createFakeTicketFetch } from './integrations/fake';
import { createIntegrationService } from './integrations/service';
import { createFakeGitHostFetch } from './git/fake';
import { createGitHostingService } from './git/hosting';
import { loadExample, loadStressData } from './db/seed';
import { listAgentTypes } from './domain/agentTypes';
import { autoArchiveInactive, getConversation } from './domain/conversations';
import { registerIpcHandlers } from './ipc';
import { installFileLog } from './logger';
import { createMoneyService, fakeRatesFetch } from './money';
import { rendererOrigin } from './policy';
import { applyContentSecurity, registerAppProtocol, registerAppScheme } from './security';
import { createSettingsStore } from './settings';
import { createShell } from './shell';
import { openSplash, type Splash } from './splash/window';
import { createMainWindow, resolveTheme, revealMainWindow } from './window';

const devServerUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;

// Développement et tests uniquement : dossier de données isolé.
if (!app.isPackaged && process.env.NUCLEUS_USER_DATA) {
  app.setPath('userData', process.env.NUCLEUS_USER_DATA);
}

// Notifications Windows : nécessaire pour qu'elles s'affichent au nom de Nucléus.
if (process.platform === 'win32') {
  app.setAppUserModelId(app.isPackaged ? 'io.nucleus.desktop' : process.execPath);
}

registerAppScheme();

let mainWindow: BrowserWindow | null = null;
let db: Db | null = null;
let aiService: AiService | null = null;
/** Splashscreen affiché pendant l'ouverture ; null une fois la fenêtre principale affichée. */
let splash: Splash | null = null;

const BACKUP_CHECK_MS = 6 * 60 * 60 * 1000;

/** Texte brut et court d'une réponse, pour une notification. */
function preview(markdown: string): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_`>[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

async function start(): Promise<void> {
  const dataDir = app.getPath('userData');
  const dbPath = join(dataDir, 'nucleus.db');
  const backupDir = join(dataDir, 'backups');
  const logFile = installFileLog(dataDir);

  // Restauration, import ou effacement demandés dans les réglages : appliqués avant d'ouvrir la base.
  const applied = await runPendingAction(dataDir, dbPath, backupDir, 7);
  if (applied) console.warn(`Action appliquée au démarrage : ${applied}`);

  const database = openDatabase(dbPath);
  db = database;
  await migrate(database, {
    backupBeforeMigration: () => backupDatabase(database, backupDir, 'pre-migration'),
  });

  // Développement et tests uniquement : jeu volumineux pour mesurer la fluidité de l'espace.
  if (!app.isPackaged && process.env.NUCLEUS_SEED === 'stress') loadStressData(database);

  const settings = createSettingsStore(database);

  // Splashscreen : dès que le thème est connu. La fenêtre principale se prépare cachée derrière lui.
  splash = openSplash({
    theme: resolveTheme(settings.get('theme')),
    reduced:
      settings.get('appearance').reduceMotion ||
      systemPreferences.getAnimationSettings().prefersReducedMotion,
    near: settings.getWindowState(),
  });
  const maximized = settings.getWindowState()?.maximized ?? false;
  let revealTimer: NodeJS.Timeout | undefined;
  /** Remplace le splash par la fenêtre principale (interface prête, ou en dernier recours). */
  const reveal = () => {
    const current = splash;
    splash = null;
    clearTimeout(revealTimer);
    if (!current) return;
    current.reveal(() => {
      if (mainWindow) revealMainWindow(mainWindow, maximized);
      console.info(
        `Ouverture : splash visible à ${current.shownAt ?? '(jamais)'} ms, fenêtre principale à ${Math.round(process.uptime() * 1000)} ms après le lancement`,
      );
    });
  };
  const keep = () => settings.get('data').backupKeep;
  const shell = createShell({
    settings,
    trayIconPath: app.isPackaged
      ? join(process.resourcesPath, 'icon.png')
      : join(app.getAppPath(), 'resources', 'icon.png'),
  });
  const send = (channel: string, payload: unknown) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  };
  const sendApp = (event: AppEvent) => send(APP_EVENT_CHANNEL, event);

  // Fin d'une réponse : notification (Nucléus en arrière-plan) et titre rédigé par l'IA, selon les réglages.
  const onReplyDone = (conversationId: string, message: Message) => {
    if (message.status !== 'complete') return;
    const options = settings.get('conversations');
    if (options.notify) {
      try {
        const conversation = getConversation(database, conversationId);
        shell.notify(conversation.title, preview(message.content), () =>
          sendApp({ type: 'open-conversation', conversationId }),
        );
      } catch {
        // Conversation supprimée entre-temps.
      }
    }
    if (options.autoTitle === 'ai' && aiService) {
      const service = aiService;
      void service
        .provider()
        .then((provider) => generateTitle(database, provider, conversationId))
        .then((renamed) => {
          if (renamed) sendApp({ type: 'conversations-changed' });
        })
        .catch((error: unknown) => console.warn('Titre automatique impossible', error));
    }
  };

  // Réponses restées en cours lors de la dernière fermeture de l'application.
  failInterruptedReplies(database);
  // Clés et jetons chiffrés par le système (DPAPI sous Windows).
  const encryptor: Encryptor = {
    isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptStringAsync(plain),
    decrypt: async (data) => {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(data);
      return { value: result, reEncrypt: shouldReEncrypt };
    },
  };
  const ai = createAiService({
    db: database,
    encryptor,
    emit: (event) => {
      send(AI_EVENT_CHANNEL, event);
      if (event.type === 'done') onReplyDone(event.conversationId, event.message);
    },
    // Réglages › IA, lus à chaque réponse.
    options: () => {
      const options = settings.get('ai');
      return {
        commonInstructions: options.commonInstructions,
        projectModel: options.projectModel,
        autoRetry: options.autoRetry,
      };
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
  // Claude Code est vérifié pendant le splash (deux petites commandes) : l'interface trouvera l'état en cache.
  void ai.status().catch(() => undefined);
  const integrations = createIntegrationService({
    db: database,
    encryptor,
    // Réseau de Chromium : proxy et certificats de Windows. Services simulés : développement et tests uniquement.
    fetch:
      !app.isPackaged && process.env.NUCLEUS_INTEGRATIONS === 'fake'
        ? createFakeTicketFetch()
        : (url, init) => net.fetch(url, init),
    log: (message, error) => console.warn(message, error),
  });
  // Monnaie des montants : taux de la BCE, téléchargés seulement pour l'euro ou la livre. Taux simulés : tests.
  const money = createMoneyService({
    settings,
    fetch:
      !app.isPackaged && process.env.NUCLEUS_EXCHANGE_RATES === 'fake'
        ? fakeRatesFetch
        : (url, init) => net.fetch(url, init),
    onChange: (current) => sendApp({ type: 'money-changed', money: current }),
    log: (message, error) => console.warn(message, error),
  });
  void money.refresh();
  // Comptes GitHub et GitLab reliés par l'utilisateur. Services simulés : développement et tests uniquement.
  const gitHosting = createGitHostingService({
    settings,
    encryptor,
    fetch:
      !app.isPackaged && process.env.NUCLEUS_INTEGRATIONS === 'fake'
        ? createFakeGitHostFetch()
        : (url, init) => net.fetch(url, init),
    log: (message, error) => console.warn(message, error),
  });
  const getSpace = () => ({
    projects: listProjects(database),
    agents: listAgents(database),
    agentTypes: listAgentTypes(database),
  });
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

  // Dossiers des projets : Documents\Nucléus. En développement avec un dossier de données à part (tests,
  // captures), ils se créent à côté de ces données, jamais dans les Documents de l'utilisateur.
  const defaultProjectsRoot =
    !app.isPackaged && process.env.NUCLEUS_USER_DATA
      ? join(dataDir, 'Projets')
      : join(app.getPath('documents'), 'Nucléus');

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
    backupBeforeDelete: () => backupDatabase(database, backupDir, 'pre-delete', new Date(), keep()),
    applySetting: (key, value) => {
      if (key === 'theme') shell.applyTheme(value as ThemePreference);
      if (key === 'general') shell.applyGeneral(value as GeneralSettings);
      if (key === 'appearance') shell.applyAppearance(value as AppearanceSettings);
    },
    ai,
    integrations,
    gitHosting,
    money,
    sendApp,
    shell,
    dataDir,
    backupDir,
    logFile,
    defaultProjectsRoot,
    getWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    relaunch: () => {
      app.relaunch();
      app.quit();
    },
    onRendererReady: reveal,
  });

  mainWindow = createMainWindow({
    settings,
    devServerUrl,
    iconPath: app.isPackaged ? undefined : join(app.getAppPath(), 'resources', 'icon.png'),
    deferShow: splash !== null,
  });
  shell.attach(mainWindow);
  if (splash) {
    // L'interface prévient quand elle est prête (canal app:ready). Si elle ne le fait pas (page en échec,
    // processus arrêté), la fenêtre s'affiche quand même pour ne pas rester bloqué sur le splash.
    revealTimer = setTimeout(reveal, 15_000);
    mainWindow.webContents.once('did-fail-load', reveal);
    mainWindow.webContents.once('render-process-gone', reveal);
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Tâches périodiques, au démarrage puis toutes les 6 heures : sauvegarde quotidienne et archivage
  // automatique des conversations inactives (Réglages › Conversations).
  const periodic = () => {
    void dailyBackupIfDue(database, backupDir, new Date(), keep()).catch((error: unknown) =>
      console.error('Sauvegarde échouée', error),
    );
    try {
      if (autoArchiveInactive(database, settings.get('conversations').autoArchiveDays) > 0) {
        sendApp({ type: 'conversations-changed' });
      }
    } catch (error) {
      console.error('Archivage automatique échoué', error);
    }
  };
  periodic();
  setInterval(periodic, BACKUP_CHECK_MS).unref();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // Pendant le splash, Nucléus est déjà en train de s'ouvrir.
    if (!mainWindow || splash) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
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
    splash?.close();
    aiService?.generation.cancelAll();
    db?.close();
    db = null;
  });
}
