// Règles métier des types d'agent : noms uniques, au moins un type, et un type porté par un agent
// ne se supprime pas (la base le refuse aussi, par un déclencheur de la migration 005).
import { DEFAULT_AGENT_TYPES } from '../../shared/catalog';
import type { AgentType, AgentTypePatch, NewAgentType } from '../../shared/types';
import type { Db } from '../db/connection';
import {
  deleteAgentTypeRow,
  findAgentType,
  insertAgentType,
  listAgentTypeRows,
  projectsUsingAgentType,
  setAgentTypePositions,
  updateAgentTypeRow,
} from '../db/repositories/agentTypes';
import { UserError } from '../errors';
import { NotFoundError } from './projects';

export class AgentTypeError extends UserError {}

export function listAgentTypes(db: Db): AgentType[] {
  return listAgentTypeRows(db);
}

export function getAgentType(db: Db, id: string): AgentType {
  const type = findAgentType(db, id);
  if (!type) throw new NotFoundError('Ce type d’agent n’existe plus.');
  return type;
}

/** Deux types ne portent pas le même nom, sans tenir compte des majuscules ni des accents. */
function checkNameFree(db: Db, name: string, exceptId?: string): void {
  const taken = listAgentTypeRows(db).find(
    (t) => t.id !== exceptId && t.name.localeCompare(name, 'fr', { sensitivity: 'base' }) === 0,
  );
  if (taken) throw new AgentTypeError(`Un type d’agent s’appelle déjà « ${taken.name} ».`);
}

export function createAgentType(db: Db, input: NewAgentType): AgentType {
  const id = db.transaction(() => {
    checkNameFree(db, input.name);
    return insertAgentType(db, input);
  })();
  return getAgentType(db, id);
}

export function updateAgentType(db: Db, id: string, patch: AgentTypePatch): AgentType {
  db.transaction(() => {
    getAgentType(db, id);
    if (patch.name !== undefined) checkNameFree(db, patch.name, id);
    updateAgentTypeRow(db, id, patch);
  })();
  return getAgentType(db, id);
}

/** Nouvel ordre de la liste : `ids` contient chaque type exactement une fois. */
export function reorderAgentTypes(db: Db, ids: readonly string[]): AgentType[] {
  db.transaction(() => {
    const current = listAgentTypeRows(db).map((t) => t.id);
    const same =
      ids.length === current.length &&
      new Set(ids).size === ids.length &&
      ids.every((id) => current.includes(id));
    if (!same) throw new AgentTypeError('La liste des types d’agent a changé entre-temps : réessayez.');
    setAgentTypePositions(db, ids);
  })();
  return listAgentTypeRows(db);
}

const agentsLabel = (n: number) => (n === 1 ? '1 agent' : `${n} agents`);

/** Supprime un type que plus aucun agent n'utilise, à condition qu'il en reste au moins un autre. */
export function removeAgentType(db: Db, id: string): void {
  db.transaction(() => {
    const type = getAgentType(db, id);
    if (type.agentCount > 0) {
      const projects = projectsUsingAgentType(db, id);
      const where =
        projects.length === 1
          ? `le projet « ${projects[0]} »`
          : `les projets ${projects.map((p) => `« ${p} »`).join(', ')}`;
      throw new AgentTypeError(
        `« ${type.name} » est utilisé par ${agentsLabel(type.agentCount)} dans ${where}. Changez d’abord leur type pour pouvoir le supprimer.`,
      );
    }
    if (listAgentTypeRows(db).length <= 1) {
      throw new AgentTypeError('Il faut garder au moins un type d’agent pour pouvoir créer des agents.');
    }
    deleteAgentTypeRow(db, id);
  })();
}

/**
 * Recrée les types d'origine absents parmi `ids` (l'exemple de la maquette et le jeu de charge s'en servent).
 * Un type d'origine renommé ou modifié reste tel quel.
 */
export function ensureDefaultAgentTypes(db: Db, ids: readonly string[]): void {
  for (const id of new Set(ids)) {
    if (findAgentType(db, id)) continue;
    const def = DEFAULT_AGENT_TYPES.find((t) => t.id === id);
    if (!def) continue;
    const name = listAgentTypeRows(db).some(
      (t) => t.name.localeCompare(def.name, 'fr', { sensitivity: 'base' }) === 0,
    )
      ? `${def.name} (exemple)`
      : def.name;
    insertAgentType(db, { ...def, tools: [...def.tools], name });
  }
}
