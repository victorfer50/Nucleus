// Preload (bac à sable) : seul pont entre l'interface et le processus principal.
// On expose une API métier fermée, jamais ipcRenderer lui-même.
import { contextBridge, ipcRenderer } from 'electron';
import {
  AI_EVENT_CHANNEL,
  type IpcChannel,
  type IpcContract,
  type IpcResult,
  type NucleusApi,
} from '../shared/api';
import { APP_EVENT_CHANNEL, isTheme, type AiEvent, type AppEvent } from '../shared/types';

async function invoke<C extends IpcChannel>(
  channel: C,
  ...args: IpcContract[C]['args']
): Promise<IpcContract[C]['result']> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as IpcResult<IpcContract[C]['result']>;
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const themeArg = process.argv.find((arg) => arg.startsWith('--nucleus-theme='))?.split('=')[1];

const api: NucleusApi = {
  initialTheme: isTheme(themeArg) ? themeArg : 'dark',
  app: {
    getInfo: () => invoke('app:get-info'),
    copyText: (text) => invoke('app:copy-text', text),
    getOpenAtLogin: () => invoke('app:get-open-at-login'),
    setOpenAtLogin: (enabled) => invoke('app:set-open-at-login', enabled),
    openDataFolder: () => invoke('app:open-data-folder'),
    openLog: () => invoke('app:open-log'),
    ready: () => invoke('app:ready'),
    onEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: AppEvent) => listener(payload);
      ipcRenderer.on(APP_EVENT_CHANNEL, handler);
      return () => {
        ipcRenderer.removeListener(APP_EVENT_CHANNEL, handler);
      };
    },
  },
  sound: {
    import: () => invoke('sound:import'),
    get: () => invoke('sound:get'),
    remove: () => invoke('sound:remove'),
  },
  data: {
    listBackups: () => invoke('data:list-backups'),
    backupNow: () => invoke('data:backup-now'),
    restore: (name) => invoke('data:restore', name),
    export: () => invoke('data:export'),
    import: () => invoke('data:import'),
    erase: (confirmation) => invoke('data:erase', confirmation),
  },
  settings: {
    get: (key) => invoke('settings:get', key) as never,
    set: (key, value) => invoke('settings:set', key, value),
  },
  space: {
    get: () => invoke('space:get'),
    loadExample: () => invoke('space:load-example'),
  },
  projects: {
    create: (input) => invoke('projects:create', input),
    update: (id, patch) => invoke('projects:update', id, patch),
    archive: (id) => invoke('projects:archive', id),
    restore: (id) => invoke('projects:restore', id),
    removalImpact: (id) => invoke('projects:removal-impact', id),
    remove: (id) => invoke('projects:remove', id),
    root: () => invoke('projects:root'),
    chooseRoot: () => invoke('projects:choose-root'),
    resetRoot: () => invoke('projects:reset-root'),
    openRoot: () => invoke('projects:open-root'),
    planFolder: (projectName, folderName) => invoke('projects:plan-folder', projectName, folderName),
    folderInfo: (id) => invoke('projects:folder-info', id),
    createFolder: (id, folderName) => invoke('projects:create-folder', id, folderName),
    chooseFolder: (id) => invoke('projects:choose-folder', id),
    openFolder: (id) => invoke('projects:open-folder', id),
    initRepository: (id, request) => invoke('projects:init-repository', id, request),
    openRemote: (id, repository) => invoke('projects:open-remote', id, repository),
  },
  agents: {
    create: (input) => invoke('agents:create', input),
    update: (id, patch) => invoke('agents:update', id, patch),
    configure: (id, patch) => invoke('agents:configure', id, patch),
    move: (id, parentId) => invoke('agents:move', id, parentId),
    removalImpact: (id) => invoke('agents:removal-impact', id),
    remove: (id) => invoke('agents:remove', id),
    design: (input) => invoke('agents:design', input),
    cancelDesign: (requestId) => invoke('agents:design-cancel', requestId),
    createTeam: (input) => invoke('agents:create-team', input),
  },
  agentTypes: {
    list: () => invoke('agentTypes:list'),
    create: (input) => invoke('agentTypes:create', input),
    update: (id, patch) => invoke('agentTypes:update', id, patch),
    reorder: (ids) => invoke('agentTypes:reorder', ids),
    remove: (id) => invoke('agentTypes:remove', id),
  },
  usage: {
    report: (filter) => invoke('usage:report', filter),
    exportCsv: (filter) => invoke('usage:export-csv', filter),
  },
  money: {
    get: () => invoke('money:get'),
  },
  gitHosts: {
    list: () => invoke('gitHosts:list'),
    save: (input) => invoke('gitHosts:save', input),
    test: (kind) => invoke('gitHosts:test', kind),
    remove: (kind) => invoke('gitHosts:remove', kind),
  },
  integrations: {
    list: () => invoke('integrations:list'),
    save: (id, input) => invoke('integrations:save', id, input),
    test: (id) => invoke('integrations:test', id),
    remove: (id) => invoke('integrations:remove', id),
    remoteProjects: (id) => invoke('integrations:remote-projects', id),
  },
  tickets: {
    sources: (projectId) => invoke('tickets:sources', projectId),
    link: (input) => invoke('tickets:link', input),
    unlink: (sourceId) => invoke('tickets:unlink', sourceId),
    sync: (projectId) => invoke('tickets:sync', projectId),
    list: (projectId) => invoke('tickets:list', projectId),
    get: (id) => invoke('tickets:get', id),
    open: (url) => invoke('tickets:open', url),
  },
  conversations: {
    list: (query) => invoke('conversations:list', query),
    search: (text, scope, status) => invoke('conversations:search', text, scope, status),
    stats: (scope) => invoke('conversations:stats', scope),
    get: (id) => invoke('conversations:get', id),
    create: (input) => invoke('conversations:create', input),
    rename: (id, title) => invoke('conversations:rename', id, title),
    setPinned: (id, pinned) => invoke('conversations:set-pinned', id, pinned),
    setArchived: (id, archived) => invoke('conversations:set-archived', id, archived),
    remove: (id) => invoke('conversations:remove', id),
    setFolder: (id, folderId) => invoke('conversations:set-folder', id, folderId),
    exportMarkdown: (id) => invoke('conversations:export-markdown', id),
  },
  folders: {
    list: () => invoke('folders:list'),
    create: (name, parentId, projectId) => invoke('folders:create', name, parentId, projectId),
    rename: (id, name) => invoke('folders:rename', id, name),
    move: (id, parentId) => invoke('folders:move', id, parentId),
    setCollapsed: (id, collapsed) => invoke('folders:set-collapsed', id, collapsed),
    removalImpact: (id) => invoke('folders:removal-impact', id),
    remove: (id) => invoke('folders:remove', id),
  },
  messages: {
    list: (conversationId, cursor) => invoke('messages:list', conversationId, cursor ?? null),
    send: (conversationId, text) => invoke('messages:send', conversationId, text),
    showVersion: (messageId, offset) => invoke('messages:show-version', messageId, offset),
  },
  ai: {
    status: () => invoke('ai:status'),
    setKey: (key) => invoke('ai:set-key', key),
    removeKey: () => invoke('ai:remove-key'),
    setEngine: (engine) => invoke('ai:set-engine', engine),
    test: () => invoke('ai:test'),
    chooseClaudeCode: () => invoke('ai:choose-claude-code'),
    resetClaudeCode: () => invoke('ai:reset-claude-code'),
    reply: (conversationId) => invoke('ai:reply', conversationId),
    regenerate: (messageId) => invoke('ai:regenerate', messageId),
    edit: (messageId, text) => invoke('ai:edit', messageId, text),
    cancel: (conversationId) => invoke('ai:cancel', conversationId),
    // Seul canal écouté par l'interface ; l'événement IPC brut n'est jamais transmis.
    onEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: AiEvent) => listener(payload);
      ipcRenderer.on(AI_EVENT_CHANNEL, handler);
      return () => {
        ipcRenderer.removeListener(AI_EVENT_CHANNEL, handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld('nucleus', api);
