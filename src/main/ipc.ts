import { clipboard, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import type { IpcChannel, IpcContract, IpcResult } from '../shared/api';
import { AI_ENGINES, type AppInfo, type SpaceData, type Theme } from '../shared/types';
import type { AiService } from './ai/service';
import type { Db } from './db/connection';
import { UserError } from './errors';
import {
  agentRemovalImpact,
  configureAgent,
  createAgent,
  moveAgent,
  removeAgent,
  updateAgent,
} from './domain/agents';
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
  projectRemovalImpact,
  removeProject,
  restoreProject,
  updateProject,
} from './domain/projects';
import { isTrustedSenderUrl } from './policy';
import { settingKeySchema, type SettingsStore } from './settings';
import {
  agentConfigPatchSchema,
  agentPatchSchema,
  conversationQuerySchema,
  conversationScopeSchema,
  conversationStatusSchema,
  conversationTitleSchema,
  idSchema,
  messageTextSchema,
  newAgentSchema,
  newConversationSchema,
  newProjectSchema,
  projectPatchSchema,
  folderNameSchema,
  searchTextSchema,
} from './validation';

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
  onThemeChange: (theme: Theme) => void;
  ai: AiService;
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
    const saved = deps.settings.set(key, value);
    if (key === 'theme') deps.onThemeChange(saved as Theme);
  });

  handle('space:get', z.tuple([]), () => deps.getSpace());

  handle('space:load-example', z.tuple([]), () => deps.loadExample());

  // Projets
  handle('projects:create', z.tuple([newProjectSchema]), (input) => createProject(db, input));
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
  handle('agents:create', z.tuple([newAgentSchema]), (input) => createAgent(db, input));
  handle('agents:update', z.tuple([idSchema, agentPatchSchema]), (id, patch) => updateAgent(db, id, patch));
  handle('agents:configure', z.tuple([idSchema, agentConfigPatchSchema]), (id, patch) =>
    configureAgent(db, id, patch),
  );
  handle('agents:move', z.tuple([idSchema, idSchema.nullable()]), (id, parentId) =>
    moveAgent(db, id, parentId),
  );
  handle('agents:removal-impact', z.tuple([idSchema]), (id) => agentRemovalImpact(db, id));
  handle('agents:remove', z.tuple([idSchema]), (id) => removeAgent(db, id));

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

  // Dossiers de conversations.
  handle('folders:list', z.tuple([]), () => listFolders(db));
  handle('folders:create', z.tuple([folderNameSchema, idSchema.nullable()]), (name, parentId) =>
    createFolder(db, name, parentId),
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
  handle('ai:reply', z.tuple([idSchema]), (id) => deps.ai.generation.start(id));
  handle('ai:regenerate', z.tuple([idSchema]), (id) => deps.ai.generation.regenerate(id));
  handle('ai:edit', z.tuple([idSchema, messageTextSchema]), (id, text) => deps.ai.generation.edit(id, text));
  handle('ai:cancel', z.tuple([idSchema]), (id) => deps.ai.generation.cancel(id));
}
