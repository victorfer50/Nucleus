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

/** Type d'agent : détermine sa couleur et son icône dans l'espace (décision D4). */
export const AGENT_KINDS = {
  dev: { label: 'Développement', color: 'cyan', icon: 'code' },
  review: { label: 'Code Review', color: 'magenta', icon: 'eye' },
  arch: { label: 'Architecture', color: 'violet', icon: 'compass' },
  docs: { label: 'Documentation', color: 'jaune', icon: 'book' },
  evo: { label: 'Évolutions', color: 'orange', icon: 'spark' },
  tests: { label: 'Tests', color: 'turquoise', icon: 'flask' },
} as const satisfies Record<string, { label: string; color: ColorKey; icon: string }>;
export type AgentKind = keyof typeof AGENT_KINDS;
export const AGENT_KIND_KEYS = Object.keys(AGENT_KINDS) as AgentKind[];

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

/** Outils activés par défaut à la création d'un agent, selon son type. */
export const TOOLS_BY_KIND: Record<AgentKind, ToolKey[]> = {
  dev: ['fs.read', 'fs.write', 'shell', 'git'],
  review: ['fs.read', 'git'],
  arch: ['fs.read'],
  docs: ['fs.read', 'fs.write'],
  evo: ['fs.read', 'web'],
  tests: ['fs.read', 'fs.write', 'shell'],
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
} as const;
