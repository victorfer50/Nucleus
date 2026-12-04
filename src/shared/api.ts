import type {
  Agent,
  AgentConfigPatch,
  AgentDesignRequest,
  AgentPatch,
  AgentPlan,
  AgentTeamInput,
  AgentType,
  AgentTypePatch,
  AiEngine,
  AiEvent,
  AiStatus,
  AppEvent,
  BackupInfo,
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
  NewAgentType,
  NewConversation,
  NewProject,
  Project,
  ProjectFolderInfo,
  ProjectFolderPlan,
  ProjectPatch,
  ProjectsRootInfo,
  RemovalImpact,
  SettingKey,
  Settings,
  SpaceData,
  Theme,
  UsageFilter,
  UsageReport,
  Integration,
  IntegrationInput,
  NewTicketSource,
  RemoteProject,
  Ticket,
  TicketDetail,
  TicketSource,
  TicketSync,
} from './types';
import type { GitHost, GitHostAccount, GitHostInput, RepositoryRequest } from './gitHosting';
import type { Money } from './money';

/**
 * Contrat IPC : chaque canal avec ses arguments et son résultat.
 * Source unique pour le preload (appels) et le processus principal (handlers).
 */
export interface IpcContract {
  'app:get-info': { args: []; result: AppInfo };
  'app:copy-text': { args: [text: string]; result: void };
  'app:get-open-at-login': { args: []; result: boolean };
  'app:set-open-at-login': { args: [enabled: boolean]; result: void };
  'app:open-data-folder': { args: []; result: void };
  'app:open-log': { args: []; result: void };
  'app:ready': { args: []; result: void };
  'sound:import': { args: []; result: string | null };
  'sound:get': { args: []; result: { name: string; data: Uint8Array } | null };
  'sound:remove': { args: []; result: void };
  'data:list-backups': { args: []; result: BackupInfo[] };
  'data:backup-now': { args: []; result: BackupInfo[] };
  'data:restore': { args: [name: string]; result: void };
  'data:export': { args: []; result: string | null };
  'data:import': { args: []; result: boolean };
  'data:erase': { args: [confirmation: string]; result: void };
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
  'projects:root': { args: []; result: ProjectsRootInfo };
  'projects:choose-root': { args: []; result: ProjectsRootInfo | null };
  'projects:reset-root': { args: []; result: ProjectsRootInfo };
  'projects:open-root': { args: []; result: void };
  'projects:plan-folder': {
    args: [projectName: string, folderName: string | null];
    result: ProjectFolderPlan;
  };
  'projects:folder-info': { args: [id: string]; result: ProjectFolderInfo };
  'projects:create-folder': { args: [id: string, folderName: string | null]; result: Project };
  'projects:choose-folder': { args: [id: string]; result: Project | null };
  'projects:open-folder': { args: [id: string]; result: void };
  'projects:init-repository': { args: [id: string, request: RepositoryRequest]; result: ProjectFolderInfo };
  'projects:open-remote': { args: [id: string, repository: string]; result: void };
  'agents:create': { args: [input: NewAgent]; result: Agent };
  'agents:update': { args: [id: string, patch: AgentPatch]; result: Agent };
  'agents:configure': { args: [id: string, patch: AgentConfigPatch]; result: Agent };
  'agents:move': { args: [id: string, parentId: string | null]; result: Agent };
  'agents:removal-impact': { args: [id: string]; result: RemovalImpact };
  'agents:remove': { args: [id: string]; result: RemovalImpact };
  'agents:design': { args: [input: AgentDesignRequest]; result: AgentPlan };
  'agents:design-cancel': { args: [requestId: string]; result: void };
  'agents:create-team': { args: [input: AgentTeamInput]; result: Agent[] };
  'agentTypes:list': { args: []; result: AgentType[] };
  'agentTypes:create': { args: [input: NewAgentType]; result: AgentType };
  'agentTypes:update': { args: [id: string, patch: AgentTypePatch]; result: AgentType };
  'agentTypes:reorder': { args: [ids: string[]]; result: AgentType[] };
  'agentTypes:remove': { args: [id: string]; result: void };
  'usage:report': { args: [filter: UsageFilter]; result: UsageReport };
  'usage:export-csv': { args: [filter: UsageFilter]; result: string | null };
  'money:get': { args: []; result: Money };
  'integrations:list': { args: []; result: Integration[] };
  'gitHosts:list': { args: []; result: GitHostAccount[] };
  'gitHosts:save': { args: [input: GitHostInput]; result: GitHostAccount };
  'gitHosts:test': { args: [kind: GitHost]; result: GitHostAccount };
  'gitHosts:remove': { args: [kind: GitHost]; result: void };
  'integrations:save': { args: [id: string | null, input: IntegrationInput]; result: Integration };
  'integrations:test': { args: [id: string]; result: Integration };
  'integrations:remove': { args: [id: string]; result: void };
  'integrations:remote-projects': { args: [id: string]; result: RemoteProject[] };
  'tickets:sources': { args: [projectId: string]; result: TicketSource[] };
  'tickets:link': { args: [input: NewTicketSource]; result: TicketSync };
  'tickets:unlink': { args: [sourceId: string]; result: TicketSync };
  'tickets:sync': { args: [projectId: string]; result: TicketSync };
  'tickets:list': { args: [projectId: string]; result: Ticket[] };
  'tickets:get': { args: [id: string]; result: TicketDetail };
  'tickets:open': { args: [url: string]; result: void };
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
  'conversations:export-markdown': { args: [id: string]; result: string | null };
  'folders:list': { args: []; result: Folder[] };
  'folders:create': {
    args: [name: string, parentId: string | null, projectId: string | null];
    result: Folder;
  };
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
  'ai:choose-claude-code': { args: []; result: AiStatus | null };
  'ai:reset-claude-code': { args: []; result: AiStatus };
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
    /** Démarrage avec Windows (application installée uniquement). */
    getOpenAtLogin(): Promise<boolean>;
    setOpenAtLogin(enabled: boolean): Promise<void>;
    openDataFolder(): Promise<void>;
    /** Ouvre le journal de diagnostic. */
    openLog(): Promise<void>;
    /** Interface chargée et peinte : la fenêtre principale peut remplacer le splashscreen. */
    ready(): Promise<void>;
    /** Événements du processus principal (notification cliquée…) ; renvoie la fonction de désabonnement. */
    onEvent(listener: (event: AppEvent) => void): () => void;
  };
  sound: {
    /** Choisit un fichier audio sur le PC et l'importe ; renvoie son nom, ou null si annulé. */
    import(): Promise<string | null>;
    /** Son importé : nom et octets à lire. */
    get(): Promise<{ name: string; data: Uint8Array } | null>;
    remove(): Promise<void>;
  };
  data: {
    listBackups(): Promise<BackupInfo[]>;
    backupNow(): Promise<BackupInfo[]>;
    /** Programme la restauration d'une sauvegarde et redémarre Nucléus. */
    restore(name: string): Promise<void>;
    /** Exporte toute la base dans un fichier choisi ; renvoie son chemin, ou null si annulé. */
    export(): Promise<string | null>;
    /** Importe une base exportée (remplace tout, après une copie) et redémarre ; false si annulé. */
    import(): Promise<boolean>;
    /** Efface toutes les données (après une copie) et redémarre ; `confirmation` doit valoir « EFFACER ». */
    erase(confirmation: string): Promise<void>;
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
    /** Définitif : le projet, ses agents et ses conversations (une sauvegarde est faite avant). Son dossier reste. */
    remove(id: string): Promise<RemovalImpact>;
    /** Emplacement des dossiers des projets. */
    root(): Promise<ProjectsRootInfo>;
    /** Sélecteur de dossiers de Windows ; null si l'utilisateur annule. */
    chooseRoot(): Promise<ProjectsRootInfo | null>;
    resetRoot(): Promise<ProjectsRootInfo>;
    openRoot(): Promise<void>;
    /** Dossier prévu pour un nouveau projet (`folderName` null = nom proposé). */
    planFolder(projectName: string, folderName: string | null): Promise<ProjectFolderPlan>;
    folderInfo(id: string): Promise<ProjectFolderInfo>;
    /** Crée le dossier d'un projet qui n'en a pas (`folderName`), ou recrée son dossier disparu (null). */
    createFolder(id: string, folderName: string | null): Promise<Project>;
    /** Relie un dossier existant choisi dans le sélecteur de Windows ; null si l'utilisateur annule. */
    chooseFolder(id: string): Promise<Project | null>;
    openFolder(id: string): Promise<void>;
    /** « Initialiser Git » : dépôt local, ou créé aussi sur le compte GitHub / GitLab relié (origin). */
    initRepository(id: string, request: RepositoryRequest): Promise<ProjectFolderInfo>;
    /** Ouvre la page du dépôt distant (origin) dans le navigateur. */
    openRemote(id: string, repository: string): Promise<void>;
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
    /** Demande au moteur choisi une proposition d'agents (rien n'est créé) ; progression par app.onEvent. */
    design(input: AgentDesignRequest): Promise<AgentPlan>;
    /** Abandonne une proposition en cours. */
    cancelDesign(requestId: string): Promise<void>;
    /** Crée d'un coup les agents retenus d'une proposition (tout ou rien). */
    createTeam(input: AgentTeamInput): Promise<Agent[]>;
  };
  agentTypes: {
    /** Types d'agent dans l'ordre de la liste, avec le nombre d'agents de chacun. */
    list(): Promise<AgentType[]>;
    create(input: NewAgentType): Promise<AgentType>;
    /** Nom, couleur, icône, outils par défaut ou instructions communes. */
    update(id: string, patch: AgentTypePatch): Promise<AgentType>;
    /** Nouvel ordre : chaque type exactement une fois. */
    reorder(ids: string[]): Promise<AgentType[]>;
    /** Refusé tant qu'un agent l'utilise, ou s'il ne reste que ce type. */
    remove(id: string): Promise<void>;
  };
  usage: {
    /** Rapport de la page Consommation (journal des requêtes, en heure locale). */
    report(filter: UsageFilter): Promise<UsageReport>;
    /** Enregistre toutes les requêtes de la période filtrée en CSV ; chemin du fichier, ou null si annulé. */
    exportCsv(filter: UsageFilter): Promise<string | null>;
  };
  money: {
    /** Monnaie des montants et taux appliqué ; met à jour les taux de la BCE en arrière-plan si besoin. */
    get(): Promise<Money>;
  };
  gitHosts: {
    /** Comptes GitHub et GitLab reliés (un par service), sans leurs jetons. */
    list(): Promise<GitHostAccount[]>;
    /** Vérifie le compte avec le jeton, puis l'enregistre (remplace le compte déjà relié à ce service). */
    save(input: GitHostInput): Promise<GitHostAccount>;
    test(kind: GitHost): Promise<GitHostAccount>;
    remove(kind: GitHost): Promise<void>;
  };
  integrations: {
    /** Connexions aux services de tickets, sans leurs jetons (seulement les quatre derniers caractères). */
    list(): Promise<Integration[]>;
    /** Teste puis enregistre (id null : nouvelle connexion). Sans secret, le jeton enregistré est conservé. */
    save(id: string | null, input: IntegrationInput): Promise<Integration>;
    /** Teste une connexion enregistrée et note le résultat. */
    test(id: string): Promise<Integration>;
    /** Supprime la connexion, ses sources et leurs tickets. */
    remove(id: string): Promise<void>;
    /** Projets ou tableaux visibles avec cette connexion. */
    remoteProjects(id: string): Promise<RemoteProject[]>;
  };
  tickets: {
    sources(projectId: string): Promise<TicketSource[]>;
    /** Relie une source au projet puis l'actualise. */
    link(input: NewTicketSource): Promise<TicketSync>;
    unlink(sourceId: string): Promise<TicketSync>;
    /** Actualise toutes les sources du projet (une source en échec n'arrête pas les autres). */
    sync(projectId: string): Promise<TicketSync>;
    /** Copie locale des tickets du projet, sans les descriptions. */
    list(projectId: string): Promise<Ticket[]>;
    get(id: string): Promise<TicketDetail>;
    /** Ouvre un ticket dans le navigateur (https, ou http vers le serveur d’une connexion). */
    open(url: string): Promise<void>;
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
    /** Exporte le fil affiché en Markdown dans un fichier choisi ; renvoie son chemin, ou null si annulé. */
    exportMarkdown(id: string): Promise<string | null>;
  };
  folders: {
    /** Dossiers de tous les projets, par ordre alphabétique. */
    list(): Promise<Folder[]>;
    /** Crée un dossier dans un projet ; un sous-dossier prend le projet de son parent (`projectId` peut être null). */
    create(name: string, parentId: string | null, projectId: string | null): Promise<Folder>;
    rename(id: string, name: string): Promise<Folder>;
    /** Range un dossier dans un autre du même projet (null : à la racine). */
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
    /** Choisit à la main le programme claude.exe ; null si annulé. */
    chooseClaudeCode(): Promise<AiStatus | null>;
    /** Revient à la recherche automatique de Claude Code. */
    resetClaudeCode(): Promise<AiStatus>;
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
