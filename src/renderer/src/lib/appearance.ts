import { useEffect } from 'react';
import { useSettings } from '../stores/settings';
import { useTheme } from '../stores/theme';
import { swatch } from './colors';

const CHAT_WIDTHS = { narrow: '640px', normal: '760px', wide: '1040px', full: '100%' } as const;

/**
 * Applique Réglages › Apparence à toute l'interface : attributs sur la racine (animations, densité,
 * étiquettes, légende) et variables CSS (accent, largeur du fil). Le zoom est appliqué par le processus principal.
 */
export function useAppearanceEffects(): void {
  const appearance = useSettings((s) => s.appearance);
  const theme = useTheme((s) => s.theme);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.motion = appearance.reduceMotion ? 'reduced' : 'full';
    root.dataset.density = appearance.density;
    root.dataset.labels = appearance.showLabels ? 'on' : 'off';
    root.dataset.legend = appearance.showLegend ? 'on' : 'off';
    root.style.setProperty('--chat-width', CHAT_WIDTHS[appearance.chatWidth]);
    if (appearance.accent === 'violet') {
      // Couleurs d'origine de la charte.
      for (const name of ['--brand', '--accent', '--on-accent']) root.style.removeProperty(name);
    } else {
      const color = swatch(appearance.accent, theme);
      root.style.setProperty('--brand', color.fill);
      root.style.setProperty('--accent', color.fill);
      root.style.setProperty('--on-accent', color.on);
    }
  }, [appearance, theme]);
}

/** Animations réduites : réglage de Nucléus ou préférence de Windows. */
export function prefersReducedMotion(): boolean {
  return (
    document.documentElement.dataset.motion === 'reduced' ||
    (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  );
}
