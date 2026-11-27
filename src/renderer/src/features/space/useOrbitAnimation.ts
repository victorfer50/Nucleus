import { useEffect, useRef, useState } from 'react';
import { rotatePoint, type FanLayout } from './fanLayout';
import { CORE_ID, childrenOf, type TreeIndex } from './tree';

export interface Frame {
  x: number;
  y: number;
  alpha: number;
}

export const ANIMATION_MS = 850;
const STAGGER_MS = 45;
/** Échelonnement plafonné : une grande fratrie apparaît vite. */
const MAX_STAGGER_MS = 300;

export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** Nœuds dans l'ordre parent → enfants : un parent est toujours traité avant ses enfants. */
function breadthFirst(tree: TreeIndex): string[] {
  const out: string[] = [];
  const queue = [...childrenOf(tree, CORE_ID)];
  while (queue.length) {
    const id = queue.shift()!;
    out.push(id);
    queue.push(...childrenOf(tree, id));
  }
  return out;
}

/**
 * Anime l'espace vers une nouvelle disposition :
 * - les positions sont interpolées dans le repère local, et la rotation de l'orbite à part :
 *   les projets suivent donc un arc autour du noyau ;
 * - une branche qui s'ouvre jaillit de son parent ; une branche qui se ferme y retourne en s'effaçant ;
 * - une animation interrompue repart de l'état affiché, sans à-coup.
 * Renvoie les positions à afficher (repère monde) et l'opacité de chaque particule.
 */
export function useOrbitAnimation(
  tree: TreeIndex | null,
  layout: FanLayout | null,
  rotation: number,
): Map<string, Frame> {
  const [frames, setFrames] = useState<Map<string, Frame>>(() => new Map());
  const shown = useRef<{ local: Map<string, Frame>; rotation: number }>({ local: new Map(), rotation });

  useEffect(() => {
    if (!tree || !layout) return;
    const from = new Map(shown.current.local);
    const fromRotation = shown.current.rotation;
    const to = new Map<string, Frame>();
    const delays = new Map<string, number>();

    for (const id of breadthFirst(tree)) {
      const p = layout.placements.get(id);
      if (!p) continue;
      if (p.visible) {
        to.set(id, { x: p.x, y: p.y, alpha: 1 });
        if (!from.has(id)) {
          const parentId = tree.nodes.get(id)?.parentId ?? CORE_ID;
          const origin =
            parentId === CORE_ID ? { x: 0, y: 0 } : (from.get(parentId) ?? to.get(parentId) ?? p);
          from.set(id, { x: origin.x, y: origin.y, alpha: 0 });
          delays.set(id, Math.min(p.order * STAGGER_MS, MAX_STAGGER_MS));
        }
      } else if ((from.get(id)?.alpha ?? 0) > 0) {
        // Branche qui se referme : retour vers l'ancêtre visible.
        to.set(id, { x: p.x, y: p.y, alpha: 0 });
      }
    }

    // Rien ne bouge (un nom ou une couleur a changé, par exemple) : pas d'animation à rejouer.
    const shownLocal = shown.current.local;
    const still =
      fromRotation === rotation &&
      to.size === shownLocal.size &&
      [...to].every(([id, t]) => {
        const f = shownLocal.get(id);
        return (
          !!f &&
          Math.abs(f.x - t.x) < 0.01 &&
          Math.abs(f.y - t.y) < 0.01 &&
          Math.abs(f.alpha - t.alpha) < 0.001
        );
      });
    if (still) return;

    const duration = prefersReducedMotion() ? 0 : ANIMATION_MS;
    const total = duration + Math.max(0, ...delays.values());
    const start = performance.now();
    let raf = 0;

    const step = (now: number) => {
      const elapsed = now - start;
      const done = duration === 0 || elapsed >= total;
      const rot = done ? rotation : lerp(fromRotation, rotation, easeOut(clamp01(elapsed / duration)));
      const local = new Map<string, Frame>();
      const world = new Map<string, Frame>();
      for (const [id, target] of to) {
        if (done && target.alpha === 0) continue;
        const f = from.get(id) ?? target;
        const k = done ? 1 : easeOut(clamp01((elapsed - (delays.get(id) ?? 0)) / duration));
        const frame = {
          x: lerp(f.x, target.x, k),
          y: lerp(f.y, target.y, k),
          alpha: lerp(f.alpha, target.alpha, k),
        };
        local.set(id, frame);
        const w = rotatePoint(frame.x, frame.y, rot);
        world.set(id, { x: w.x, y: w.y, alpha: frame.alpha });
      }
      shown.current = { local, rotation: rot };
      setFrames(world);
      if (!done) raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [tree, layout, rotation]);

  return frames;
}
