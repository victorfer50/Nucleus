// Disposition « en éventail » de l'espace Nucléus (repère local, avant rotation de l'orbite).
// - Les projets actifs sont en orbite autour du noyau.
// - Les enfants d'un nœud déplié s'ouvrent en éventail vers l'extérieur.
// - Quand les enfants sont trop nombreux pour un arc, ils se répartissent sur plusieurs anneaux.
// - Un nœud masqué est placé sur son ancêtre visible le plus proche (point de départ des animations).
import { CORE_ID, childrenOf, isVisibleProject, type TreeIndex } from './tree';

export interface NodePlacement {
  x: number;
  y: number;
  visible: boolean;
  /** 1 = projet, 2 = agent, 3+ = sous-agents. */
  depth: number;
  /** Direction de sortie (radians) : vers où s'ouvrent ses propres enfants. */
  out: number;
  /** Rang parmi ses frères (utilisé pour échelonner les animations). */
  order: number;
}

export interface FanLayout {
  placements: Map<string, NodePlacement>;
  /** Angle (degrés) de chaque projet actif sur l'orbite. */
  projectAngles: Map<string, number>;
  orbitRadius: number;
}

interface LevelConfig {
  /** Distance minimale au parent. */
  distance: number;
  /** Écart angulaire souhaité entre deux frères (degrés). */
  step: number;
  /** Ouverture maximale de l'éventail (degrés). */
  maxSpan: number;
  /** Espace minimal entre deux frères, mesuré sur l'arc (px). */
  gap: number;
  /** Écart entre deux anneaux quand il en faut plusieurs (px). */
  ringGap: number;
}

const LEVELS: LevelConfig[] = [
  // Distances ≥ largeur d'une étiquette : un parent et son enfant aligné ne se gênent pas.
  { distance: 190, step: 36, maxSpan: 196, gap: 88, ringGap: 100 }, // projet → agents
  { distance: 185, step: 34, maxSpan: 176, gap: 80, ringGap: 92 }, // agent → sous-agents
  { distance: 175, step: 34, maxSpan: 168, gap: 72, ringGap: 84 }, // niveaux suivants
];

/** Un anneau unique tant que le rayon nécessaire reste raisonnable. */
const MAX_SINGLE_RING_FACTOR = 1.7;

const toRad = (deg: number) => (deg * Math.PI) / 180;

export function orbitRadiusFor(projectCount: number): number {
  return Math.max(200, (150 * projectCount) / (2 * Math.PI));
}

/** Positions relatives (angle, distance) de `count` frères dans un éventail centré sur 0. */
export function fanSlots(count: number, level: LevelConfig): { angle: number; distance: number }[] {
  if (count === 0) return [];
  if (count === 1) return [{ angle: 0, distance: level.distance }];

  const span = toRad(Math.min(level.maxSpan, (count - 1) * level.step));
  const needed = (level.gap * (count - 1)) / span;
  if (needed <= level.distance * MAX_SINGLE_RING_FACTOR) {
    const distance = Math.max(level.distance, needed);
    return Array.from({ length: count }, (_, i) => ({
      angle: -span / 2 + (i * span) / (count - 1),
      distance,
    }));
  }

  // Plusieurs anneaux sur l'ouverture maximale : chaque anneau prend ce que son arc peut contenir.
  const fullSpan = toRad(level.maxSpan);
  const slots: { angle: number; distance: number }[] = [];
  let remaining = count;
  let ring = 0;
  while (remaining > 0) {
    const distance = level.distance + ring * level.ringGap;
    const capacity = Math.max(1, Math.floor((fullSpan * distance) / level.gap) + 1);
    const n = Math.min(capacity, remaining);
    const ringSpan = n > 1 ? Math.min(fullSpan, ((n - 1) * level.gap) / distance) : 0;
    for (let i = 0; i < n; i++) {
      slots.push({ angle: n > 1 ? -ringSpan / 2 + (i * ringSpan) / (n - 1) : 0, distance });
    }
    remaining -= n;
    ring++;
  }
  return slots;
}

export function computeFanLayout(tree: TreeIndex, expanded: ReadonlySet<string>): FanLayout {
  const placements = new Map<string, NodePlacement>();
  const projectAngles = new Map<string, number>();

  const projects = childrenOf(tree, CORE_ID);
  const active = projects.filter((id) => isVisibleProject(tree.nodes.get(id)));
  const orbitRadius = orbitRadiusFor(active.length);
  const offset = active.length ? -90 - 180 / active.length : 0;

  active.forEach((id, i) => {
    const deg = offset + (i * 360) / active.length;
    const a = toRad(deg);
    projectAngles.set(id, deg);
    placements.set(id, {
      x: orbitRadius * Math.cos(a),
      y: orbitRadius * Math.sin(a),
      visible: true,
      depth: 1,
      out: a,
      order: i,
    });
  });
  // Projets archivés : cachés dans le noyau.
  projects.forEach((id, i) => {
    if (!placements.has(id)) placements.set(id, { x: 0, y: 0, visible: false, depth: 1, out: 0, order: i });
  });

  const place = (id: string, depth: number) => {
    const parent = placements.get(id)!;
    const kids = childrenOf(tree, id);
    const open = parent.visible && expanded.has(id);
    const slots = open ? fanSlots(kids.length, LEVELS[Math.min(depth, LEVELS.length) - 1]!) : [];
    kids.forEach((kid, i) => {
      const slot = slots[i];
      if (slot) {
        const a = parent.out + slot.angle;
        placements.set(kid, {
          x: parent.x + slot.distance * Math.cos(a),
          y: parent.y + slot.distance * Math.sin(a),
          visible: true,
          depth: depth + 1,
          out: a,
          order: i,
        });
      } else {
        placements.set(kid, {
          x: parent.x,
          y: parent.y,
          visible: false,
          depth: depth + 1,
          out: parent.out,
          order: i,
        });
      }
      place(kid, depth + 1);
    });
  };
  projects.forEach((id) => place(id, 1));

  return { placements, projectAngles, orbitRadius };
}

/** Rotation de l'orbite (degrés) qui amène le projet à droite (angle 0), par le plus court chemin. */
export function rotationToFocus(currentRotation: number, projectAngle: number): number {
  const target = -projectAngle;
  const delta = ((((target - currentRotation) % 360) + 540) % 360) - 180;
  return currentRotation + delta;
}

export function rotatePoint(x: number, y: number, degrees: number): { x: number; y: number } {
  const a = toRad(degrees);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: x * c - y * s, y: x * s + y * c };
}
