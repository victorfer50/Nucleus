import { describe, expect, it } from 'vitest';
import type { Agent, Project, SpaceData } from '../../src/shared/types';
import {
  FOCUS_SHIFT,
  computeFanLayout,
  fanSlots,
  footprint,
  rotatePoint,
  rotationToFocus,
  type FanLayout,
} from '../../src/renderer/src/features/space/fanLayout';
import {
  FAR_ZOOM,
  FRAME_INSETS,
  MAX_FOCUS_ZOOM,
  focusIds,
  frameIds,
  rectAround,
  viewportFor,
} from '../../src/renderer/src/features/space/focus';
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
    folderPath: null,
    createdAt: T,
    updatedAt: T,
  };
}

function agent(id: string, projectId: string, parentId: string | null, position = 0, kind = 'dev'): Agent {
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
    agentTypes: [],
  };
}

function bigProject(children: number, names: (i: number) => string = (i) => `a${i}`): SpaceData {
  return {
    projects: [project('p1', 0), project('p2', 1), project('p3', 2), project('p4', 3)],
    agents: Array.from({ length: children }, (_, i) => ({
      ...agent(`a${i}`, 'p1', null, i),
      name: names(i),
    })),
    agentTypes: [],
  };
}

/** Noms d'agents réalistes, longs et courts mêlés. */
const NAMES = [
  'Agent Développement',
  'Agent Code Review',
  'Agent Architecture',
  'Agent Documentation',
  'Agent Évolutions',
  'Développement API',
  'Tests automatisés',
  'Documentation technique',
  'Revue de code',
  'Sécurité de l’API',
  'Base de données',
  'Interface utilisateur et accessibilité',
  'QA',
  'Déploiement',
];

/**
 * Paires d'enfants de `parentId` dont les étiquettes se chevauchent à l'écran, une fois l'orbite tournée comme
 * à la sélection (la branche regardée s'ouvre vers la droite).
 */
function overlaps(tree: ReturnType<typeof buildTree>, layout: FanLayout, parentId: string): string[] {
  const parent = layout.placements.get(parentId)!;
  const rotation = rotationToFocus(0, (parent.out * 180) / Math.PI);
  const kids = childrenOf(tree, parentId).map((id) => {
    const p = layout.placements.get(id)!;
    const node = tree.nodes.get(id)!;
    const name = node.kind === 'agent' ? node.agent.name : '';
    return { id, ...rotatePoint(p.x, p.y, rotation), box: footprint(name, p.depth) };
  });
  const found: string[] = [];
  for (let i = 0; i < kids.length; i++)
    for (let j = i + 1; j < kids.length; j++) {
      const a = kids[i]!;
      const b = kids[j]!;
      const apartX = Math.abs(a.x - b.x) >= (a.box.width + b.box.width) / 2 - 0.5;
      const apartY = Math.abs(a.y - b.y) >= Math.max(a.box.height, b.box.height) - 0.5;
      if (!apartX && !apartY) found.push(`${a.id}/${b.id}`);
    }
  return found;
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

  it('écarte du noyau le projet déplié, puis le remet sur l’orbite', () => {
    const tree = buildTree(sample());
    const open = computeFanLayout(tree, expandedAfterSelect(tree, new Set(), 'p1', false));
    const p1 = open.placements.get('p1')!;
    const p2 = open.placements.get('p2')!;
    expect(Math.hypot(p1.x, p1.y)).toBeCloseTo(open.orbitRadius + FOCUS_SHIFT);
    expect(Math.hypot(p2.x, p2.y)).toBeCloseTo(open.orbitRadius);
    // Ses agents suivent : la même distance au projet qu'avant l'écart.
    const a1 = open.placements.get('a1')!;
    expect(Math.hypot(a1.x - p1.x, a1.y - p1.y)).toBeCloseTo(190);
    const closed = computeFanLayout(tree, new Set());
    const back = closed.placements.get('p1')!;
    expect(Math.hypot(back.x, back.y)).toBeCloseTo(closed.orbitRadius);
  });

  it('les agents du projet ouvert ne frôlent plus les projets voisins (cinq projets, huit agents)', () => {
    const data: SpaceData = {
      projects: ['p1', 'p2', 'p3', 'p4', 'p5'].map((id, i) => project(id, i)),
      agents: NAMES.slice(0, 8).map((name, i) => ({ ...agent(`a${i}`, 'p1', null, i), name })),
      agentTypes: [],
    };
    const tree = buildTree(data);
    const layout = computeFanLayout(tree, new Set(['p1']));
    const agents = childrenOf(tree, 'p1').map((id) => layout.placements.get(id)!);
    const neighbours = ['p2', 'p5'].map((id) => layout.placements.get(id)!);
    // Une étiquette d'agent (170 px au plus) et celle d'un projet tiennent côte à côte.
    for (const a of agents)
      for (const n of neighbours) expect(Math.hypot(a.x - n.x, a.y - n.y)).toBeGreaterThan(200);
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

  it('répartit un grand nombre de frères sur plusieurs anneaux, écartés d’une largeur d’étiquette', () => {
    const level = { distance: 172, step: 36, maxSpan: 196, gap: 88, ringGap: 96 };
    const items = Array.from({ length: 60 }, (_, i) => footprint(NAMES[i % NAMES.length]!, 2));
    const slots = fanSlots(items, level);
    const rings = [...new Set(slots.map((s) => Math.round(s.distance)))].sort((a, b) => a - b);
    expect(slots).toHaveLength(60);
    expect(rings.length).toBeGreaterThan(1);
    const widest = Math.max(...items.map((item) => item.width));
    for (let i = 1; i < rings.length; i++)
      expect(rings[i]! - rings[i - 1]!).toBeGreaterThanOrEqual(widest - 1);
  });

  it('estime l’encombrement d’une particule et de son étiquette, bornée à 170 px', () => {
    const short = footprint('QA', 2);
    const long = footprint('Interface utilisateur et accessibilité', 2);
    expect(short.width).toBeLessThan(long.width);
    expect(long.width).toBe(170 + 12);
    expect(footprint('QA', 3).height).toBeLessThan(short.height);
  });

  it('garde l’écart habituel quand les frères sont peu nombreux', () => {
    const level = { distance: 190, step: 36, maxSpan: 196, gap: 88, ringGap: 100 };
    const slots = fanSlots(
      ['Front', 'Back', 'Tests'].map((n) => footprint(n, 2)),
      level,
    );
    expect(slots.map((s) => Math.round((s.angle * 180) / Math.PI))).toEqual([-36, 0, 36]);
    expect(slots.every((s) => s.distance === 190)).toBe(true);
  });

  it.each([2, 5, 8, 10, 12, 14])(
    'n’empile pas les étiquettes de %i agents d’un projet sélectionné',
    (count) => {
      const tree = buildTree(bigProject(count, (i) => NAMES[i % NAMES.length]!));
      const layout = computeFanLayout(tree, new Set(['p1']));
      expect(overlaps(tree, layout, 'p1')).toEqual([]);
    },
  );

  it('n’empile pas non plus les étiquettes des sous-agents d’un agent sélectionné', () => {
    const data = bigProject(3, (i) => NAMES[i]!);
    data.agents.push(...NAMES.slice(0, 9).map((name, i) => ({ ...agent(`s${i}`, 'p1', 'a1', i), name })));
    const tree = buildTree(data);
    const layout = computeFanLayout(tree, expandedAfterSelect(tree, new Set(), 'a1', false));
    expect(childrenOf(tree, 'a1')).toHaveLength(9);
    expect(overlaps(tree, layout, 'a1')).toEqual([]);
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

describe('cadrage de la caméra', () => {
  /** Cinq projets, huit agents dans p1 ; p1 déplié et tourné face à l'utilisateur, comme dans l'espace. */
  function selectedP1() {
    const data: SpaceData = {
      projects: ['p1', 'p2', 'p3', 'p4', 'p5'].map((id, i) => project(id, i)),
      agents: NAMES.slice(0, 8).map((name, i) => ({ ...agent(`a${i}`, 'p1', null, i), name })),
      agentTypes: [],
    };
    const tree = buildTree(data);
    const layout = computeFanLayout(tree, new Set(['p1']));
    const rotation = rotationToFocus(0, layout.projectAngles.get('p1')!);
    const at = (id: string) => {
      if (id === CORE_ID) return { x: 0, y: 0 };
      const p = layout.placements.get(id);
      return p && rotatePoint(p.x, p.y, rotation);
    };
    return { tree, layout, at };
  }

  it('projet sélectionné : le noyau, tous les projets et ses agents, sans perdre en zoom', () => {
    const { tree, layout, at } = selectedP1();
    // Espace d'une fenêtre plein écran, panneaux ouverts (capture de l'utilisateur).
    const ids = frameIds(tree, layout, 'p1', at, 1265, 1085);
    expect(ids).toEqual(expect.arrayContaining([CORE_ID, 'p1', 'p2', 'p3', 'p4', 'p5', 'a0', 'a7']));
    const rect = rectAround(ids.map((id) => at(id)!));
    const view = viewportFor(rect, 1265, 1085);
    // Pas moins grand qu'avant, quand seule la branche était cadrée (zoom plafonné à 110 %).
    expect(view.zoom).toBeGreaterThanOrEqual(1.1);
    // Toutes les bulles tiennent dans la zone libre, entre le fil d'Ariane et la barre de zoom.
    for (const id of ids) {
      const p = at(id)!;
      const x = p.x * view.zoom + view.x;
      const y = p.y * view.zoom + view.y;
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(1265);
      expect(y).toBeGreaterThan(FRAME_INSETS.top);
      expect(y).toBeLessThan(1085 - FRAME_INSETS.bottom);
    }
    // Panneaux fermés : la place gagnée grossit le schéma, sans dépasser le plafond.
    const wide = viewportFor(rect, 1920, 1085);
    expect(wide.zoom).toBeGreaterThan(view.zoom);
    expect(wide.zoom).toBeLessThanOrEqual(MAX_FOCUS_ZOOM);
  });

  it('espace trop étroit pour l’ensemble : la branche seule, pour garder les noms lisibles', () => {
    const { tree, layout, at } = selectedP1();
    const ids = frameIds(tree, layout, 'p1', at, 520, 420);
    expect(ids).toEqual(focusIds(tree, layout, 'p1'));
    expect(ids).not.toContain('p3');
    // Avec l'ensemble, le zoom serait passé sous le seuil où les noms des agents se masquent.
    const all = frameIds(tree, layout, 'p1', at, 1265, 1085);
    expect(viewportFor(rectAround(all.map((id) => at(id)!)), 520, 420).zoom).toBeLessThan(FAR_ZOOM);
  });

  it('rien de sélectionné : tout l’espace, comme avant', () => {
    const { tree, layout, at } = selectedP1();
    expect(frameIds(tree, layout, CORE_ID, at, 1265, 1085)).toEqual(focusIds(tree, layout, CORE_ID));
  });

  it('centre le cadre dans la zone libre, entre le fil d’Ariane et la barre de zoom', () => {
    const view = viewportFor({ x: -100, y: -50, width: 200, height: 100 }, 1000, 800);
    expect(view.zoom).toBe(MAX_FOCUS_ZOOM);
    expect(view.x).toBeCloseTo(500);
    expect(view.y).toBeCloseTo(FRAME_INSETS.top + (800 - FRAME_INSETS.top - FRAME_INSETS.bottom) / 2);
    // Plus de place (panneau fermé) : le même cadre se recentre au milieu de la nouvelle largeur.
    expect(viewportFor({ x: -100, y: -50, width: 200, height: 100 }, 1400, 800).x).toBeCloseTo(700);
  });
});
