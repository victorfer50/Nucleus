import {
  app,
  clipboard,
  dialog,
  ipcMain,
  shell as electronShell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type SaveDialogOptions,
} from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { IpcChannel, IpcContract, IpcResult } from '../shared/api';
import {
  AI_ENGINES,
  type AppEvent,
  type AppInfo,
  type ProjectsRootInfo,
  type SettingKey,
  type Settings,
  type SpaceData,
} from '../shared/types';
import type { AiService } from './ai/service';
import type { IntegrationService } from './integrations/service';
import type { GitHostingService } from './git/hosting';
import { initRepository, remoteWebUrl } from './git/repository';
import { GIT_HOSTS } from '../shared/gitHosting';
import type { Db } from './db/connection';
import { UserError } from './errors';
import {
  agentRemovalImpact,
  configureAgent,
  createAgent,
  createAgentTeam,
  getAgent,
  moveAgent,
  removeAgent,
  updateAgent,
} from './domain/agents';
import { designAgents } from './ai/agentDesigner';
import { metered } from './ai/metered';
import { listAgents } from './db/repositories/agents';
import {
  conversationStats,
  createConversation,
  getConversation,
  listConversations,
  listMessages,
  removeConversation,
  renameConversation,
  searchConversations,
  sendMessage,
  setConversationArchived,
  setConversationPinned,
  showMessageVersion,
} from './domain/conversations';
import { findMessageRow } from './db/repositories/messages';
import { backupDatabase, listBackups } from './db/backup';
import { LATEST_SCHEMA_VERSION } from './db/migrate';
import { checkNucleusDatabase, listBackupInfos, schedulePendingAction } from './data';
import {
  createAgentType,
  listAgentTypes,
  removeAgentType,
  reorderAgentTypes,
  updateAgentType,
} from './domain/agentTypes';
import { conversationMarkdown, markdownFileName } from './domain/export';
import { appendLog } from './logger';
import type { Shell } from './shell';
import { SOUND_EXTENSIONS, importSound, readSound, removeSound } from './sound';
import {
  createFolder,
  folderRemovalImpact,
  listFolders,
  moveFolder,
  removeFolder,
  renameFolder,
  setConversationFolder,
  setFolderCollapsed,
} from './domain/folders';
import {
  archiveProject,
  createProject,
  getProject,
  projectRemovalImpact,
  removeProject,
  restoreProject,
  setProjectFolder,
  updateProject,
} from './domain/projects';
import {
  checkDirectory,
  createProjectFolder,
  ensureDirectory,
  gitAvailable,
  isDirectory,
  planProjectFolder,
  projectFolderInfo,
} from './projectFolders';
import { isTrustedSenderUrl } from './policy';
import { settingKeySchema, type SettingsStore } from './settings';
import {
  agentConfigPatchSchema,
  agentDesignRequestSchema,
  agentPatchSchema,
  agentTeamSchema,
  agentTypeOrderSchema,
  agentTypePatchSchema,
  conversationQuerySchema,
  conversationScopeSchema,
  conversationStatusSchema,
  conversationTitleSchema,
  idSchema,
  messageTextSchema,
  newAgentSchema,
  newAgentTypeSchema,
  newConversationSchema,
  newProjectSchema,
  projectFolderNameSchema,
  projectPatchSchema,
  folderNameSchema,
  searchTextSchema,
  usageFilterSchema,
  integrationInputSchema,
  newTicketSourceSchema,
  gitHostInputSchema,
  repositoryRequestSchema,
} from './validation';
import { buildUsageReport, usageCsv, usageCsvFileName } from './domain/usage';
import type { MoneyService } from './money';

type Result<C extends IpcChannel> = IpcContract[C]['result'] | Promise<IpcContract[C]['result']>;

export interface IpcDependencies {
  allowedOrigin: string;
  db: Db;
  settings: SettingsStore;
  getAppInfo: () => AppInfo;
  getSpace: () => SpaceData;
  loadExample: () => SpaceData;
  /** Copie de la base avant une suppression définitive. */
  backupBeforeDelete: () => Promise<unknown>;
  /** Applique un réglage (fenêtre, raccourci…) avant son enregistrement ; peut le refuser. */
  applySetting: (key: SettingKey, value: Settings[SettingKey]) => void;
  ai: AiService;
  integrations: IntegrationService;
  /** Comptes GitHub et GitLab reliés, création de dépôts distants. */
  gitHosting: GitHostingService;
  /** Monnaie des montants et taux de change de la BCE. */
  money: MoneyService;
  /** Événement envoyé à l'interface (progression d'une proposition d'agents…). */
  sendApp: (event: AppEvent) => void;
  shell: Shell;
  dataDir: string;
  backupDir: string;
  logFile: string;
  /** Emplacement des dossiers des projets tant que l'utilisateur n'en a pas choisi (Documents\Nucléus). */
  defaultProjectsRoot: string;
  /** Fenêtre parente des boîtes de dialogue (choix de fichiers). */
  getWindow: () => BrowserWindow | null;
  /** Redémarre Nucléus (restauration, import, effacement). */
  relaunch: () => void;
  /** L'interface a chargé ce qu'il faut pour s'ouvrir : fin du splashscreen. */
  onRendererReady: () => void;
}

/**
 * Enregistre tous les canaux IPC. Chaque appel :
 * 1. vérifie que l'émetteur est bien l'interface de Nucléus ;
 * 2. valide ses arguments avec un schéma zod ;
 * 3. appelle la fonction métier.
 */
export function registerIpcHandlers(deps: IpcDependencies): void {
  const { db } = deps;

  function handle<C extends IpcChannel, A extends unknown[]>(
    channel: C,
    argsSchema: z.ZodType<A>,
    fn: (...args: A) => Result<C>,
  ): void {
    ipcMain.handle(
      channel,
      async (
        event: IpcMainInvokeEvent,
        ...rawArgs: unknown[]
      ): Promise<IpcResult<IpcContract[C]['result']>> => {
        if (!isTrustedSenderUrl(event.senderFrame?.url, deps.allowedOrigin)) {
          throw new Error(`Appel IPC refusé : émetteur non autorisé (${channel}).`);
        }
        const parsed = argsSchema.safeParse(rawArgs);
        if (!parsed.success) {
          // Message lisible pour l'interface ; le détail technique reste dans le journal.
          console.warn(`Arguments invalides (${channel})`, z.prettifyError(parsed.error));
          return { ok: false, error: parsed.error.issues[0]?.message ?? 'Données invalides.' };
        }
        try {
          return { ok: true, value: await fn(...parsed.data) };
        } catch (error) {
          // Erreur attendue (clé manquante, agent en pause…) : renvoyée telle quelle, sans bruit dans le journal.
          if (error instanceof UserError) return { ok: false, error: error.message };
          console.error(`Erreur inattendue (${channel})`, error);
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      },
    );
  }

  handle('app:get-info', z.tuple([]), () => deps.getAppInfo());
  handle('app:copy-text', z.tuple([z.string().max(1_000_000)]), (text) => clipboard.writeText(text));

  handle('settings:get', z.tuple([settingKeySchema]), (key) => deps.settings.get(key));

  handle('settings:set', z.tuple([settingKeySchema, z.unknown()]), (key, value) => {
    const valid = deps.settings.parse(key, value);
    deps.applySetting(key, valid);
    deps.settings.set(key, valid);
    if (key === 'general') deps.money.settingsChanged();
  });

  // Boîtes de dialogue de fichiers, rattachées à la fenêtre principale.
  const openFile = async (options: OpenDialogOptions): Promise<string | null> => {
    const win = deps.getWindow();
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  };
  const saveFile = async (options: SaveDialogOptions): Promise<string | null> => {
    const win = deps.getWindow();
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    return result.canceled ? null : (result.filePath ?? null);
  };
  const openPath = async (target: string) => {
    const error = await electronShell.openPath(target);
    if (error) throw new UserError(`Impossible d’ouvrir « ${target} » : ${error}`);
  };

  // Réglages › Général et Données.
  handle('app:get-open-at-login', z.tuple([]), () => deps.shell.openAtLogin());
  handle('app:set-open-at-login', z.tuple([z.boolean()]), (enabled) => deps.shell.setOpenAtLogin(enabled));
  handle('app:open-data-folder', z.tuple([]), () => openPath(deps.dataDir));
  handle('app:open-log', z.tuple([]), () => {
    appendLog(deps.logFile, 'INFO', ['Journal ouvert depuis les réglages']);
    return openPath(deps.logFile);
  });
  handle('app:ready', z.tuple([]), () => deps.onRendererReady());

  handle('sound:import', z.tuple([]), async () => {
    const file = await openFile({
      title: 'Choisir le son de fin de réponse',
      properties: ['openFile'],
      filters: [{ name: 'Sons', extensions: SOUND_EXTENSIONS }],
    });
    return file ? importSound(db, deps.dataDir, file) : null;
  });
  handle('sound:get', z.tuple([]), () => readSound(db, deps.dataDir));
  handle('sound:remove', z.tuple([]), () => removeSound(db, deps.dataDir));

  const keep = () => deps.settings.get('data').backupKeep;
  handle('data:list-backups', z.tuple([]), () => listBackupInfos(deps.backupDir));
  handle('data:backup-now', z.tuple([]), async () => {
    await backupDatabase(db, deps.backupDir, 'manual', new Date(), keep());
    return listBackupInfos(deps.backupDir);
  });
  handle('data:restore', z.tuple([z.string().max(120)]), (name) => {
    if (!listBackups(deps.backupDir).some((b) => b.name === name)) {
      throw new UserError('Cette sauvegarde n’existe plus.');
    }
    const file = join(deps.backupDir, name);
    checkNucleusDatabase(file, LATEST_SCHEMA_VERSION);
    schedulePendingAction(deps.dataDir, { kind: 'restore', source: file });
    deps.relaunch();
  });
  handle('data:export', z.tuple([]), async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const file = await saveFile({
      title: 'Exporter toutes les données de Nucléus',
      defaultPath: join(app.getPath('documents'), `Nucleus-${stamp}.db`),
      filters: [{ name: 'Base de données Nucléus', extensions: ['db'] }],
    });
    if (!file) return null;
    await db.backup(file);
    return file;
  });
  handle('data:import', z.tuple([]), async () => {
    const file = await openFile({
      title: 'Importer des données Nucléus',
      properties: ['openFile'],
      filters: [{ name: 'Base de données Nucléus', extensions: ['db'] }],
    });
    if (!file) return false;
    checkNucleusDatabase(file, LATEST_SCHEMA_VERSION);
    schedulePendingAction(deps.dataDir, { kind: 'restore', source: file });
    deps.relaunch();
    return true;
  });
  handle('data:erase', z.tuple([z.string().max(40)]), (confirmation) => {
    if (confirmation !== 'EFFACER') throw new UserError('Tapez EFFACER pour confirmer.');
    schedulePendingAction(deps.dataDir, { kind: 'erase' });
    deps.relaunch();
  });

  handle('space:get', z.tuple([]), () => deps.getSpace());

  handle('space:load-example', z.tuple([]), () => deps.loadExample());

  // Projets
  // Dossiers des projets : l'emplacement et les dossiers reliés ne se choisissent que dans le sélecteur de
  // Windows ; seul un nom de dossier (vérifié) vient de l'interface. Rien n'est jamais supprimé ni déplacé.
  const projectsRoot = () => deps.settings.getProjectsRoot() ?? deps.defaultProjectsRoot;
  const rootInfo = async (): Promise<ProjectsRootInfo> => {
    const path = projectsRoot();
    return {
      path,
      isDefault: deps.settings.getProjectsRoot() === null,
      exists: isDirectory(path),
      gitAvailable: await gitAvailable(),
    };
  };
  const chooseDirectory = (title: string, defaultPath: string) =>
    openFile({ title, defaultPath, properties: ['openDirectory', 'createDirectory'] });
  const folderOf = (id: string) => {
    const path = getProject(db, id).folderPath;
    if (!path) throw new UserError('Ce projet n’a pas de dossier.');
    return path;
  };

  handle('projects:root', z.tuple([]), rootInfo);
  handle('projects:choose-root', z.tuple([]), async () => {
    const chosen = await chooseDirectory('Emplacement des dossiers des projets', projectsRoot());
    if (!chosen) return null;
    deps.settings.setProjectsRoot(checkDirectory(chosen));
    return rootInfo();
  });
  handle('projects:reset-root', z.tuple([]), () => {
    deps.settings.setProjectsRoot(null);
    return rootInfo();
  });
  handle('projects:open-root', z.tuple([]), () => {
    const path = projectsRoot();
    ensureDirectory(path);
    return openPath(path);
  });
  handle(
    'projects:plan-folder',
    z.tuple([z.string().max(200), projectFolderNameSchema.nullable()]),
    (projectName, folderName) => planProjectFolder(projectsRoot(), projectName, folderName),
  );
  handle('projects:create', z.tuple([newProjectSchema]), (input) => {
    // Le dossier d'abord : s'il ne peut pas être créé, le projet ne l'est pas non plus.
    const folderPath = input.folder ? createProjectFolder(projectsRoot(), input.folder.name) : null;
    return createProject(db, input, folderPath);
  });
  handle('projects:folder-info', z.tuple([idSchema]), (id) =>
    projectFolderInfo(getProject(db, id).folderPath, deps.gitHosting.gitlabHosts()),
  );
  handle('projects:create-folder', z.tuple([idSchema, projectFolderNameSchema.nullable()]), (id, name) => {
    if (name === null) {
      ensureDirectory(folderOf(id));
      return getProject(db, id);
    }
    if (getProject(db, id).folderPath) throw new UserError('Ce projet a déjà un dossier.');
    return setProjectFolder(db, id, createProjectFolder(projectsRoot(), name));
  });
  handle('projects:choose-folder', z.tuple([idSchema]), async (id) => {
    const project = getProject(db, id);
    const start = project.folderPath && isDirectory(project.folderPath) ? project.folderPath : projectsRoot();
    const chosen = await chooseDirectory(`Dossier du projet « ${project.name} »`, start);
    if (!chosen) return null;
    return setProjectFolder(db, id, checkDirectory(chosen));
  });
  handle('projects:open-folder', z.tuple([idSchema]), (id) => {
    const path = folderOf(id);
    if (!isDirectory(path)) throw new UserError(`Le dossier « ${path} » est introuvable.`);
    return openPath(path);
  });
  handle('projects:init-repository', z.tuple([idSchema, repositoryRequestSchema]), async (id, request) => {
    const path = folderOf(id);
    await initRepository({
      path,
      request,
      description: getProject(db, id).description,
      hosting: deps.gitHosting,
    });
    return projectFolderInfo(path, deps.gitHosting.gitlabHosts());
  });
  // `repository` : dépôt du dossier ('' pour le dossier lui-même, « front »…), revérifié avant l'ouverture.
  handle('projects:open-remote', z.tuple([idSchema, z.string().max(500)]), async (id, repository) => {
    const gitlab = deps.gitHosting.list().filter((a) => a.kind === 'gitlab');
    await electronShell.openExternal(
      await remoteWebUrl(
        folderOf(id),
        repository,
        gitlab.map((a) => a.baseUrl),
      ),
    );
  });
  handle('gitHosts:list', z.tuple([]), () => deps.gitHosting.list());
  handle('gitHosts:save', z.tuple([gitHostInputSchema]), (input) => deps.gitHosting.save(input));
  handle('gitHosts:test', z.tuple([z.enum(GIT_HOSTS)]), (kind) => deps.gitHosting.test(kind));
  handle('gitHosts:remove', z.tuple([z.enum(GIT_HOSTS)]), (kind) => deps.gitHosting.remove(kind));
  handle('projects:update', z.tuple([idSchema, projectPatchSchema]), (id, patch) =>
    updateProject(db, id, patch),
  );
  handle('projects:archive', z.tuple([idSchema]), (id) => archiveProject(db, id));
  handle('projects:restore', z.tuple([idSchema]), (id) => restoreProject(db, id));
  handle('projects:removal-impact', z.tuple([idSchema]), (id) => projectRemovalImpact(db, id));
  handle('projects:remove', z.tuple([idSchema]), async (id) => {
    projectRemovalImpact(db, id); // projet introuvable : rien à sauvegarder
    await deps.backupBeforeDelete();
    return removeProject(db, id);
  });

  // Agents et sous-agents
  handle('agents:create', z.tuple([newAgentSchema]), (input) => {
    const ai = deps.settings.get('ai');
    return createAgent(db, input, {
      model: ai.defaultModel,
      effort: ai.defaultEffort,
      maxTokens: ai.defaultMaxTokens,
    });
  });
  handle('agents:update', z.tuple([idSchema, agentPatchSchema]), (id, patch) => updateAgent(db, id, patch));
  handle('agents:configure', z.tuple([idSchema, agentConfigPatchSchema]), (id, patch) =>
    configureAgent(db, id, patch),
  );
  handle('agents:move', z.tuple([idSchema, idSchema.nullable()]), (id, parentId) =>
    moveAgent(db, id, parentId),
  );
  handle('agents:removal-impact', z.tuple([idSchema]), (id) => agentRemovalImpact(db, id));
  handle('agents:remove', z.tuple([idSchema]), (id) => removeAgent(db, id));

  // Agents proposés par l'IA : la proposition ne crée rien ; l'utilisateur la relit puis la crée.
  const designs = new Map<string, AbortController>();
  handle('agents:design', z.tuple([agentDesignRequestSchema]), async (input) => {
    const project = getProject(db, input.projectId);
    if (project.status === 'archived') {
      throw new UserError('Ce projet est archivé : restaurez-le pour y ajouter des agents.');
    }
    const parent = input.parentId ? getAgent(db, input.parentId) : null;
    if (parent && parent.projectId !== project.id)
      throw new UserError('Cet agent n’appartient pas au projet.');
    designs.get(input.requestId)?.abort();
    const controller = new AbortController();
    designs.set(input.requestId, controller);
    let sentAt = 0;
    try {
      const provider = metered(db, await deps.ai.provider(), {
        kind: 'agents',
        conversationId: null,
        messageId: null,
        projectId: project.id,
        agentId: parent?.id ?? null,
      });
      return await designAgents(
        provider,
        {
          project,
          parent,
          agents: listAgents(db).filter((a) => a.projectId === project.id),
          types: listAgentTypes(db),
        },
        {
          model: deps.settings.get('ai').defaultModel,
          request: input.request,
          refine: input.refine,
          signal: controller.signal,
          onProgress: (chars) => {
            // Au plus quelques messages par seconde : l'interface n'affiche qu'un compteur.
            if (Date.now() - sentAt < 200) return;
            sentAt = Date.now();
            deps.sendApp({ type: 'agent-design-progress', requestId: input.requestId, chars });
          },
        },
      );
    } catch (error) {
      if (controller.signal.aborted) throw new UserError('Proposition annulée.');
      throw error;
    } finally {
      if (designs.get(input.requestId) === controller) designs.delete(input.requestId);
    }
  });
  handle('agents:design-cancel', z.tuple([idSchema]), (requestId) => {
    designs.get(requestId)?.abort();
  });
  handle('agents:create-team', z.tuple([agentTeamSchema]), (input) => {
    const ai = deps.settings.get('ai');
    return createAgentTeam(db, input, {
      model: ai.defaultModel,
      effort: ai.defaultEffort,
      maxTokens: ai.defaultMaxTokens,
    });
  });

  // Types d'agent
  handle('agentTypes:list', z.tuple([]), () => listAgentTypes(db));
  handle('agentTypes:create', z.tuple([newAgentTypeSchema]), (input) => createAgentType(db, input));
  handle('agentTypes:update', z.tuple([idSchema, agentTypePatchSchema]), (id, patch) =>
    updateAgentType(db, id, patch),
  );
  handle('agentTypes:reorder', z.tuple([agentTypeOrderSchema]), (ids) => reorderAgentTypes(db, ids));
  handle('agentTypes:remove', z.tuple([idSchema]), (id) => removeAgentType(db, id));

  // Consommation : rapport de la page et export de toutes les requêtes de la période filtrée.
  handle('usage:report', z.tuple([usageFilterSchema]), (filter) => buildUsageReport(db, filter));

  // Intégrations de tickets : les jetons restent dans ce processus, chiffrés.
  const integrations = deps.integrations;
  handle('integrations:list', z.tuple([]), () => integrations.list());
  handle('integrations:save', z.tuple([idSchema.nullable(), integrationInputSchema]), (id, input) =>
    integrations.save(id, input),
  );
  handle('integrations:test', z.tuple([idSchema]), (id) => integrations.test(id));
  handle('integrations:remove', z.tuple([idSchema]), (id) => integrations.remove(id));
  handle('integrations:remote-projects', z.tuple([idSchema]), (id) => integrations.remoteProjects(id));
  handle('tickets:sources', z.tuple([idSchema]), (projectId) => integrations.sources(projectId));
  handle('tickets:link', z.tuple([newTicketSourceSchema]), (input) => integrations.link(input));
  handle('tickets:unlink', z.tuple([idSchema]), (sourceId) => integrations.unlink(sourceId));
  handle('tickets:sync', z.tuple([idSchema]), (projectId) => integrations.sync(projectId));
  handle('tickets:list', z.tuple([idSchema]), (projectId) => integrations.tickets(projectId));
  handle('tickets:get', z.tuple([idSchema]), (id) => integrations.ticket(id));
  handle('tickets:open', z.tuple([z.string().max(2000)]), async (url) => {
    await electronShell.openExternal(integrations.openableUrl(url));
  });
  handle('usage:export-csv', z.tuple([usageFilterSchema]), async (filter) => {
    const file = await saveFile({
      title: 'Exporter la consommation en CSV',
      defaultPath: join(app.getPath('documents'), usageCsvFileName()),
      filters: [{ name: 'CSV (tableur)', extensions: ['csv'] }],
    });
    if (!file) return null;
    writeFileSync(file, usageCsv(db, filter, Date.now(), deps.money.current()), 'utf8');
    return file;
  });

  handle('money:get', z.tuple([]), () => {
    void deps.money.refresh();
    return deps.money.current();
  });

  // Conversations et messages
  handle('conversations:list', z.tuple([conversationQuerySchema]), (query) => listConversations(db, query));
  handle(
    'conversations:search',
    z.tuple([searchTextSchema, conversationScopeSchema, conversationStatusSchema]),
    (text, scope, status) => searchConversations(db, text, scope, status),
  );
  handle('conversations:stats', z.tuple([conversationScopeSchema]), (scope) => conversationStats(db, scope));
  handle('conversations:get', z.tuple([idSchema]), (id) => getConversation(db, id));
  handle('conversations:create', z.tuple([newConversationSchema]), (input) => createConversation(db, input));
  handle('conversations:rename', z.tuple([idSchema, conversationTitleSchema]), (id, title) =>
    renameConversation(db, id, title),
  );
  handle('conversations:set-pinned', z.tuple([idSchema, z.boolean()]), (id, pinned) =>
    setConversationPinned(db, id, pinned),
  );
  handle('conversations:set-archived', z.tuple([idSchema, z.boolean()]), (id, archived) =>
    setConversationArchived(db, id, archived),
  );
  handle('conversations:remove', z.tuple([idSchema]), (id) => {
    deps.ai.generation.cancel(id);
    return removeConversation(db, id);
  });
  handle('conversations:set-folder', z.tuple([idSchema, idSchema.nullable()]), (id, folderId) =>
    setConversationFolder(db, id, folderId),
  );
  handle('conversations:export-markdown', z.tuple([idSchema]), async (id) => {
    const conversation = getConversation(db, id);
    const file = await saveFile({
      title: 'Exporter la conversation en Markdown',
      defaultPath: join(app.getPath('documents'), markdownFileName(conversation.title)),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (!file) return null;
    writeFileSync(file, conversationMarkdown(db, id), 'utf8');
    return file;
  });

  // Dossiers de conversations.
  handle('folders:list', z.tuple([]), () => listFolders(db));
  handle(
    'folders:create',
    z.tuple([folderNameSchema, idSchema.nullable(), idSchema.nullable()]),
    (name, parentId, projectId) => createFolder(db, name, parentId, projectId),
  );
  handle('folders:rename', z.tuple([idSchema, folderNameSchema]), (id, name) => renameFolder(db, id, name));
  handle('folders:move', z.tuple([idSchema, idSchema.nullable()]), (id, parentId) =>
    moveFolder(db, id, parentId),
  );
  handle('folders:set-collapsed', z.tuple([idSchema, z.boolean()]), (id, collapsed) =>
    setFolderCollapsed(db, id, collapsed),
  );
  handle('folders:removal-impact', z.tuple([idSchema]), (id) => folderRemovalImpact(db, id));
  handle('folders:remove', z.tuple([idSchema]), (id) => removeFolder(db, id));
  handle('messages:list', z.tuple([idSchema, idSchema.nullable()]), (id, cursor) =>
    listMessages(db, id, cursor),
  );
  handle(
    'messages:show-version',
    z.tuple([idSchema, z.union([z.literal(-1), z.literal(1)])]),
    (id, offset) => {
      const message = findMessageRow(db, id);
      if (message && deps.ai.generation.isActive(message.conversation_id)) {
        throw new Error('Une réponse est en cours : attendez-la ou arrêtez-la avant de changer de version.');
      }
      return showMessageVersion(db, id, offset);
    },
  );
  handle('messages:send', z.tuple([idSchema, messageTextSchema]), (id, text) => {
    if (deps.ai.generation.isActive(id)) {
      throw new Error('Une réponse est en cours : attendez-la ou arrêtez-la avant d’écrire.');
    }
    return sendMessage(db, id, text);
  });

  // Intelligence artificielle : la clé ne fait que passer de l'interface au processus principal.
  handle('ai:status', z.tuple([]), () => deps.ai.status());
  handle('ai:set-key', z.tuple([z.string().max(500)]), (key) => deps.ai.setKey(key));
  handle('ai:remove-key', z.tuple([]), () => deps.ai.removeKey());
  handle('ai:set-engine', z.tuple([z.enum(AI_ENGINES)]), (engine) => deps.ai.setEngine(engine));
  handle('ai:test', z.tuple([]), () => deps.ai.test());
  handle('ai:choose-claude-code', z.tuple([]), async () => {
    const file = await openFile({
      title: 'Choisir le programme Claude Code',
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Claude Code', extensions: ['exe'] }] : [],
    });
    return file ? deps.ai.setClaudeCodePath(file) : null;
  });
  handle('ai:reset-claude-code', z.tuple([]), () => deps.ai.setClaudeCodePath(null));
  handle('ai:reply', z.tuple([idSchema]), (id) => deps.ai.generation.start(id));
  handle('ai:regenerate', z.tuple([idSchema]), (id) => deps.ai.generation.regenerate(id));
  handle('ai:edit', z.tuple([idSchema, messageTextSchema]), (id, text) => deps.ai.generation.edit(id, text));
  handle('ai:cancel', z.tuple([idSchema]), (id) => deps.ai.generation.cancel(id));
}
