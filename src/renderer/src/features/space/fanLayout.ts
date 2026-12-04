// Disposition « en éventail » de l'espace Nucléus (repère local, avant rotation de l'orbite).
// - Les projets actifs sont en orbite autour du noyau.
// - Les enfants d'un nœud déplié s'ouvrent en éventail vers l'extérieur.
// - Deux frères voisins sont assez écartés pour que leurs étiquettes ne se chevauchent pas : la branche regardée
//   s'ouvre vers la droite de l'écran (rotation de l'orbite), donc des frères au-dessus l'un de l'autre peuvent
//   être proches, alors que des frères côte à côte doivent laisser la largeur de leurs étiquettes.
// - Quand les enfants sont trop nombreux pour un arc, ils se répartissent sur plusieurs anneaux.
// - Un projet déplié s'écarte du noyau (FOCUS_SHIFT) : ses agents ne frôlent plus les projets voisins.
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

export interface LevelConfig {
  /** Distance minimale au parent. */
  distance: number;
  /** Écart angulaire souhaité entre deux frères (degrés). */
  step: number;
  /** Ouverture maximale de l'éventail (degrés). */
  maxSpan: number;
  /** Espace minimal entre deux frères, mesuré entre leurs centres (px). */
  gap: number;
  /** Écart minimal entre deux anneaux quand il en faut plusieurs (px). */
  ringGap: number;
}

/** Encombrement d'une particule et de son étiquette à l'écran (px, marges comprises). */
export interface Footprint {
  width: number;
  height: number;
}

export interface FanSlot {
  /** Angle relatif à la direction de sortie du parent (radians). */
  angle: number;
  distance: number;
}

const LEVELS: LevelConfig[] = [
  // Distances ≥ largeur d'une étiquette : un parent et son enfant aligné ne se gênent pas.
  { distance: 190, step: 36, maxSpan: 196, gap: 88, ringGap: 100 }, // projet → agents
  { distance: 185, step: 34, maxSpan: 176, gap: 80, ringGap: 92 }, // agent → sous-agents
  { distance: 175, step: 34, maxSpan: 168, gap: 72, ringGap: 84 }, // niveaux suivants
];

/**
 * Distance ajoutée entre le noyau et un projet déplié : amené à droite par la rotation de l'orbite, il s'éloigne
 * des projets voisins, et son éventail d'agents (qui s'ouvre jusqu'en arrière, vers le noyau) avec lui.
 */
export const FOCUS_SHIFT = 150;

/** Un anneau unique tant que le rayon nécessaire reste raisonnable. */
const MAX_SINGLE_RING_FACTOR = 1.7;

// Étiquettes (Space.module.css, .label) : Inter 12,5 px semi-gras pour un agent, 12 px pour un sous-agent,
// 7 px de marge intérieure de chaque côté, 170 px au plus, 7 px sous la particule.
/** Diamètre des particules selon la profondeur : projet, agent, sous-agent, niveaux suivants. */
export const PARTICLE_SIZES = [62, 46, 36, 30] as const;
const LABEL_MAX_WIDTH = 170;
const LABEL_PADDING = 14;
const LABEL_GAP = 7;
/** Marges ajoutées autour de chaque encombrement (px). */
const MARGIN_X = 12;
const MARGIN_Y = 8;

const toRad = (deg: number) => (deg * Math.PI) / 180;

export function particleSize(depth: number): number {
  return PARTICLE_SIZES[Math.min(depth, PARTICLE_SIZES.length) - 1]!;
}

/** Encombrement estimé d'une particule de profondeur `depth` (2 = agent) et de son étiquette. */
export function footprint(label: string, depth: number): Footprint {
  const size = particleSize(depth);
  const deep = depth >= 3;
  const charWidth = deep ? 6.6 : 7.2;
  const lineHeight = deep ? 19.5 : 20;
  const labelWidth = Math.min(LABEL_MAX_WIDTH, LABEL_PADDING + label.trim().length * charWidth);
  return {
    width: Math.max(size, labelWidth) + MARGIN_X,
    height: size + LABEL_GAP + lineHeight + MARGIN_Y,
  };
}

export function orbitRadiusFor(projectCount: number): number {
  return Math.max(200, (150 * projectCount) / (2 * Math.PI));
}

/**
 * Corde minimale entre deux voisins d'un arc dont le milieu est à l'angle `mid` (0 = droite de l'écran) :
 * la corde est perpendiculaire au rayon du milieu, donc ses composantes horizontale et verticale valent
 * corde × |sin mid| et corde × |cos mid|. Les encombrements ne se chevauchent pas si l'une d'elles suffit.
 */
function chordNeeded(a: Footprint, b: Footprint, mid: number, gap: number): number {
  const width = (a.width + b.width) / 2;
  const height = Math.max(a.height, b.height);
  const s = Math.abs(Math.sin(mid));
  const c = Math.abs(Math.cos(mid));
  return Math.max(gap, Math.min(s > 1e-9 ? width / s : Infinity, c > 1e-9 ? height / c : Infinity));
}

/** Écart angulaire minimal entre deux voisins, le premier étant à l'angle `from`, sur un arc de rayon `radius`. */
function stepAfter(
  a: Footprint,
  b: Footprint,
  from: number,
  radius: number,
  minStep: number,
  gap: number,
): number {
  const angleFor = (chord: number) => (chord >= 2 * radius ? Math.PI : 2 * Math.asin(chord / (2 * radius)));
  // Le milieu dépend de l'écart cherché : quelques itérations suffisent, puis une vérification par petits pas.
  let step = minStep;
  for (let i = 0; i < 4; i++) step = Math.max(minStep, angleFor(chordNeeded(a, b, from + step / 2, gap)));
  for (let i = 0; i < 90 && 2 * radius * Math.sin(step / 2) < chordNeeded(a, b, from + step / 2, gap); i++)
    step += toRad(1);
  return step;
}

/** Angles de frères sur un arc de rayon `radius`, chacun au plus près de son voisin, centrés sur 0. */
function arcAngles(
  items: readonly Footprint[],
  radius: number,
  minStep: number,
  gap: number,
): { angles: number[]; span: number } {
  let start = (-(items.length - 1) * minStep) / 2;
  let angles: number[] = [];
  let span = 0;
  for (let pass = 0; pass < 8; pass++) {
    angles = [start];
    for (let i = 1; i < items.length; i++) {
      const previous = angles[i - 1]!;
      const step = stepAfter(items[i - 1]!, items[i]!, previous, radius, minStep, gap);
      angles.push(previous + step);
      if (previous + step - start > 2 * Math.PI) return { angles, span: Infinity };
    }
    span = angles[angles.length - 1]! - start;
    const centered = -span / 2;
    if (Math.abs(centered - start) < 1e-4) break;
    start = centered;
  }
  return { angles, span };
}

/**
 * Angles des frères sur un arc de rayon `radius`, ou null s'ils n'y tiennent pas : l'écart souhaité si
 * possible, sinon le plus grand écart qui tient dans l'ouverture maximale.
 */
function fitArc(items: readonly Footprint[], radius: number, level: LevelConfig): number[] | null {
  const maxSpan = toRad(level.maxSpan);
  const step = toRad(level.step);
  const loose = arcAngles(items, radius, step, level.gap);
  if (loose.span <= maxSpan) return loose.angles;
  const tight = arcAngles(items, radius, 0, level.gap);
  if (tight.span > maxSpan) return null;
  let best = tight.angles;
  let low = 0;
  let high = step;
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2;
    const candidate = arcAngles(items, radius, middle, level.gap);
    if (candidate.span <= maxSpan) {
      best = candidate.angles;
      low = middle;
    } else high = middle;
  }
  return best;
}

/** Positions relatives (angle, distance) de frères dans un éventail centré sur 0. */
export function fanSlots(items: readonly Footprint[], level: LevelConfig): FanSlot[] {
  if (items.length === 0) return [];
  if (items.length === 1) return [{ angle: 0, distance: level.distance }];
  const on = (angles: number[], distance: number) => angles.map((angle) => ({ angle, distance }));

  const near = fitArc(items, level.distance, level);
  if (near) return on(near, level.distance);

  // Un seul anneau, plus loin : le plus petit rayon qui contient tous les frères.
  const farthest = level.distance * MAX_SINGLE_RING_FACTOR;
  const far = fitArc(items, farthest, level);
  if (far) {
    let low = level.distance;
    let high = farthest;
    let best = far;
    for (let i = 0; i < 14; i++) {
      const middle = (low + high) / 2;
      const candidate = fitArc(items, middle, level);
      if (candidate) {
        best = candidate;
        high = middle;
      } else low = middle;
    }
    return on(best, high);
  }

  // Plusieurs anneaux sur l'ouverture maximale : chaque anneau prend ce que son arc peut contenir. Deux anneaux
  // sont séparés d'au moins une largeur d'étiquette : face à face au centre de l'éventail, ils ne se gênent pas.
  const widest = Math.max(...items.map((item) => item.width));
  const ringGap = Math.max(level.ringGap, widest);
  const maxSpan = toRad(level.maxSpan);
  const slots: FanSlot[] = [];
  let index = 0;
  for (let distance = level.distance; index < items.length; distance += ringGap) {
    let low = 1;
    let high = items.length - index;
    while (low < high) {
      const count = Math.ceil((low + high) / 2);
      if (arcAngles(items.slice(index, index + count), distance, 0, level.gap).span <= maxSpan) low = count;
      else high = count - 1;
    }
    const ring = items.slice(index, index + low);
    slots.push(
      ...on(fitArc(ring, distance, level) ?? arcAngles(ring, distance, 0, level.gap).angles, distance),
    );
    index += low;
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
    const radius = orbitRadius + (expanded.has(id) ? FOCUS_SHIFT : 0);
    projectAngles.set(id, deg);
    placements.set(id, {
      x: radius * Math.cos(a),
      y: radius * Math.sin(a),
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

  const labelOf = (id: string) => {
    const node = tree.nodes.get(id);
    return node?.kind === 'agent' ? node.agent.name : node?.kind === 'project' ? node.project.name : '';
  };

  const place = (id: string, depth: number) => {
    const parent = placements.get(id)!;
    const kids = childrenOf(tree, id);
    const open = parent.visible && expanded.has(id);
    const slots = open
      ? fanSlots(
          kids.map((kid) => footprint(labelOf(kid), depth + 1)),
          LEVELS[Math.min(depth, LEVELS.length) - 1]!,
        )
      : [];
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
