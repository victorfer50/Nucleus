// Catalogues partagés : types d'agents, couleurs et icônes de projet, modèles.
// Les valeurs stockées en base sont les clés ; libellés et couleurs servent à l'affichage.

export const PALETTE = {
  violet: { hex: '#7B61FF', deep: '#5B3FE6', on: '#FFFFFF', label: 'Violet' },
  magenta: { hex: '#F2479B', deep: '#C92A78', on: '#16142B', label: 'Magenta' },
  orange: { hex: '#FF8B3D', deep: '#D6621A', on: '#16142B', label: 'Orange' },
  jaune: { hex: '#FFC53D', deep: '#B07A00', on: '#16142B', label: 'Jaune' },
  cyan: { hex: '#22C3EE', deep: '#0A8DB3', on: '#16142B', label: 'Cyan' },
  turquoise: { hex: '#16C79A', deep: '#0B9572', on: '#16142B', label: 'Turquoise' },
} as const;
export type ColorKey = keyof typeof PALETTE;
export const COLOR_KEYS = Object.keys(PALETTE) as ColorKey[];

export const PROJECT_ICONS = ['atom', 'rocket', 'layers', 'globe', 'cube', 'leaf', 'bolt', 'hex'] as const;
export type ProjectIcon = (typeof PROJECT_ICONS)[number];
export const PROJECT_ICON_LABELS: Record<ProjectIcon, string> = {
  atom: 'Atome',
  rocket: 'Fusée',
  layers: 'Couches',
  globe: 'Globe',
  cube: 'Cube',
  leaf: 'Feuille',
  bolt: 'Éclair',
  hex: 'Hexagone',
};

/** Icônes proposées pour un type d'agent (Réglages › Types d'agent). */
export const AGENT_TYPE_ICONS = [
  'code',
  'eye',
  'compass',
  'book',
  'spark',
  'flask',
  'bug',
  'shield',
  'database',
  'terminal',
  'palette',
  'chart',
  'server',
  'cloud',
  'users',
  'lock',
  'mobile',
  'rocket',
  'globe',
  'layers',
  'cube',
  'bolt',
  'leaf',
  'hex',
] as const;
export type AgentTypeIcon = (typeof AGENT_TYPE_ICONS)[number];
export const AGENT_TYPE_ICON_LABELS: Record<AgentTypeIcon, string> = {
  code: 'Code',
  eye: 'Œil',
  compass: 'Compas',
  book: 'Livre',
  spark: 'Étincelle',
  flask: 'Fiole',
  bug: 'Bogue',
  shield: 'Bouclier',
  database: 'Base de données',
  terminal: 'Terminal',
  palette: 'Palette',
  chart: 'Graphique',
  server: 'Serveur',
  cloud: 'Nuage',
  users: 'Personnes',
  lock: 'Cadenas',
  mobile: 'Mobile',
  rocket: 'Fusée',
  globe: 'Globe',
  layers: 'Couches',
  cube: 'Cube',
  bolt: 'Éclair',
  leaf: 'Feuille',
  hex: 'Hexagone',
};

/**
 * Types d'agent d'origine (décision D4), recopiés dans la base par la migration 005 et restaurés si besoin
 * par l'exemple de la maquette. Ensuite, les types se gèrent dans Réglages › Types d'agent.
 */
export const DEFAULT_AGENT_TYPES = [
  {
    id: 'dev',
    name: 'Développement',
    color: 'cyan',
    icon: 'code',
    tools: ['fs.read', 'fs.write', 'shell', 'git'],
  },
  { id: 'review', name: 'Code Review', color: 'magenta', icon: 'eye', tools: ['fs.read', 'git'] },
  { id: 'arch', name: 'Architecture', color: 'violet', icon: 'compass', tools: ['fs.read'] },
  { id: 'docs', name: 'Documentation', color: 'jaune', icon: 'book', tools: ['fs.read', 'fs.write'] },
  { id: 'evo', name: 'Évolutions', color: 'orange', icon: 'spark', tools: ['fs.read', 'web'] },
  { id: 'tests', name: 'Tests', color: 'turquoise', icon: 'flask', tools: ['fs.read', 'fs.write', 'shell'] },
] as const satisfies readonly {
  id: string;
  name: string;
  color: ColorKey;
  icon: AgentTypeIcon;
  tools: readonly ToolKey[];
}[];
export type DefaultAgentTypeId = (typeof DEFAULT_AGENT_TYPES)[number]['id'];

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

/** Modèles proposés pour le fournisseur Anthropic (le catalogue sera fourni par le fournisseur en phase 6). */
export const MODELS = [
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
  'claude-fable-5-2',
] as const;
export const DEFAULT_MODEL = 'claude-opus-5-5';

/** Réglages d'un nouvel agent racine ; un sous-agent hérite de son parent (décision D10). */
export const ROOT_AGENT_DEFAULTS = { model: DEFAULT_MODEL, effort: 'high', maxTokens: 16000 } as const;

export const PERMISSION_MODES = {
  read: 'Lecture seule',
  ask: 'Demander confirmation avant d’agir',
  auto: 'Autonome dans le dossier du projet',
} as const;
export type PermissionMode = keyof typeof PERMISSION_MODES;
export const PERMISSION_MODE_KEYS = Object.keys(PERMISSION_MODES) as PermissionMode[];

export const TOOL_CATALOG = {
  'fs.read': 'Lecture des fichiers',
  'fs.write': 'Écriture de fichiers',
  shell: 'Terminal',
  git: 'Git',
  web: 'Recherche web',
} as const;
export type ToolKey = keyof typeof TOOL_CATALOG;
export const TOOL_KEYS = Object.keys(TOOL_CATALOG) as ToolKey[];

export const TOOL_DESCRIPTIONS: Record<ToolKey, string> = {
  'fs.read': 'Lire les fichiers du dossier du projet',
  'fs.write': 'Créer et modifier des fichiers',
  shell: 'Exécuter des commandes',
  git: 'Consulter l’historique, créer des branches et des commits',
  web: 'Chercher et lire des pages web',
};

/** Longueurs maximales des champs texte (vérifiées par le processus principal). */
export const LIMITS = {
  name: 80,
  description: 2000,
  role: 500,
  systemPrompt: 100_000,
  maxTokens: 1_000_000,
  conversationTitle: 120,
  message: 100_000,
  /** Besoins décrits pour une proposition d'agents par l'IA (et chaque précision). */
  designRequest: 4000,
} as const;

/** Agents au plus dans une proposition de l'IA, sous-agents compris. */
export const AGENT_DESIGN_MAX = 12;

/**
 * Tarifs publics de l'API Anthropic, en dollars par million de tokens (relevés le 2 décembre 2026).
 * Ils servent à l'« équivalent API » de la page Consommation : une estimation, jamais une facture
 * (avec Claude Code et un forfait, rien n'est facturé au token). Écriture dans le cache : durée de 5 minutes.
 */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Au-delà de `threshold` tokens d'entrée (cache compris), la requête entière passe à ces tarifs. */
  long?: { threshold: number; input: number; output: number; cacheRead: number; cacheWrite: number };
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    long: { threshold: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
};

/** Moteurs qui ont pu répondre (colonne `engine` du journal de consommation). */
export const ENGINE_LABELS: Record<string, string> = {
  'claude-code': 'Claude Code (forfait)',
  anthropic: 'Clé API Anthropic',
  fake: 'Simulé (tests)',
};
