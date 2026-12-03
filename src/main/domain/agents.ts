// Règles métier des agents et sous-agents : hiérarchie libre dans un projet, héritage de configuration,
// déplacement sans cycle, suppression d'une branche qui conserve ses conversations.
import { ROOT_AGENT_DEFAULTS, type Effort } from '../../shared/catalog';
import type {
  Agent,
  AgentConfigPatch,
  AgentPatch,
  AgentTeamInput,
  NewAgent,
  PlannedAgent,
  RemovalImpact,
} from '../../shared/types';
import type { Db } from '../db/connection';
import { UserError } from '../errors';
import {
  branchIds,
  countConversationsOf,
  deleteAgentRow,
  findAgent,
  insertAgent,
  nextAgentPosition,
  setAgentParent,
  snapshotAgentNames,
  updateAgentConfig,
  updateAgentRow,
} from '../db/repositories/agents';
import { getAgentType } from './agentTypes';
import { NotFoundError, getProject } from './projects';

export class HierarchyError extends UserError {}

/** Instructions système proposées à la création ; l'utilisateur les modifie ensuite librement. */
export function defaultSystemPrompt(agentName: string, projectName: string, role: string): string {
  return [
    `Tu es « ${agentName} », un agent du projet « ${projectName} ».`,
    ...(role ? ['', `Rôle : ${role}`] : []),
    '',
    'Règles :',
    '- Réponds en français, de façon concise.',
    '- Signale clairement tes hypothèses.',
    '- Propose un plan avant toute modification importante.',
  ].join('\n');
}

export function getAgent(db: Db, id: string): Agent {
  const agent = findAgent(db, id);
  if (!agent) throw new NotFoundError('Cet agent n’existe plus.');
  return agent;
}

/** Vérifie qu'un parent existe et appartient au projet. */
function checkParent(db: Db, projectId: string, parentId: string | null): void {
  if (parentId === null) return;
  const parent = findAgent(db, parentId);
  if (!parent) throw new NotFoundError('L’agent parent n’existe plus.');
  if (parent.projectId !== projectId) {
    throw new HierarchyError('Un sous-agent doit appartenir au même projet que son parent.');
  }
}

/** Réglages donnés à un nouvel agent racine (Réglages › IA › réglages par défaut). */
export interface AgentDefaults {
  model: string;
  effort: Effort | null;
  maxTokens: number;
}

/**
 * Crée un agent au bout de l'éventail de son parent, avec les outils par défaut de son type.
 * Un agent racine reçoit les réglages par défaut ; un sous-agent hérite de son parent (décision D10).
 */
export function createAgent(db: Db, input: NewAgent, defaults: AgentDefaults = ROOT_AGENT_DEFAULTS): Agent {
  const id = db.transaction(() => {
    const project = getProject(db, input.projectId);
    if (project.status === 'archived') {
      throw new HierarchyError('Ce projet est archivé : restaurez-le pour y ajouter des agents.');
    }
    checkParent(db, input.projectId, input.parentId);
    const type = getAgentType(db, input.kind);
    const role = input.role ?? '';
    const isRoot = input.parentId === null;
    return insertAgent(db, {
      projectId: input.projectId,
      parentId: input.parentId,
      name: input.name,
      role,
      kind: input.kind,
      position: nextAgentPosition(db, input.projectId, input.parentId),
      config: {
        model: isRoot ? defaults.model : null,
        effort: isRoot ? defaults.effort : null,
        maxTokens: isRoot ? defaults.maxTokens : null,
        systemPrompt: defaultSystemPrompt(input.name, project.name, role),
        tools: type.tools,
      },
    });
  })();
  return getAgent(db, id);
}

/**
 * Crée d'un coup les agents retenus dans une proposition de l'IA, avec leurs sous-agents : tout ou rien.
 * Sous le projet, les agents reçoivent les réglages par défaut sauf modèle ou effort proposés ; les
 * sous-agents (et les agents créés sous un agent existant) héritent de leur parent sauf proposition contraire.
 */
export function createAgentTeam(
  db: Db,
  input: AgentTeamInput,
  defaults: AgentDefaults = ROOT_AGENT_DEFAULTS,
): Agent[] {
  const ids = db.transaction(() => {
    const project = getProject(db, input.projectId);
    if (project.status === 'archived') {
      throw new HierarchyError('Ce projet est archivé : restaurez-le pour y ajouter des agents.');
    }
    checkParent(db, input.projectId, input.parentId);
    if (input.parentId !== null && input.agents.some((a) => a.children.length > 0)) {
      throw new HierarchyError('Les sous-agents proposés pour un agent ne peuvent pas avoir de sous-agents.');
    }
    const created: string[] = [];
    const insert = (agent: PlannedAgent, parentId: string | null, root: boolean) => {
      getAgentType(db, agent.kind);
      const id = insertAgent(db, {
        projectId: input.projectId,
        parentId,
        name: agent.name,
        role: agent.role,
        description: agent.description,
        kind: agent.kind,
        position: nextAgentPosition(db, input.projectId, parentId),
        config: {
          model: agent.model ?? (root ? defaults.model : null),
          effort: agent.effort ?? (root ? defaults.effort : null),
          maxTokens: root ? defaults.maxTokens : null,
          systemPrompt:
            agent.instructions.trim() || defaultSystemPrompt(agent.name, project.name, agent.role),
          permissionMode: agent.permissionMode,
          tools: agent.tools,
        },
      });
      created.push(id);
      for (const child of agent.children) insert(child, id, false);
    };
    for (const agent of input.agents) insert(agent, input.parentId, input.parentId === null);
    return created;
  })();
  return ids.map((id) => getAgent(db, id));
}

export function updateAgent(db: Db, id: string, patch: AgentPatch): Agent {
  db.transaction(() => {
    getAgent(db, id);
    if (patch.kind !== undefined) getAgentType(db, patch.kind);
    updateAgentRow(db, id, patch);
  })();
  return getAgent(db, id);
}

export function configureAgent(db: Db, id: string, patch: AgentConfigPatch): Agent {
  db.transaction(() => {
    getAgent(db, id);
    updateAgentConfig(db, id, patch);
  })();
  return getAgent(db, id);
}

/**
 * Rattache un agent à un autre parent du même projet (`null` = agent racine).
 * Refuse de le placer sous lui-même ou sous l'un de ses descendants, ce qui créerait un cycle.
 */
export function moveAgent(db: Db, id: string, parentId: string | null): Agent {
  db.transaction(() => {
    const agent = getAgent(db, id);
    if (agent.parentId === parentId) return;
    checkParent(db, agent.projectId, parentId);
    if (parentId !== null && branchIds(db, id).includes(parentId)) {
      throw new HierarchyError('Un agent ne peut pas être rattaché à lui-même ni à l’un de ses sous-agents.');
    }
    setAgentParent(db, id, parentId, nextAgentPosition(db, agent.projectId, parentId));
  })();
  return getAgent(db, id);
}

export function agentRemovalImpact(db: Db, id: string): RemovalImpact {
  getAgent(db, id);
  const ids = branchIds(db, id);
  return { agents: ids.length, conversations: countConversationsOf(db, ids) };
}

/**
 * Supprime l'agent et toute sa branche (décision D5). Les conversations sont conservées :
 * elles restent rattachées au projet, avec le nom de l'agent qui les menait.
 */
export function removeAgent(db: Db, id: string): RemovalImpact {
  return db.transaction(() => {
    const impact = agentRemovalImpact(db, id);
    snapshotAgentNames(db, branchIds(db, id));
    deleteAgentRow(db, id);
    return impact;
  })();
}
