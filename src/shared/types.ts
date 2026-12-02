// Types partagés entre le processus principal, le preload et l'interface.
// Ce dossier ne doit dépendre ni de Node ni du DOM.
import type { AgentKind, ColorKey, Effort, PermissionMode, ProjectIcon, ToolKey } from './catalog';

export const THEMES = ['dark', 'light'] as const;
export type Theme = (typeof THEMES)[number];

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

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

/** Réglages lisibles et modifiables depuis l'interface. */
export interface Settings {
  theme: Theme;
  layout: LayoutSettings;
  sidebar: SidebarSettings;
}
export type SettingKey = keyof Settings;

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  layout: { leftOpen: true, rightOpen: true, leftWidth: 296, rightWidth: 340 },
  sidebar: { pinnedCollapsed: false, recentCollapsed: false },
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
  kind: AgentKind;
  status: 'active' | 'paused';
  position: number;
  createdAt: string;
  updatedAt: string;
  config: AgentConfig;
}

/** Tout ce qu'il faut pour dessiner l'espace Nucléus. */
export interface SpaceData {
  projects: Project[];
  agents: Agent[];
}

// ---------------------------------------------------------------------------
// Modifications (phase 4)
// ---------------------------------------------------------------------------

export interface NewProject {
  name: string;
  description?: string;
  color: ColorKey;
  icon: ProjectIcon;
}

export type ProjectPatch = Partial<Pick<Project, 'name' | 'description' | 'color' | 'icon'>>;

export interface NewAgent {
  projectId: string;
  /** null = agent racine du projet ; sinon sous-agent de cet agent. */
  parentId: string | null;
  name: string;
  role?: string;
  kind: AgentKind;
}

export type AgentPatch = Partial<Pick<Agent, 'name' | 'description' | 'role' | 'kind' | 'status'>>;

/** Configuration modifiable ; `null` = hériter du parent (modèle, effort, longueur maximale). */
export type AgentConfigPatch = Partial<Omit<AgentConfig, 'provider'>>;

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

/** Dossier de conversations (commun à tous les projets, imbricable sans limite). */
export interface Folder {
  id: string;
  name: string;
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
