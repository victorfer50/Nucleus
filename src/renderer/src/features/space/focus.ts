import type { FanLayout } from './fanLayout';
import { CORE_ID, childrenOf, type TreeIndex } from './tree';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const LABEL_MARGIN_X = 120;
const LABEL_MARGIN_Y = 90;
const MIN_WIDTH = 560;
const MIN_HEIGHT = 440;

/**
 * Nœud « pivot » d'une sélection : la branche que l'on regarde.
 * C'est le nœud lui-même s'il a des enfants visibles, sinon son parent (on garde le contexte des frères).
 */
export function pivotOf(tree: TreeIndex, layout: FanLayout, selectedId: string): string {
  if (selectedId === CORE_ID || !tree.nodes.has(selectedId)) return CORE_ID;
  const node = tree.nodes.get(selectedId)!;
  if (node.kind === 'project') return selectedId;
  const hasVisibleChildren = childrenOf(tree, selectedId).some((c) => layout.placements.get(c)?.visible);
  return hasVisibleChildren ? selectedId : node.parentId;
}

/** Nœuds à garder dans le cadre : le pivot, son parent et ses enfants visibles ; tout l'espace pour le noyau. */
export function focusIds(tree: TreeIndex, layout: FanLayout, selectedId: string): string[] {
  const pivot = pivotOf(tree, layout, selectedId);
  if (pivot === CORE_ID) {
    return [CORE_ID, ...[...layout.placements].filter(([, p]) => p.visible).map(([id]) => id)];
  }
  const parent = tree.nodes.get(pivot)!.parentId;
  const children = childrenOf(tree, pivot).filter((c) => layout.placements.get(c)?.visible);
  return [pivot, parent, ...children];
}

/** Cadre autour de points, avec la place des étiquettes et une taille minimale (évite de trop zoomer). */
export function rectAround(points: { x: number; y: number }[]): Rect {
  if (points.length === 0)
    return { x: -MIN_WIDTH / 2, y: -MIN_HEIGHT / 2, width: MIN_WIDTH, height: MIN_HEIGHT };
  let x0 = Math.min(...points.map((p) => p.x)) - LABEL_MARGIN_X;
  let x1 = Math.max(...points.map((p) => p.x)) + LABEL_MARGIN_X;
  let y0 = Math.min(...points.map((p) => p.y)) - LABEL_MARGIN_Y;
  let y1 = Math.max(...points.map((p) => p.y)) + LABEL_MARGIN_Y;
  if (x1 - x0 < MIN_WIDTH) {
    const cx = (x0 + x1) / 2;
    x0 = cx - MIN_WIDTH / 2;
    x1 = cx + MIN_WIDTH / 2;
  }
  if (y1 - y0 < MIN_HEIGHT) {
    const cy = (y0 + y1) / 2;
    y0 = cy - MIN_HEIGHT / 2;
    y1 = cy + MIN_HEIGHT / 2;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
