import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, type CSSProperties } from 'react';
import { Icon, type IconName } from '../../ui/Icon';
import { NucleusMark } from '../../ui/NucleusMark';
import styles from './Space.module.css';

/** Diamètre des particules selon la profondeur : projet, agent, sous-agent, niveaux suivants. */
export const PARTICLE_SIZES = [62, 46, 36, 30] as const;
export const CORE_SIZE = 112;

export function particleSize(depth: number): number {
  return PARTICLE_SIZES[Math.min(depth, PARTICLE_SIZES.length) - 1]!;
}

export interface ParticleData extends Record<string, unknown> {
  kind: 'project' | 'agent';
  label: string;
  sublabel: string | null;
  depth: number;
  icon: IconName;
  fill: string;
  ink: string;
  on: string;
  /** Nombre d'enfants d'une branche repliée (0 = rien à afficher). */
  badge: number;
  selected: boolean;
  /** Étiquette affichée en permanence (chemin et branche regardée) ; sinon seulement au survol. */
  showLabel: boolean;
  dimmed: boolean;
  paused: boolean;
  /** Opacité animée (apparition et disparition des branches). */
  alpha: number;
  ariaLabel: string;
  onSelect: () => void;
}
export type ParticleNodeType = Node<ParticleData, 'particle'>;

export interface CoreData extends Record<string, unknown> {
  selected: boolean;
  onSelect: () => void;
}
export type CoreNodeType = Node<CoreData, 'core'>;

/** Poignées invisibles au centre : les connexions partent et arrivent au cœur des particules. */
function CenterHandles() {
  return (
    <>
      <Handle type="target" position={Position.Left} className={styles.handle} isConnectable={false} />
      <Handle type="source" position={Position.Right} className={styles.handle} isConnectable={false} />
    </>
  );
}

export const ParticleNode = memo(function ParticleNode({ data }: NodeProps<ParticleNodeType>) {
  const size = particleSize(data.depth);
  const className = [
    styles.particle,
    data.kind === 'project' ? styles.project : styles.agent,
    data.depth >= 3 ? styles.deep : '',
    data.selected ? styles.selected : '',
    data.showLabel ? '' : styles.quiet,
    data.dimmed ? styles.dimmed : '',
    data.paused ? styles.paused : '',
  ].join(' ');
  const style = {
    '--s': `${size}px`,
    '--c': data.fill,
    '--ci': data.ink,
    '--on': data.on,
    opacity: data.alpha,
  } as CSSProperties;

  return (
    <div className={className} style={style}>
      <CenterHandles />
      <button
        type="button"
        className={`${styles.hit} nopan`}
        onClick={data.onSelect}
        aria-label={data.ariaLabel}
        aria-pressed={data.selected}
        disabled={data.alpha < 0.05}
      >
        <span className={styles.disc}>
          <Icon name={data.icon} size={Math.round(size * 0.46)} strokeWidth={2.1} />
        </span>
        <span className={styles.label}>{data.label}</span>
        {data.sublabel && <span className={styles.sublabel}>{data.sublabel}</span>}
        {data.badge > 0 && <span className={styles.badge}>+{data.badge}</span>}
      </button>
    </div>
  );
});

export const CoreNode = memo(function CoreNode({ data }: NodeProps<CoreNodeType>) {
  return (
    <div className={`${styles.core} ${data.selected ? styles.coreSelected : ''}`}>
      <CenterHandles />
      <button
        type="button"
        className={`${styles.coreButton} nopan`}
        onClick={data.onSelect}
        aria-label="Nucléus : vue d’ensemble de tous les projets"
        aria-pressed={data.selected}
      >
        <span className={styles.orbit} aria-hidden="true" />
        <span className={`${styles.orbit} ${styles.orbitB}`} aria-hidden="true" />
        <NucleusMark size={86} className={styles.coreMark} />
        <span className={styles.coreLabel}>Nucléus</span>
      </button>
    </div>
  );
});
