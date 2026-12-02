import type { CSSProperties } from 'react';
import type { Integration, IntegrationKind } from '../../../../shared/types';
import { swatch } from '../../lib/colors';
import { useTheme } from '../../stores/theme';
import { Icon } from '../../ui/Icon';
import { SERVICES } from './services';
import styles from './Integrations.module.css';

/** Pastille du service : ses initiales dans un anneau à sa couleur. */
export function ServiceMark({ kind, size = 36 }: { kind: IntegrationKind; size?: number }) {
  const theme = useTheme((s) => s.theme);
  const service = SERVICES[kind];
  return (
    <span
      className={styles.mark}
      style={
        {
          '--ci': swatch(service.color, theme).ink,
          width: size,
          height: size,
          fontSize: size * 0.36,
        } as CSSProperties
      }
      aria-hidden="true"
    >
      {service.mark}
    </span>
  );
}

/** État d'une connexion : toujours une icône et un libellé, jamais la couleur seule. */
export function ConnectionStatus({ integration }: { integration: Integration }) {
  const { status } = integration;
  return (
    <span className={styles.status} data-status={status} data-testid="integration-status">
      <Icon
        name={status === 'ok' ? 'check' : status === 'error' ? 'alert' : 'clock'}
        size={13}
        strokeWidth={2.2}
      />
      {status === 'ok' ? 'Connectée' : status === 'error' ? 'En erreur' : 'Non vérifiée'}
    </span>
  );
}
