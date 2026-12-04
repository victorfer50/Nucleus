// Cadrage de la caméra de l'espace :
// - rien de sélectionné : tout l'espace ;
// - un projet ou un agent sélectionné : la branche regardée, avec le noyau et tous les projets pour contexte,
//   tant que l'ensemble reste lisible ; sinon la branche seule ;
// - le haut (fil d'Ariane) et le bas (barre de zoom) de l'espace restent libres.
import type { FanLayout } from './fanLayout';
import { CORE_ID, childrenOf, type TreeIndex } from './tree';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

type Point = { x: number; y: number };

/** Zoom le plus fort d'un cadrage automatique : l'espace libéré par un panneau fermé grossit le schéma jusque-là. */
export const MAX_FOCUS_ZOOM = 1.3;
const MIN_FOCUS_ZOOM = 0.3;
const FOCUS_PADDING = 0.1;
/** Zoom sous lequel les noms des agents se masquent (classe `far` de l'espace). */
export const FAR_ZOOM = 0.7;
/** Bords de l'espace occupés par le fil d'Ariane (haut) et la barre de zoom (bas). */
export const FRAME_INSETS: Insets = { top: 64, right: 0, bottom: 72, left: 0 };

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

/** Contexte d'une sélection : le noyau et tous les projets affichés sur l'orbite. */
export function contextIds(layout: FanLayout): string[] {
  return [CORE_ID, ...[...layout.placements].filter(([, p]) => p.visible && p.depth === 1).map(([id]) => id)];
}

/**
 * Vue qui montre `rect` en entier dans la zone libre de l'espace (`width` × `height` moins `insets`),
 * centrée dans cette zone, sans dépasser MAX_FOCUS_ZOOM.
 */
export function viewportFor(
  rect: Rect,
  width: number,
  height: number,
  insets: Insets = FRAME_INSETS,
): Viewport {
  const w = Math.max(1, width - insets.left - insets.right);
  const h = Math.max(1, height - insets.top - insets.bottom);
  const fit = Math.min(w / (rect.width * (1 + FOCUS_PADDING)), h / (rect.height * (1 + FOCUS_PADDING)));
  const zoom = Math.min(MAX_FOCUS_ZOOM, Math.max(MIN_FOCUS_ZOOM, fit));
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return { x: insets.left + w / 2 - cx * zoom, y: insets.top + h / 2 - cy * zoom, zoom };
}

/**
 * Nœuds que la caméra cadre pour la sélection, d'après leurs positions finales (`at`).
 * Projet ou agent sélectionné : la branche regardée avec, pour contexte, le noyau et tous les projets ;
 * si ce contexte obligeait à descendre sous FAR_ZOOM (noms des agents masqués), la branche seule.
 */
export function frameIds(
  tree: TreeIndex,
  layout: FanLayout,
  selectedId: string,
  at: (id: string) => Point | undefined,
  width: number,
  height: number,
): string[] {
  const branch = focusIds(tree, layout, selectedId);
  if (pivotOf(tree, layout, selectedId) === CORE_ID) return branch;
  const all = [...new Set([...contextIds(layout), ...branch])];
  const points = (ids: string[]) => ids.flatMap((id) => at(id) ?? []);
  return viewportFor(rectAround(points(all)), width, height).zoom >= FAR_ZOOM ? all : branch;
}
