import { AGENT_KINDS, PALETTE, type AgentKind, type ColorKey } from '../../../shared/catalog';
import type { Theme } from '../../../shared/types';

export interface Swatch {
  /** Couleur de remplissage (particule pleine, étincelle). */
  fill: string;
  /** Couleur de trait (anneaux, icônes) : plus profonde en thème clair pour rester lisible. */
  ink: string;
  /** Couleur du texte posé sur le remplissage. */
  on: string;
}

export function swatch(key: ColorKey, theme: Theme): Swatch {
  const c = PALETTE[key];
  return { fill: c.hex, ink: theme === 'light' ? c.deep : c.hex, on: c.on };
}

export function kindSwatch(kind: AgentKind, theme: Theme): Swatch {
  return swatch(AGENT_KINDS[kind].color, theme);
}
