import {
  AGENT_TYPE_ICONS,
  COLOR_KEYS,
  TOOL_KEYS,
  type AgentTypeIcon,
  type ColorKey,
  type ToolKey,
} from '../../../shared/catalog';
import type { AgentType, AgentTypePatch, NewAgentType } from '../../../shared/types';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

interface AgentTypeRow {
  id: string;
  name: string;
  color: string;
  icon: string;
  tools_json: string;
  instructions: string;
  position: number;
  created_at: string;
  updated_at: string;
  agent_count: number;
}

function parseTools(json: string): ToolKey[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.filter((t): t is ToolKey => (TOOL_KEYS as readonly unknown[]).includes(t));
  } catch {
    return [];
  }
}

const toAgentType = (r: AgentTypeRow): AgentType => ({
  id: r.id,
  name: r.name,
  // Valeurs inconnues (base modifiée à la main) : repli sur la charte plutôt qu'un affichage cassé.
  color: (COLOR_KEYS as readonly string[]).includes(r.color) ? (r.color as ColorKey) : 'violet',
  icon: (AGENT_TYPE_ICONS as readonly string[]).includes(r.icon) ? (r.icon as AgentTypeIcon) : 'hex',
  tools: parseTools(r.tools_json),
  instructions: r.instructions,
  position: r.position,
  agentCount: r.agent_count,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const SELECT_TYPES = `
  SELECT t.*, (SELECT COUNT(*) FROM agents a WHERE a.kind = t.id) AS agent_count
  FROM agent_types t`;

/** Types d'agent dans l'ordre de la liste, avec le nombre d'agents de chacun. */
export function listAgentTypeRows(db: Db): AgentType[] {
  const rows = db
    .prepare(`${SELECT_TYPES} ORDER BY t.position, t.created_at, t.name`)
    .all() as AgentTypeRow[];
  return rows.map(toAgentType);
}

export function findAgentType(db: Db, id: string): AgentType | undefined {
  const row = db.prepare(`${SELECT_TYPES} WHERE t.id = ?`).get(id) as AgentTypeRow | undefined;
  return row && toAgentType(row);
}

/** Crée un type au bout de la liste (à appeler dans une transaction). */
export function insertAgentType(
  db: Db,
  input: NewAgentType & { id?: string; instructions?: string; position?: number },
): string {
  const id = input.id ?? uuidv7();
  const now = nowIso();
  const position =
    input.position ??
    (db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS n FROM agent_types').get() as { n: number }).n;
  db.prepare(
    `INSERT INTO agent_types (id, name, color, icon, tools_json, instructions, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name,
    input.color,
    input.icon,
    JSON.stringify([...new Set(input.tools)]),
    input.instructions ?? '',
    position,
    now,
    now,
  );
  return id;
}

export function updateAgentTypeRow(db: Db, id: string, patch: AgentTypePatch): boolean {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    values.push(patch.name);
  }
  if (patch.color !== undefined) {
    sets.push('color = ?');
    values.push(patch.color);
  }
  if (patch.icon !== undefined) {
    sets.push('icon = ?');
    values.push(patch.icon);
  }
  if (patch.tools !== undefined) {
    sets.push('tools_json = ?');
    values.push(JSON.stringify([...new Set(patch.tools)]));
  }
  if (patch.instructions !== undefined) {
    sets.push('instructions = ?');
    values.push(patch.instructions);
  }
  const result = db
    .prepare(`UPDATE agent_types SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ?`)
    .run(...values, nowIso(), id);
  return result.changes > 0;
}

export function setAgentTypePositions(db: Db, ids: readonly string[]): void {
  const update = db.prepare('UPDATE agent_types SET position = ? WHERE id = ?');
  ids.forEach((id, position) => update.run(position, id));
}

/** Projets qui contiennent au moins un agent de ce type, par ordre alphabétique. */
export function projectsUsingAgentType(db: Db, id: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT p.name FROM agents a JOIN projects p ON p.id = a.project_id
       WHERE a.kind = ? ORDER BY p.name COLLATE NOCASE`,
    )
    .all(id) as { name: string }[];
  return rows.map((r) => r.name);
}

export function deleteAgentTypeRow(db: Db, id: string): boolean {
  return db.prepare('DELETE FROM agent_types WHERE id = ?').run(id).changes > 0;
}
