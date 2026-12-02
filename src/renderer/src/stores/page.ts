import { create } from 'zustand';

export const SETTINGS_TABS = [
  'general',
  'appearance',
  'conversations',
  'ai',
  'agentTypes',
  'integrations',
  'data',
  'shortcuts',
  'about',
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** Instructions communes affichées dans Réglages › IA : celles de tous les agents, ou celles d'un type. */
export const ALL_AGENTS = 'all';

interface PageState {
  /** Onglet de la page Réglages affichée au centre ; null = page fermée. */
  settings: SettingsTab | null;
  /** ALL_AGENTS ou identifiant du type d'agent dont on modifie les instructions communes. */
  instructionsFor: string;
  /** Vrai quand un lien mène aux instructions : la page défile jusqu'à elles, une fois. */
  focusInstructions: boolean;
  /** Page Consommation ouverte au centre. */
  usage: boolean;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  setInstructionsFor: (target: string) => void;
  /** Ouvre Réglages › IA sur les instructions communes d'un type d'agent. */
  openTypeInstructions: (typeId: string) => void;
  instructionsFocused: () => void;
  openUsage: () => void;
  /** Ferme la page ouverte au centre (Réglages ou Consommation). */
  closePages: () => void;
}

let lastTab: SettingsTab = 'general';

/** Pages affichées au centre, au-dessus de l'espace et des conversations. */
export const usePage = create<PageState>()((set) => ({
  settings: null,
  instructionsFor: ALL_AGENTS,
  focusInstructions: false,
  usage: false,
  // Une seule page à la fois : ouvrir l'une ferme l'autre.
  openSettings: (tab) => {
    lastTab = tab ?? lastTab;
    set({ settings: lastTab, usage: false });
  },
  closeSettings: () => set({ settings: null }),
  setInstructionsFor: (instructionsFor) => set({ instructionsFor }),
  openTypeInstructions: (typeId) => {
    lastTab = 'ai';
    set({ settings: 'ai', instructionsFor: typeId, focusInstructions: true, usage: false });
  },
  instructionsFocused: () => set({ focusInstructions: false }),
  openUsage: () => set({ usage: true, settings: null }),
  closePages: () => set({ usage: false, settings: null }),
}));
