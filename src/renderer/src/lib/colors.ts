import { PALETTE, type ColorKey } from '../../../shared/catalog';
import type { AgentType, Theme } from '../../../shared/types';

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

/** Couleurs d'un type d'agent. */
export function typeSwatch(type: Pick<AgentType, 'color'>, theme: Theme): Swatch {
  return swatch(type.color, theme);
}
