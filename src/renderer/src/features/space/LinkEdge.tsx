import { useInternalNode, type Edge, type EdgeProps } from '@xyflow/react';
import { memo, type CSSProperties } from 'react';
import type { ParticleData } from './nodes';
import styles from './Space.module.css';

export interface LinkData extends Record<string, unknown> {
  /** Parent du nœud source : donne la direction dans laquelle la branche s'ouvre. */
  anchorId: string | null;
  active: boolean;
  /** Couleur du trait actif et de l'étincelle. */
  ink: string;
  spark: string;
  delay: number;
}
export type LinkEdgeType = Edge<LinkData, 'link'>;

interface Point {
  x: number;
  y: number;
}

/** Courbe qui quitte le parent dans sa direction de sortie puis rejoint l'enfant : effet de ramification. */
export function linkPath(s: Point, t: Point, out: Point): { d: string; length: number } {
  const len = Math.hypot(t.x - s.x, t.y - s.y);
  const norm = Math.hypot(out.x, out.y) || 1;
  const c1 = { x: s.x + (out.x / norm) * len * 0.45, y: s.y + (out.y / norm) * len * 0.45 };
  const c2 = { x: t.x + (c1.x - t.x) * 0.35, y: t.y + (c1.y - t.y) * 0.35 };

  let length = 0;
  let prev = s;
  for (let i = 1; i <= 12; i++) {
    const k = i / 12;
    const u = 1 - k;
    const p = {
      x: u * u * u * s.x + 3 * u * u * k * c1.x + 3 * u * k * k * c2.x + k * k * k * t.x,
      y: u * u * u * s.y + 3 * u * u * k * c1.y + 3 * u * k * k * c2.y + k * k * k * t.y,
    };
    length += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  const r = (n: number) => Math.round(n * 10) / 10;
  return {
    d: `M ${r(s.x)} ${r(s.y)} C ${r(c1.x)} ${r(c1.y)}, ${r(c2.x)} ${r(c2.y)}, ${r(t.x)} ${r(t.y)}`,
    length,
  };
}

export const LinkEdge = memo(function LinkEdge({
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps<LinkEdgeType>) {
  const targetNode = useInternalNode(target);
  const anchorNode = useInternalNode(data?.anchorId ?? source);
  const alpha = (targetNode?.data as ParticleData | undefined)?.alpha ?? 1;

  const s = { x: sourceX, y: sourceY };
  const t = { x: targetX, y: targetY };
  const out =
    data?.anchorId && anchorNode
      ? { x: s.x - anchorNode.position.x, y: s.y - anchorNode.position.y }
      : { x: t.x - s.x, y: t.y - s.y };
  const { d, length } = linkPath(s, t, out);
  const active = !!data?.active;

  return (
    <g style={{ opacity: alpha }}>
      <path
        d={d}
        className={styles.link}
        style={{ stroke: active ? data?.ink : 'var(--edge)', strokeWidth: active ? 2.5 : 1.7 }}
      />
      {active && alpha > 0.95 && length > 30 && (
        <path
          d={d}
          className={styles.spark}
          style={
            {
              stroke: data?.spark,
              '--len': `${length}px`,
              strokeDasharray: `0.1 ${Math.ceil(length + 60)}`,
              animationDelay: `${data?.delay ?? 0}ms`,
            } as CSSProperties
          }
        />
      )}
    </g>
  );
});
