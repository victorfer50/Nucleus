// Types partagés entre le processus principal, le preload et l'interface.
// Ce dossier ne doit dépendre ni de Node ni du DOM.
import type { AgentTypeIcon, ColorKey, Effort, PermissionMode, ProjectIcon, ToolKey } from './catalog';
import type { GitRemote } from './gitHosting';
import type { Currency, Money } from './money';

export const THEMES = ['dark', 'light'] as const;
export type Theme = (typeof THEMES)[number];

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/** Thème choisi dans les réglages : clair, sombre, ou celui de Windows. */
export const THEME_PREFERENCES = ['dark', 'light', 'system'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

/** Disposition des panneaux latéraux (largeurs en pixels). */
export interface LayoutSettings {
  leftOpen: boolean;
  rightOpen: boolean;
  leftWidth: number;
  rightWidth: number;
}

/** Volets repliés du panneau des conversations (les dossiers retiennent leur propre état). */
export interface SidebarSettings {
  pinnedCollapsed: boolean;
  recentCollapsed: boolean;
}

/** Réglages › Général. */
export interface GeneralSettings {
  /** Vue affichée à l'ouverture de Nucléus. */
  startupView: 'space' | 'last-conversation';
  /** Fermer la fenêtre réduit Nucléus dans la zone de notification (les réponses continuent). */
  closeToTray: boolean;
  /** Raccourci global pour afficher Nucléus ; null = aucun. */
  globalShortcut: string | null;
  /** Demander confirmation avant d'archiver une conversation. */
  confirmArchive: boolean;
  /** Monnaie des montants (équivalent API, tarifs, export) ; convertis du dollar au taux de la BCE. */
  currency: Currency;
}

export const GLOBAL_SHORTCUTS = ['Ctrl+Alt+N', 'Ctrl+Shift+Space', 'Alt+Space', 'Ctrl+Alt+Space'] as const;

/** Réglages › Apparence. */
export interface AppearanceSettings {
  /** Zoom de l'interface (1 = 100 %). */
  zoom: number;
  reduceMotion: boolean;
  /** Couleur d'accent, prise dans la palette. */
  accent: ColorKey;
  density: 'comfortable' | 'compact';
  /** Espace Nucléus : légende des types d'agents et noms sous les particules. */
  showLegend: boolean;
  showLabels: boolean;
  chatWidth: 'narrow' | 'normal' | 'wide' | 'full';
}

export const ZOOM_LEVELS = [0.9, 1, 1.1, 1.25] as const;

/** Réglages › Conversations. */
export interface ConversationSettings {
  sendKey: 'enter' | 'ctrl-enter';
  reasoning: 'expanded' | 'collapsed' | 'hidden';
  /** Notification Windows quand une réponse se termine et que Nucléus n'est pas au premier plan. */
  notify: boolean;
  /** Modèle et tokens sous chaque réponse. */
  showMeta: boolean;
  /** Nombre de conversations dans « Récentes ». */
  recentCount: number;
  /** Titre d'une nouvelle conversation : son premier message, ou rédigé par l'IA après la première réponse. */
  autoTitle: 'first-message' | 'ai';
  /** Archivage automatique des conversations inactives (jours ; 0 = jamais). */
  autoArchiveDays: number;
  /** Son à la fin d'une réponse : aucun, carillon intégré, ou fichier importé. */
  sound: 'none' | 'chime' | 'custom';
}

export const AUTO_ARCHIVE_DAYS = [0, 30, 60, 90, 180] as const;

/** Réglages › IA et modèles (le moteur et la clé ont leurs propres canaux). */
export interface AiSettings {
  /** Réglages donnés aux nouveaux agents racines. */
  defaultModel: string;
  defaultEffort: Effort | null;
  defaultMaxTokens: number;
  /** Instructions ajoutées à celles de tous les agents. */
  commonInstructions: string;
  /** Modèle des conversations au niveau d'un projet (sans agent). */
  projectModel: string;
  /** Réessayer une fois automatiquement après une coupure réseau ou une surcharge. */
  autoRetry: boolean;
}

/** Réglages › Données. */
export interface DataSettings {
  /** Copies conservées pour chaque type de sauvegarde. */
  backupKeep: number;
}

/** Ce que Nucléus retient d'une session à l'autre. */
export interface SessionSettings {
  lastConversationId: string | null;
}

/** Réglages lisibles et modifiables depuis l'interface. */
export interface Settings {
  theme: ThemePreference;
  layout: LayoutSettings;
  sidebar: SidebarSettings;
  general: GeneralSettings;
  appearance: AppearanceSettings;
  conversations: ConversationSettings;
  ai: AiSettings;
  data: DataSettings;
  session: SessionSettings;
}
export type SettingKey = keyof Settings;

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  layout: { leftOpen: true, rightOpen: true, leftWidth: 296, rightWidth: 340 },
  sidebar: { pinnedCollapsed: false, recentCollapsed: false },
  general: {
    startupView: 'space',
    closeToTray: false,
    globalShortcut: null,
    confirmArchive: false,
    currency: 'USD',
  },
  appearance: {
    zoom: 1,
    reduceMotion: false,
    accent: 'violet',
    density: 'comfortable',
    showLegend: true,
    showLabels: true,
    chatWidth: 'normal',
  },
  conversations: {
    sendKey: 'enter',
    reasoning: 'collapsed',
    notify: true,
    showMeta: true,
    recentCount: 5,
    autoTitle: 'first-message',
    autoArchiveDays: 0,
    sound: 'none',
  },
  ai: {
    defaultModel: 'claude-opus-5-5',
    defaultEffort: 'high',
    defaultMaxTokens: 16_000,
    commonInstructions: '',
    projectModel: 'claude-opus-5-5',
    autoRetry: true,
  },
  data: { backupKeep: 7 },
  session: { lastConversationId: null },
};

export interface AppInfo {
  name: string;
  version: string;
  isPackaged: boolean;
  versions: {
    electron: string;
    chrome: string;
    node: string;
    sqlite: string;
  };
  dataDir: string;
  database: {
    path: string;
    schemaVersion: number;
    tables: number;
  };
}

// ---------------------------------------------------------------------------
// Domaine : projets et agents
// ---------------------------------------------------------------------------

export interface Project {
  id: string;
  name: string;
  description: string;
  color: ColorKey;
  icon: ProjectIcon;
  status: 'active' | 'archived';
  position: number;
  /** Dossier du projet sur le disque (chemin complet) ; null = aucun. */
  folderPath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentConfig {
  provider: string;
  /** null = hérite du parent (décision D10). */
  model: string | null;
  systemPrompt: string;
  effort: Effort | null;
  maxTokens: number | null;
  permissionMode: PermissionMode;
  tools: ToolKey[];
}

export interface Agent {
  id: string;
  projectId: string;
  /** null = agent racine du projet. */
  parentId: string | null;
  name: string;
  description: string;
  role: string;
  /** Identifiant de son type d'agent (table agent_types). */
  kind: string;
  status: 'active' | 'paused';
  position: number;
  createdAt: string;
  updatedAt: string;
  config: AgentConfig;
}

/**
 * Type d'agent (Réglages › Types d'agent) : il sert à créer un agent (couleur, icône, outils activés par défaut)
 * et porte des instructions communes, ajoutées à celles de chaque agent de ce type.
 */
export interface AgentType {
  id: string;
  name: string;
  color: ColorKey;
  icon: AgentTypeIcon;
  tools: ToolKey[];
  instructions: string;
  position: number;
  /** Nombre d'agents et de sous-agents de ce type, tous projets confondus. */
  agentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface NewAgentType {
  name: string;
  color: ColorKey;
  icon: AgentTypeIcon;
  tools: ToolKey[];
}

export type AgentTypePatch = Partial<Pick<AgentType, 'name' | 'color' | 'icon' | 'tools' | 'instructions'>>;

/** Tout ce qu'il faut pour dessiner l'espace Nucléus. */
export interface SpaceData {
  projects: Project[];
  agents: Agent[];
  /** Types d'agent, dans l'ordre de la liste. */
  agentTypes: AgentType[];
}

// ---------------------------------------------------------------------------
// Modifications (phase 4)
// ---------------------------------------------------------------------------

export interface NewProject {
  name: string;
  description?: string;
  color: ColorKey;
  icon: ProjectIcon;
  /** Dossier à créer dans l'emplacement des projets ; absent ou null = aucun dossier. */
  folder?: { name: string } | null;
}

export type ProjectPatch = Partial<Pick<Project, 'name' | 'description' | 'color' | 'icon'>>;

/** Emplacement où se créent les dossiers des projets (Réglages › Général). */
export interface ProjectsRootInfo {
  path: string;
  /** Emplacement par défaut (Documents\Nucléus), pas encore choisi. */
  isDefault: boolean;
  exists: boolean;
  gitAvailable: boolean;
}

/** Dossier prévu pour un nouveau projet, montré avant sa création. */
export interface ProjectFolderPlan {
  root: string;
  name: string;
  path: string;
  exists: boolean;
  /** Ce qui empêche de créer ce dossier (nom invalide, dossier existant) ; null s'il est prêt. */
  problem: string | null;
}

/** Dépôt Git trouvé dans le dossier d'un projet : le dossier lui-même, ou l'un de ses sous-dossiers. */
export interface FolderRepository {
  /** Chemin depuis le dossier du projet, avec « / » : '' pour le dossier lui-même, « front », « apps/back ». */
  path: string;
  /** Dépôt distant `origin` ; null pour un dépôt local seulement. */
  remote: GitRemote | null;
}

/** Dossier d'un projet : aucun, présent ou introuvable (déplacé, supprimé, autre poste). */
export interface ProjectFolderInfo {
  path: string | null;
  status: 'none' | 'ok' | 'missing';
  /**
   * Dépôts Git du dossier : le dossier lui-même s'il en est un (sans regarder dedans), sinon ceux de ses
   * sous-dossiers, sur deux niveaux (projet client : front, back, documentation…). Vide s'il n'y en a pas.
   */
  repositories: FolderRepository[];
  gitAvailable: boolean;
}

export interface NewAgent {
  projectId: string;
  /** null = agent racine du projet ; sinon sous-agent de cet agent. */
  parentId: string | null;
  name: string;
  role?: string;
  kind: string;
}

export type AgentPatch = Partial<Pick<Agent, 'name' | 'description' | 'role' | 'kind' | 'status'>>;

/** Configuration modifiable ; `null` = hériter du parent (modèle, effort, longueur maximale). */
export type AgentConfigPatch = Partial<Omit<AgentConfig, 'provider'>>;

// ---------------------------------------------------------------------------
// Agents proposés par l'IA (rubrique Agents d'un projet, Sous-agents d'un agent)
// ---------------------------------------------------------------------------

/** Modes qu'une proposition de l'IA peut donner : jamais « autonome », que seul l'utilisateur active. */
export const DESIGN_PERMISSION_MODES = ['read', 'ask'] as const satisfies readonly PermissionMode[];
export type DesignPermissionMode = (typeof DESIGN_PERMISSION_MODES)[number];

/** Agent proposé par l'IA, vérifié par Nucléus et modifiable avant sa création. */
export interface PlannedAgent {
  /** Identifiant propre à la proposition (cases à cocher). */
  key: string;
  name: string;
  /** Identifiant d'un type d'agent existant. */
  kind: string;
  role: string;
  description: string;
  /** Instructions système de l'agent. */
  instructions: string;
  tools: ToolKey[];
  permissionMode: DesignPermissionMode;
  /** null = modèle par défaut (agent racine) ou hérité du parent (sous-agent). */
  model: string | null;
  effort: Effort | null;
  /** Sous-agents : un seul niveau. */
  children: PlannedAgent[];
}

export interface AgentPlan {
  /** Explication courte de l'équipe proposée. */
  summary: string;
  agents: PlannedAgent[];
}

export interface AgentDesignRequest {
  /** Identifiant de la demande : progression et annulation. */
  requestId: string;
  projectId: string;
  /** null = nouveaux agents du projet ; sinon, sous-agents de cet agent. */
  parentId: string | null;
  /** Besoins décrits par l'utilisateur. */
  request: string;
  /** Affinage : la proposition précédente et la précision ajoutée. */
  refine: { plan: AgentPlan; note: string } | null;
}

/** Agents retenus dans une proposition, à créer d'un coup. */
export interface AgentTeamInput {
  projectId: string;
  parentId: string | null;
  agents: PlannedAgent[];
}

/** Ce qu'une suppression emporte (ou a emporté), pour la confirmation. */
export interface RemovalImpact {
  /** Agents supprimés, sous-agents compris. */
  agents: number;
  /** Conversations concernées : supprimées avec un projet, conservées avec un agent. */
  conversations: number;
}

// ---------------------------------------------------------------------------
// Conversations et messages (phase 5)
// ---------------------------------------------------------------------------

/** Portée des listes : tout, un projet, ou un agent avec ses sous-agents. */
export type ConversationScope =
  { kind: 'all' } | { kind: 'project'; id: string } | { kind: 'agent'; id: string };

export interface Conversation {
  id: string;
  projectId: string;
  /** null = conversation au niveau du projet, ou agent supprimé depuis. */
  agentId: string | null;
  /** Nom de l'agent conservé après sa suppression. */
  agentNameSnapshot: string | null;
  title: string;
  pinned: boolean;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  /** Dernière activité : ordonne les listes. */
  lastMessageAt: string;
  messageCount: number;
  /** Dossier où la conversation est rangée ; null = non classée (volet « Récentes »). */
  folderId: string | null;
  /** Ticket dont la conversation est partie (« Discuter de ce ticket ») ; null sinon. */
  ticket: ConversationTicket | null;
}

export interface ConversationQuery {
  scope: ConversationScope;
  status: Conversation['status'];
  /** true : seulement les épinglées ; false : seulement les autres ; absent : toutes. */
  pinned?: boolean;
  /** true : seulement celles rangées dans un dossier ; false : seulement les non classées ; absent : toutes. */
  filed?: boolean;
  /** Curseur renvoyé par la page précédente. */
  cursor?: string | null;
  limit?: number;
}

export interface ConversationPage {
  items: Conversation[];
  nextCursor: string | null;
  /** Nombre total de conversations correspondant à la requête (toutes pages). */
  total: number;
}

/** Marqueurs entourant les passages trouvés dans un extrait (caractères de contrôle, jamais saisis). */
export const HIGHLIGHT_START = '\u0002';
export const HIGHLIGHT_END = '\u0003';

export interface ConversationSearchHit {
  conversation: Conversation;
  /** Extrait du message trouvé, avec les marqueurs de surlignage ; null si seul le titre correspond. */
  excerpt: string | null;
}

export interface ConversationSearchResult {
  hits: ConversationSearchHit[];
  /** Vrai si d'autres résultats existent au-delà de ceux renvoyés. */
  truncated: boolean;
}

/** Dossier de conversations d'un projet (imbricable sans limite ; ses sous-dossiers sont du même projet). */
export interface Folder {
  id: string;
  name: string;
  /** Projet du dossier : il n'apparaît que dans ce projet (et dans la vue « Tous les projets »). */
  projectId: string;
  parentId: string | null;
  collapsed: boolean;
  createdAt: string;
}

/** Ce que supprimer un dossier implique : rien n'est supprimé côté conversations. */
export interface FolderRemovalImpact {
  /** Sous-dossiers supprimés avec lui (à toute profondeur). */
  folders: number;
  /** Conversations qui redeviennent non classées. */
  conversations: number;
}

export interface ConversationStats {
  active: number;
  archived: number;
}

export interface NewConversation {
  projectId: string;
  agentId: string | null;
  /** Premier message : la conversation n'est créée qu'à son envoi, et en tire son titre. */
  text: string;
  /** Ticket dont on veut discuter : affiché en badge dans la conversation. */
  ticket?: ConversationTicket | null;
}

export interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  /** Texte affiché (Markdown). */
  content: string;
  agentId: string | null;
  model: string | null;
  /** pending / streaming : réponse en cours ; error : réponse échouée, refusée ou arrêtée (texte partiel conservé). */
  status: 'pending' | 'streaming' | 'complete' | 'error';
  error: string | null;
  createdAt: string;
  /** Résumé du raisonnement de l'agent (réponses uniquement). */
  reasoning: string | null;
  /** Motif de fin de la réponse : `end_turn`, `max_tokens` (tronquée), `refusal`… */
  stopReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Rang de cette version parmi celles du même message (à partir de 1), et nombre de versions. */
  versionIndex: number;
  versionCount: number;
}

/** Réponse lancée : le message en cours de rédaction et le fil affiché qui le contient. */
export interface ReplyStart {
  reply: Message;
  thread: MessagePage;
}

export interface MessagePage {
  /** Messages du plus ancien au plus récent. */
  items: Message[];
  /** Curseur pour charger les messages précédents ; null s'il n'y en a pas. */
  olderCursor: string | null;
}

// ---------------------------------------------------------------------------
// Intégration IA (phase 6)
// ---------------------------------------------------------------------------

/** Moteur des réponses : l'API Anthropic (clé API) ou Claude Code installé sur le poste (forfait claude.ai). */
export type AiEngine = 'anthropic' | 'claude-code';
export const AI_ENGINES = ['anthropic', 'claude-code'] as const satisfies readonly AiEngine[];

/** Claude Code tel que Nucléus le trouve sur le poste (aucune donnée d'identification). */
export interface ClaudeCodeInfo {
  /** Exécutable trouvé, ou null. */
  path: string | null;
  version: string | null;
  loggedIn: boolean;
  /** Connecté avec un forfait claude.ai : seule connexion acceptée par Nucléus. */
  subscription: boolean;
  /** Forfait annoncé par Claude Code (« pro », « max », « team »…). */
  plan: string | null;
  /** Organisation du compte connecté, pour reconnaître un compte d'entreprise. */
  organization: string | null;
  /** Ce qui empêche de l'utiliser, en clair ; null s'il est prêt. */
  problem: string | null;
}

export interface AiStatus {
  /** Fournisseur effectif. `fake` : fournisseur simulé, en développement et en test uniquement. */
  provider: 'anthropic' | 'claude-code' | 'fake';
  /** Moteur choisi dans les réglages. */
  engine: AiEngine;
  providerLabel: string;
  /** Le moteur choisi est prêt : clé enregistrée, ou Claude Code trouvé et connecté à un forfait. */
  configured: boolean;
  /** Renseigné quand le moteur choisi est Claude Code. */
  claudeCode: ClaudeCodeInfo | null;
  /** Claude Code choisi à la main dans les réglages (sinon recherché automatiquement). */
  claudeCodeCustom: boolean;
  /** Quatre derniers caractères de la clé, pour la reconnaître ; jamais la clé elle-même. */
  keyHint: string | null;
  /** Chiffrement du système disponible (DPAPI sous Windows). Sans lui, aucune clé n'est enregistrée. */
  encryptionAvailable: boolean;
}

/** Événements de génération envoyés par le processus principal pendant une réponse. */
export type AiEvent =
  | { type: 'text'; conversationId: string; messageId: string; delta: string }
  | { type: 'reasoning'; conversationId: string; messageId: string; delta: string }
  | { type: 'done'; conversationId: string; message: Message };

// ---------------------------------------------------------------------------
// Réglages › Données, événements de l'application
// ---------------------------------------------------------------------------

export type BackupKind = 'daily' | 'pre-migration' | 'pre-delete' | 'manual' | 'pre-restore';

export interface BackupInfo {
  name: string;
  kind: BackupKind;
  /** Date ISO de la sauvegarde. */
  date: string;
  /** Taille en octets. */
  size: number;
}

/** Événements envoyés par le processus principal à l'interface. */
export type AppEvent =
  /** Clic sur une notification de fin de réponse. */
  | { type: 'open-conversation'; conversationId: string }
  /** Conversation modifiée hors de l'interface (titre rédigé par l'IA, archivage automatique…). */
  | { type: 'conversations-changed' }
  /** Proposition d'agents en cours de rédaction : caractères reçus du moteur. */
  | { type: 'agent-design-progress'; requestId: string; chars: number }
  /** Monnaie ou taux de change modifiés (réglage changé, taux de la BCE du jour reçu). */
  | { type: 'money-changed'; money: Money };

export const APP_EVENT_CHANNEL = 'app:event';

// ---------------------------------------------------------------------------
// Consommation (page ouverte depuis la barre de titre)
// ---------------------------------------------------------------------------

export const USAGE_PERIODS = ['7d', '30d', '90d', '365d', 'all'] as const;
export type UsagePeriod = (typeof USAGE_PERIODS)[number];

/** Motif d'une requête : réponse d'un agent, titre rédigé par l'IA, ou équipe d'agents proposée par l'IA. */
export type UsageKind = 'reply' | 'title' | 'agents';

export const USAGE_KIND_LABELS: Record<UsageKind, string> = {
  reply: 'Réponse',
  title: 'Titre',
  agents: 'Création d’agents',
};

export interface UsageFilter {
  period: UsagePeriod;
  projectId: string | null;
  /** L'agent et ses sous-agents. */
  agentId: string | null;
  engine: string | null;
  model: string | null;
}

export const DEFAULT_USAGE_FILTER: UsageFilter = {
  period: '30d',
  projectId: null,
  agentId: null,
  engine: null,
  model: null,
};

export interface UsageTotals {
  requests: number;
  replies: number;
  titles: number;
  /** Propositions d'agents rédigées par l'IA. */
  designs: number;
  conversations: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Équivalent API en dollars (requêtes dont le modèle a un tarif connu). */
  cost: number;
  unpricedRequests: number;
  errors: number;
  stopped: number;
  avgDurationMs: number | null;
  avgFirstTokenMs: number | null;
}

/** Un intervalle de la courbe (jour, semaine ou mois, en heure locale). */
export interface UsageBucket {
  /** Date locale du début de l'intervalle (AAAA-MM-JJ). */
  start: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  requests: number;
  cost: number;
}

/** Une part d'une répartition (modèle, moteur, projet, agent, type). */
export interface UsageSlice {
  key: string;
  label: string;
  /** Précision affichée sous le libellé (projet d'un agent…). */
  detail: string | null;
  color: string | null;
  tokens: number;
  outputTokens: number;
  requests: number;
  cost: number;
  /** Projet, agent ou type supprimé depuis. */
  deleted: boolean;
}

export interface UsageConversation {
  id: string;
  title: string;
  projectName: string;
  agentName: string | null;
  tokens: number;
  requests: number;
  cost: number;
  lastAt: string;
  /** Faux si la conversation a été supprimée depuis. */
  exists: boolean;
}

export interface UsageEventView {
  id: string;
  at: string;
  kind: UsageKind;
  engine: string;
  model: string;
  projectName: string;
  agentName: string | null;
  conversationTitle: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  cost: number | null;
  durationMs: number | null;
  firstTokenMs: number | null;
  outcome: 'complete' | 'error' | 'stopped';
}

export interface PlanLimitEvent {
  id: string;
  at: string;
  engine: string;
  /** « rejected » : limite atteinte ; « allowed_warning » : avertissement avant la limite. */
  status: string;
  window: string | null;
  resetsAt: string | null;
  /** Part de la limite déjà utilisée (0 à 1), quand Claude Code la donne. */
  utilization: number | null;
}

export interface UsageReport {
  filter: UsageFilter;
  /** Début de la période (null : depuis la première requête) et fin (maintenant). */
  from: string | null;
  to: string;
  granularity: 'day' | 'week' | 'month';
  totals: UsageTotals;
  /** Même durée juste avant (absent pour « Tout »). */
  previous: UsageTotals | null;
  timeline: UsageBucket[];
  byModel: UsageSlice[];
  byEngine: UsageSlice[];
  byProject: UsageSlice[];
  byAgent: UsageSlice[];
  byType: UsageSlice[];
  /** Requêtes et tokens par jour de la semaine (0 = lundi) et par heure, en heure locale. */
  heatmap: { requests: number[][]; tokens: number[][] };
  topConversations: UsageConversation[];
  /** Requêtes les plus récentes de la période (200 au plus). */
  recent: UsageEventView[];
  limits: PlanLimitEvent[];
  /** Choix possibles des filtres, sur tout l'historique. */
  options: {
    projects: { id: string; name: string }[];
    agents: { id: string; name: string; projectId: string; projectName: string }[];
    engines: string[];
    models: string[];
  };
  /** Première requête enregistrée (tout l'historique) ; null : aucune. */
  firstEventAt: string | null;
}

// ---------------------------------------------------------------------------
// Intégrations de tickets (chantier 4)
// ---------------------------------------------------------------------------

export const INTEGRATION_KINDS = ['jira', 'azure-devops', 'trello', 'gemini'] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];

/** Connexion à un service de tickets, telle que l'interface la voit : jamais le jeton lui-même. */
export interface Integration {
  id: string;
  kind: IntegrationKind;
  name: string;
  /** Site Jira, organisation Azure DevOps ou serveur Gemini ; vide pour Trello. */
  baseUrl: string;
  /** E-mail (Jira) ou nom d'utilisateur (Gemini) ; vide sinon. */
  username: string;
  /** Quatre derniers caractères du jeton. */
  secretHint: string;
  /** Compte reconnu au dernier test réussi. */
  accountLabel: string | null;
  status: 'ok' | 'error' | 'unknown';
  statusMessage: string | null;
  checkedAt: string | null;
  createdAt: string;
  /** Nombre de projets Nucléus qui y relient une source. */
  sourceCount: number;
}

/** Saisie d'une connexion. Sans `secret` à la modification, le jeton enregistré est conservé. */
export interface IntegrationInput {
  kind: IntegrationKind;
  name: string;
  baseUrl: string;
  username: string;
  /** Jeton (Jira, Azure DevOps, Trello) ou clé d'API (Gemini) ; `key` : clé d'API Trello. */
  secret?: { token: string; key?: string };
}

/** Projet ou tableau distant que l'on peut relier à un projet Nucléus. */
export interface RemoteProject {
  id: string;
  /** Clé courte (Jira, Gemini) ; vide sinon. */
  key: string;
  name: string;
}

export interface TicketSource {
  id: string;
  projectId: string;
  integrationId: string;
  integrationKind: IntegrationKind;
  integrationName: string;
  remoteId: string;
  remoteKey: string;
  remoteName: string;
  query: string;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  ticketCount: number;
}

export interface NewTicketSource {
  projectId: string;
  integrationId: string;
  remoteId: string;
  remoteKey: string;
  remoteName: string;
  query: string;
}

export type TicketStatusCategory = 'todo' | 'in_progress' | 'done';

export interface Ticket {
  id: string;
  sourceId: string;
  kind: IntegrationKind;
  /** Identifiant lisible : « PROJ-12 », « #345 »… */
  key: string;
  title: string;
  status: string;
  statusCategory: TicketStatusCategory;
  type: string;
  priority: string;
  assignee: string | null;
  assignedToMe: boolean;
  url: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TicketDetail extends Ticket {
  description: string;
  sourceName: string;
}

/** Résultat d'une actualisation : les sources (avec leur éventuelle erreur) et les tickets à jour. */
export interface TicketSync {
  sources: TicketSource[];
  tickets: Ticket[];
}

/** Ticket à l'origine d'une conversation, conservé tel qu'il était à sa création. */
export interface ConversationTicket {
  kind: IntegrationKind;
  key: string;
  title: string;
  url: string;
}
