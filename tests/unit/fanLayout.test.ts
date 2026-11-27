import { describe, expect, it } from 'vitest';
import type { AgentKind } from '../../src/shared/catalog';
import type { Agent, Project, SpaceData } from '../../src/shared/types';
import {
  computeFanLayout,
  fanSlots,
  rotatePoint,
  rotationToFocus,
} from '../../src/renderer/src/features/space/fanLayout';
import {
  CORE_ID,
  ancestorsOf,
  buildTree,
  childrenOf,
  descendantsOf,
  expandedAfterSelect,
} from '../../src/renderer/src/features/space/tree';

const T = '2026-11-26T10:00:00.000Z';

function project(id: string, position: number, status: Project['status'] = 'active'): Project {
  return {
    id,
    name: id,
    description: '',
    color: 'violet',
    icon: 'atom',
    status,
    position,
    createdAt: T,
    updatedAt: T,
  };
}

function agent(
  id: string,
  projectId: string,
  parentId: string | null,
  position = 0,
  kind: AgentKind = 'dev',
): Agent {
  return {
    id,
    projectId,
    parentId,
    name: id,
    description: '',
    role: '',
    kind,
    status: 'active',
    position,
    createdAt: T,
    updatedAt: T,
    config: {
      provider: 'anthropic',
      model: null,
      systemPrompt: '',
      effort: null,
      maxTokens: null,
      permissionMode: 'ask',
      tools: [],
    },
  };
}

/** p1 : a1 (a11, a12 (a121)), a2 · p2 : b1 · p3 (archivé) : c1 */
function sample(): SpaceData {
  return {
    projects: [project('p1', 0), project('p2', 1), project('p3', 2, 'archived')],
    agents: [
      agent('a121', 'p1', 'a12'),
      agent('a1', 'p1', null, 0),
      agent('a2', 'p1', null, 1),
      agent('a11', 'p1', 'a1', 0),
      agent('a12', 'p1', 'a1', 1),
      agent('b1', 'p2', null),
      agent('c1', 'p3', null),
    ],
  };
}

function bigProject(children: number): SpaceData {
  return {
    projects: [project('p1', 0), project('p2', 1), project('p3', 2), project('p4', 3)],
    agents: Array.from({ length: children }, (_, i) => agent(`a${i}`, 'p1', null, i)),
  };
}

function minDistance(points: { x: number; y: number }[]): number {
  let min = Infinity;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++)
      min = Math.min(min, Math.hypot(points[i]!.x - points[j]!.x, points[i]!.y - points[j]!.y));
  return min;
}

describe('arbre', () => {
  const tree = buildTree(sample());

  it('relie projets, agents et sous-agents, même si un enfant précède son parent', () => {
    expect(childrenOf(tree, CORE_ID)).toEqual(['p1', 'p2', 'p3']);
    expect(childrenOf(tree, 'p1')).toEqual(['a1', 'a2']);
    expect(childrenOf(tree, 'a12')).toEqual(['a121']);
    expect(ancestorsOf(tree, 'a121')).toEqual(['a12', 'a1', 'p1', CORE_ID]);
    expect(descendantsOf(tree, 'a1')).toEqual(['a11', 'a12', 'a121']);
  });

  it('ne garde ouvert que le chemin vers la sélection', () => {
    const opened = expandedAfterSelect(tree, new Set(), 'a12', false);
    expect([...opened].sort()).toEqual(['a1', 'a12', 'p1']);
    // Sélectionner un autre projet referme la branche précédente.
    expect([...expandedAfterSelect(tree, opened, 'p2', false)]).toEqual(['p2']);
    // Re-cliquer sur un nœud ouvert le replie avec sa descendance.
    expect([...expandedAfterSelect(tree, opened, 'a1', true)].sort()).toEqual(['p1']);
    expect([...expandedAfterSelect(tree, opened, CORE_ID, false)]).toEqual([]);
  });
});

describe('disposition en éventail', () => {
  it('place les projets actifs en orbite et cache les projets archivés dans le noyau', () => {
    const layout = computeFanLayout(buildTree(sample()), new Set());
    const p1 = layout.placements.get('p1')!;
    const p3 = layout.placements.get('p3')!;
    expect(Math.hypot(p1.x, p1.y)).toBeCloseTo(layout.orbitRadius);
    expect(p3).toMatchObject({ x: 0, y: 0, visible: false });
    expect([...layout.projectAngles.keys()]).toEqual(['p1', 'p2']);
  });

  it('cache les enfants d’une branche repliée sur leur parent', () => {
    const layout = computeFanLayout(buildTree(sample()), new Set());
    const p1 = layout.placements.get('p1')!;
    for (const id of ['a1', 'a2', 'a11', 'a121']) {
      expect(layout.placements.get(id)).toMatchObject({ x: p1.x, y: p1.y, visible: false });
    }
  });

  it('ouvre les enfants vers l’extérieur, plus loin que leur parent', () => {
    const tree = buildTree(sample());
    const layout = computeFanLayout(tree, expandedAfterSelect(tree, new Set(), 'a12', false));
    const p1 = layout.placements.get('p1')!;
    const a1 = layout.placements.get('a1')!;
    const a12 = layout.placements.get('a12')!;
    const a121 = layout.placements.get('a121')!;
    expect([a1.visible, a12.visible, a121.visible]).toEqual([true, true, true]);
    expect(layout.placements.get('b1')!.visible).toBe(false);
    expect(Math.hypot(a1.x, a1.y)).toBeGreaterThan(Math.hypot(p1.x, p1.y));
    expect(Math.hypot(a12.x - p1.x, a12.y - p1.y)).toBeGreaterThan(Math.hypot(a1.x - p1.x, a1.y - p1.y));
    expect(a121.depth).toBe(4);
  });

  it.each([3, 8, 15, 40, 120])('espace correctement %i frères', (count) => {
    const tree = buildTree(bigProject(count));
    const layout = computeFanLayout(tree, new Set(['p1']));
    const visible = [...layout.placements.values()].filter((p) => p.visible);
    expect(visible).toHaveLength(4 + count);
    // Les particules d'agents font 46 px : aucune ne doit en chevaucher une autre.
    expect(minDistance(visible)).toBeGreaterThan(56);
  });

  it('répartit un grand nombre de frères sur plusieurs anneaux', () => {
    const level = { distance: 172, step: 36, maxSpan: 196, gap: 88, ringGap: 96 };
    const slots = fanSlots(60, level);
    const rings = new Set(slots.map((s) => Math.round(s.distance)));
    expect(slots).toHaveLength(60);
    expect(rings.size).toBeGreaterThan(1);
  });
});

describe('rotation de l’orbite', () => {
  it('amène le projet à droite par le chemin le plus court', () => {
    expect(rotationToFocus(0, -135)).toBe(135);
    // De 135° vers −135° : +90° plutôt que −270°.
    expect(rotationToFocus(135, 135)).toBe(225);
    expect(rotationToFocus(0, 170)).toBe(-170);
    expect(rotationToFocus(350, -10)).toBe(370);
  });

  it('fait tourner un point autour du noyau', () => {
    const p = rotatePoint(100, 0, 90);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(100);
  });
});
