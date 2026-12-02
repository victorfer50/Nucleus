import { useMemo } from 'react';
import type { AgentType } from '../../../shared/types';
import { useSpace } from '../stores/space';

/** Type affiché si un agent porte un type introuvable (ne devrait pas arriver : la base l'interdit). */
export const UNKNOWN_AGENT_TYPE: AgentType = {
  id: '',
  name: 'Type inconnu',
  color: 'violet',
  icon: 'hex',
  tools: [],
  instructions: '',
  position: 0,
  agentCount: 0,
  createdAt: '',
  updatedAt: '',
};

const NO_TYPES: AgentType[] = [];

/** Types d'agent dans l'ordre de la liste (Réglages › Types d'agent). */
export function useAgentTypes(): AgentType[] {
  return useSpace((s) => s.data?.agentTypes ?? NO_TYPES);
}

/** Fonction de recherche d'un type par identifiant, avec repli sur un type neutre. */
export function typeLookup(types: readonly AgentType[]): (id: string) => AgentType {
  const byId = new Map(types.map((t) => [t.id, t]));
  return (id) => byId.get(id) ?? { ...UNKNOWN_AGENT_TYPE, id };
}

export function useTypeOf(): (id: string) => AgentType {
  const types = useAgentTypes();
  return useMemo(() => typeLookup(types), [types]);
}
