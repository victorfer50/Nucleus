import type {
  Agent,
  AgentConfigPatch,
  AgentPatch,
  AiEngine,
  AiEvent,
  AiStatus,
  AppInfo,
  Conversation,
  ConversationPage,
  ConversationQuery,
  ConversationScope,
  ConversationSearchResult,
  ConversationStats,
  Folder,
  FolderRemovalImpact,
  Message,
  MessagePage,
  ReplyStart,
  NewAgent,
  NewConversation,
  NewProject,
  Project,
  ProjectPatch,
  RemovalImpact,
  SettingKey,
  Settings,
  SpaceData,
  Theme,
} from './types';

/**
 * Contrat IPC : chaque canal avec ses arguments et son résultat.
 * Source unique pour le preload (appels) et le processus principal (handlers).
 */
export interface IpcContract {
  'app:get-info': { args: []; result: AppInfo };
  'app:copy-text': { args: [text: string]; result: void };
  'settings:get': { args: [key: SettingKey]; result: Settings[SettingKey] };
  'settings:set': { args: [key: SettingKey, value: Settings[SettingKey]]; result: void };
  'space:get': { args: []; result: SpaceData };
  'space:load-example': { args: []; result: SpaceData };
  'projects:create': { args: [input: NewProject]; result: Project };
  'projects:update': { args: [id: string, patch: ProjectPatch]; result: Project };
  'projects:archive': { args: [id: string]; result: Project };
  'projects:restore': { args: [id: string]; result: Project };
  'projects:removal-impact': { args: [id: string]; result: RemovalImpact };
  'projects:remove': { args: [id: string]; result: RemovalImpact };
  'agents:create': { args: [input: NewAgent]; result: Agent };
  'agents:update': { args: [id: string, patch: AgentPatch]; result: Agent };
  'agents:configure': { args: [id: string, patch: AgentConfigPatch]; result: Agent };
  'agents:move': { args: [id: string, parentId: string | null]; result: Agent };
  'agents:removal-impact': { args: [id: string]; result: RemovalImpact };
  'agents:remove': { args: [id: string]; result: RemovalImpact };
  'conversations:list': { args: [query: ConversationQuery]; result: ConversationPage };
  'conversations:search': {
    args: [text: string, scope: ConversationScope, status: Conversation['status']];
    result: ConversationSearchResult;
  };
  'conversations:stats': { args: [scope: ConversationScope]; result: ConversationStats };
  'conversations:get': { args: [id: string]; result: Conversation };
  'conversations:create': { args: [input: NewConversation]; result: Conversation };
  'conversations:rename': { args: [id: string, title: string]; result: Conversation };
  'conversations:set-pinned': { args: [id: string, pinned: boolean]; result: Conversation };
  'conversations:set-archived': { args: [id: string, archived: boolean]; result: Conversation };
  'conversations:remove': { args: [id: string]; result: { messages: number } };
  'conversations:set-folder': { args: [id: string, folderId: string | null]; result: Conversation };
  'folders:list': { args: []; result: Folder[] };
  'folders:create': { args: [name: string, parentId: string | null]; result: Folder };
  'folders:rename': { args: [id: string, name: string]; result: Folder };
  'folders:move': { args: [id: string, parentId: string | null]; result: Folder };
  'folders:set-collapsed': { args: [id: string, collapsed: boolean]; result: Folder };
  'folders:removal-impact': { args: [id: string]; result: FolderRemovalImpact };
  'folders:remove': { args: [id: string]; result: FolderRemovalImpact };
  'messages:list': { args: [conversationId: string, cursor: string | null]; result: MessagePage };
  'messages:show-version': { args: [messageId: string, offset: -1 | 1]; result: MessagePage };
  'messages:send': { args: [conversationId: string, text: string]; result: Message };
  'ai:status': { args: []; result: AiStatus };
  'ai:set-key': { args: [key: string]; result: AiStatus };
  'ai:remove-key': { args: []; result: AiStatus };
  'ai:set-engine': { args: [engine: AiEngine]; result: AiStatus };
  'ai:test': { args: []; result: { model: string } };
  'ai:reply': { args: [conversationId: string]; result: ReplyStart };
  'ai:regenerate': { args: [messageId: string]; result: ReplyStart };
  'ai:edit': { args: [messageId: string, text: string]; result: ReplyStart };
  'ai:cancel': { args: [conversationId: string]; result: void };
}

export type IpcChannel = keyof IpcContract;

/**
 * Réponse d'un canal IPC. Les erreurs attendues (clé manquante, agent en pause…) reviennent comme valeur :
 * le preload les retransforme en erreurs pour l'interface, sans qu'Electron les journalise comme des pannes.
 */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** Canal des événements de génération (processus principal → interface). */
export const AI_EVENT_CHANNEL = 'ai:event';

/** API exposée à l'interface sous `window.nucleus`. C'est son seul accès au système. */
export interface NucleusApi {
  /** Thème connu au lancement, pour peindre la première image sans flash. */
  readonly initialTheme: Theme;
  app: {
    getInfo(): Promise<AppInfo>;
    /** Copie un texte dans le presse-papiers du système. */
    copyText(text: string): Promise<void>;
  };
  settings: {
    get<K extends SettingKey>(key: K): Promise<Settings[K]>;
    set<K extends SettingKey>(key: K, value: Settings[K]): Promise<void>;
  };
  space: {
    /** Projets et agents (avec leur configuration) pour dessiner l'espace. */
    get(): Promise<SpaceData>;
    /** Charge le jeu d'exemple, seulement si aucun projet n'existe encore. */
    loadExample(): Promise<SpaceData>;
  };
  projects: {
    create(input: NewProject): Promise<Project>;
    update(id: string, patch: ProjectPatch): Promise<Project>;
    /** Réversible : le projet quitte l'espace, rien n'est perdu. */
    archive(id: string): Promise<Project>;
    restore(id: string): Promise<Project>;
    removalImpact(id: string): Promise<RemovalImpact>;
    /** Définitif : le projet, ses agents et ses conversations (une sauvegarde est faite avant). */
    remove(id: string): Promise<RemovalImpact>;
  };
  agents: {
    create(input: NewAgent): Promise<Agent>;
    update(id: string, patch: AgentPatch): Promise<Agent>;
    configure(id: string, patch: AgentConfigPatch): Promise<Agent>;
    /** Rattache l'agent à un autre parent du même projet (null = racine). Refuse les cycles. */
    move(id: string, parentId: string | null): Promise<Agent>;
    removalImpact(id: string): Promise<RemovalImpact>;
    /** Supprime l'agent et ses sous-agents ; leurs conversations sont conservées (décision D5). */
    remove(id: string): Promise<RemovalImpact>;
  };
  conversations: {
    /** Liste paginée par curseur, de la plus récente à la plus ancienne. */
    list(query: ConversationQuery): Promise<ConversationPage>;
    /** Recherche sans accents ni casse dans les titres et le contenu des messages. */
    search(
      text: string,
      scope: ConversationScope,
      status: Conversation['status'],
    ): Promise<ConversationSearchResult>;
    stats(scope: ConversationScope): Promise<ConversationStats>;
    get(id: string): Promise<Conversation>;
    /** Crée la conversation avec son premier message. */
    create(input: NewConversation): Promise<Conversation>;
    rename(id: string, title: string): Promise<Conversation>;
    setPinned(id: string, pinned: boolean): Promise<Conversation>;
    /** Archiver retire aussi l'épingle ; rien n'est perdu. */
    setArchived(id: string, archived: boolean): Promise<Conversation>;
    /** Définitif : la conversation et ses messages. */
    remove(id: string): Promise<{ messages: number }>;
    /** Range la conversation dans un dossier (null : la sort de son dossier). */
    setFolder(id: string, folderId: string | null): Promise<Conversation>;
  };
  folders: {
    /** Tous les dossiers (communs à tous les projets), par ordre alphabétique. */
    list(): Promise<Folder[]>;
    create(name: string, parentId: string | null): Promise<Folder>;
    rename(id: string, name: string): Promise<Folder>;
    /** Range un dossier dans un autre (null : à la racine). */
    move(id: string, parentId: string | null): Promise<Folder>;
    setCollapsed(id: string, collapsed: boolean): Promise<Folder>;
    removalImpact(id: string): Promise<FolderRemovalImpact>;
    /** Supprime le dossier et ses sous-dossiers ; leurs conversations redeviennent non classées. */
    remove(id: string): Promise<FolderRemovalImpact>;
  };
  messages: {
    /** Derniers messages d'une conversation ; `cursor` charge les précédents. */
    list(conversationId: string, cursor?: string | null): Promise<MessagePage>;
    /** Enregistre un message de l'utilisateur ; la réponse se demande ensuite avec `ai.reply`. */
    send(conversationId: string, text: string): Promise<Message>;
    /** Affiche la version précédente (-1) ou suivante (+1) d'un message ; renvoie le fil affiché. */
    showVersion(messageId: string, offset: -1 | 1): Promise<MessagePage>;
  };
  ai: {
    status(): Promise<AiStatus>;
    /** Chiffre et enregistre la clé API. Elle n'est jamais renvoyée à l'interface. */
    setKey(key: string): Promise<AiStatus>;
    removeKey(): Promise<AiStatus>;
    /** Choisit le moteur des réponses (clé API ou Claude Code) pour toute l'application. */
    setEngine(engine: AiEngine): Promise<AiStatus>;
    /** Vérifie l'accès avec le moteur choisi (sans générer de texte). */
    test(): Promise<{ model: string }>;
    /** Lance la réponse de l'agent au dernier message (ou remplace une réponse en échec). */
    reply(conversationId: string): Promise<ReplyStart>;
    /** Recommence une réponse : nouvelle version, l'ancienne reste consultable. */
    regenerate(messageId: string): Promise<ReplyStart>;
    /** Modifie un message (nouvelle version) et relance la réponse qui le suit. */
    edit(messageId: string, text: string): Promise<ReplyStart>;
    /** Arrête la réponse en cours ; le texte déjà reçu est conservé. */
    cancel(conversationId: string): Promise<void>;
    /** Abonnement aux événements de génération ; renvoie la fonction de désabonnement. */
    onEvent(listener: (event: AiEvent) => void): () => void;
  };
}
