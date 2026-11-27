// Index de l'arbre Nucléus : noyau → projets → agents → sous-agents (profondeur libre).
// Fonctions pures, sans DOM : testées unitairement.
import type { Agent, Project, SpaceData } from '../../../../shared/types';

export const CORE_ID = 'core';

export type TreeNode =
  | { id: string; kind: 'project'; parentId: typeof CORE_ID; project: Project }
  | { id: string; kind: 'agent'; parentId: string; agent: Agent };

export interface TreeIndex {
  nodes: Map<string, TreeNode>;
  /** Enfants de chaque nœud (CORE_ID inclus), dans l'ordre d'affichage. */
  children: Map<string, string[]>;
}

const indexCache = new WeakMap<SpaceData, TreeIndex>();

export function buildTree(data: SpaceData): TreeIndex {
  const cached = indexCache.get(data);
  if (cached) return cached;

  const nodes = new Map<string, TreeNode>();
  const children = new Map<string, string[]>([[CORE_ID, []]]);
  const push = (parent: string, id: string) => {
    const list = children.get(parent);
    if (list) list.push(id);
    else children.set(parent, [id]);
  };

  const projects = [...data.projects].sort((a, b) => a.position - b.position);
  for (const project of projects) {
    nodes.set(project.id, { id: project.id, kind: 'project', parentId: CORE_ID, project });
    push(CORE_ID, project.id);
  }
  const agents = [...data.agents].sort((a, b) => a.position - b.position);
  for (const agent of agents) {
    const parentId = agent.parentId ?? agent.projectId;
    nodes.set(agent.id, { id: agent.id, kind: 'agent', parentId, agent });
  }
  // Second passage : un enfant peut apparaître avant son parent dans la liste.
  for (const agent of agents) {
    const parentId = agent.parentId ?? agent.projectId;
    if (nodes.has(parentId)) push(parentId, agent.id);
  }

  const index = { nodes, children };
  indexCache.set(data, index);
  return index;
}

export function childrenOf(tree: TreeIndex, id: string): string[] {
  return tree.children.get(id) ?? [];
}

/** Ancêtres du plus proche au plus lointain, CORE_ID compris. */
export function ancestorsOf(tree: TreeIndex, id: string): string[] {
  const out: string[] = [];
  let node = tree.nodes.get(id);
  while (node) {
    out.push(node.parentId);
    node = node.parentId === CORE_ID ? undefined : tree.nodes.get(node.parentId);
  }
  return out;
}

export function descendantsOf(tree: TreeIndex, id: string): string[] {
  const out: string[] = [];
  const walk = (parent: string) => {
    for (const child of childrenOf(tree, parent)) {
      out.push(child);
      walk(child);
    }
  };
  walk(id);
  return out;
}

export function projectIdOf(tree: TreeIndex, id: string): string | null {
  const node = tree.nodes.get(id);
  if (!node) return null;
  return node.kind === 'project' ? node.id : node.agent.projectId;
}

export function nameOf(tree: TreeIndex, id: string): string {
  const node = tree.nodes.get(id);
  if (!node) return '';
  return node.kind === 'project' ? node.project.name : node.agent.name;
}

export function isVisibleProject(node: TreeNode | undefined): boolean {
  return !!node && node.kind === 'project' && node.project.status === 'active';
}

/**
 * Branches dépliées après la sélection de `id` : seul le chemin vers le nœud reste ouvert,
 * plus le nœud lui-même (ou il se replie si `toggle` et qu'il était déjà ouvert).
 */
export function expandedAfterSelect(
  tree: TreeIndex,
  expanded: ReadonlySet<string>,
  id: string,
  toggle: boolean,
): Set<string> {
  const next = new Set<string>();
  if (id === CORE_ID || !tree.nodes.has(id)) return next;
  for (const ancestor of ancestorsOf(tree, id)) if (ancestor !== CORE_ID) next.add(ancestor);
  const descendants = descendantsOf(tree, id);
  for (const d of descendants) if (expanded.has(d)) next.add(d);
  const hasChildren = childrenOf(tree, id).length > 0;
  const open = hasChildren && (toggle ? !expanded.has(id) : true);
  if (open) next.add(id);
  else for (const d of descendants) next.delete(d);
  return next;
}
