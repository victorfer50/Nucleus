import type { CSSProperties } from 'react';
import type { ColorKey } from '../../../../shared/catalog';
import type { GitService } from '../../../../shared/gitHosting';
import { swatch } from '../../lib/colors';
import { useTheme } from '../../stores/theme';
import styles from './Integrations.module.css';

// Azure DevOps garde la pastille de ses tickets (AZ, violet) ; GitHub prend une autre couleur.
const MARKS: Record<GitService, { initials: string; color: ColorKey }> = {
  github: { initials: 'GH', color: 'magenta' },
  gitlab: { initials: 'GL', color: 'orange' },
  'azure-devops': { initials: 'AZ', color: 'violet' },
};

/** Pastille de GitHub, GitLab ou Azure DevOps : ses initiales dans un anneau à sa couleur. */
export function GitHostMark({ kind, size = 36 }: { kind: GitService; size?: number }) {
  const theme = useTheme((s) => s.theme);
  const { initials, color } = MARKS[kind];
  const small = size < 26;
  return (
    <span
      className={styles.mark}
      style={
        {
          '--ci': swatch(color, theme).ink,
          width: size,
          height: size,
          fontSize: Math.max(size * 0.36, 8.5),
          borderWidth: small ? 1.5 : undefined,
          borderRadius: small ? 6 : undefined,
          boxShadow: small ? 'none' : undefined,
        } as CSSProperties
      }
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}
