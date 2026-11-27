import { DEFAULT_MODEL, type Effort } from '../../../../shared/catalog';
import { CORE_ID, ancestorsOf, type TreeIndex } from './tree';

export interface Inherited<T> {
  value: T;
  /** Nom de l'agent dont la valeur est héritée ; null si l'agent la définit lui-même. */
  from: string | null;
}

/**
 * Configuration effective d'un agent (décision D10) : un champ vide hérite du parent le plus proche
 * qui le définit ; à défaut, les valeurs par défaut de l'application.
 */
export function effectiveConfig(
  tree: TreeIndex,
  agentId: string,
): { model: Inherited<string>; effort: Inherited<Effort | null>; maxTokens: Inherited<number | null> } {
  const chain = [agentId, ...ancestorsOf(tree, agentId).filter((id) => id !== CORE_ID)];
  const agents = chain
    .map((id) => tree.nodes.get(id))
    .flatMap((n) => (n && n.kind === 'agent' ? [n.agent] : []));

  function resolve<T>(pick: (a: (typeof agents)[number]) => T | null, fallback: T): Inherited<T> {
    for (const [i, a] of agents.entries()) {
      const v = pick(a);
      if (v !== null) return { value: v, from: i === 0 ? null : a.name };
    }
    return { value: fallback, from: 'valeur par défaut' };
  }

  return {
    model: resolve((a) => a.config.model, DEFAULT_MODEL),
    effort: resolve<Effort | null>((a) => a.config.effort, null),
    maxTokens: resolve<number | null>((a) => a.config.maxTokens, null),
  };
}
