import type { AgentKind, Effort, ToolKey } from '../../../shared/catalog';
import type { Agent, AgentConfig, AgentConfigPatch, AgentPatch } from '../../../shared/types';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

interface AgentRow {
  id: string;
  project_id: string;
  parent_id: string | null;
  name: string;
  description: string;
  role: string;
  kind: AgentKind;
  status: Agent['status'];
  position: number;
  created_at: string;
  updated_at: string;
  provider: string | null;
  model: string | null;
  system_prompt: string | null;
  params_json: string | null;
  permission_mode: AgentConfig['permissionMode'] | null;
  tools: string | null;
}

/** Réglages propres au fournisseur, stockés en JSON (`params_json`). */
interface ConfigParams {
  effort?: Effort;
  maxTokens?: number;
}

function parseParams(json: string | null): ConfigParams {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' ? (value as ConfigParams) : {};
  } catch {
    return {};
  }
}

const toAgent = (r: AgentRow): Agent => {
  const params = parseParams(r.params_json);
  return {
    id: r.id,
    projectId: r.project_id,
    parentId: r.parent_id,
    name: r.name,
    description: r.description,
    role: r.role,
    kind: r.kind,
    status: r.status,
    position: r.position,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    config: {
      provider: r.provider ?? 'anthropic',
      model: r.model,
      systemPrompt: r.system_prompt ?? '',
      effort: params.effort ?? null,
      maxTokens: params.maxTokens ?? null,
      permissionMode: r.permission_mode ?? 'ask',
      tools: r.tools ? (r.tools.split(',') as ToolKey[]) : [],
    },
  };
};

const SELECT_AGENTS = `
  SELECT a.*, c.provider, c.model, c.system_prompt, c.params_json, c.permission_mode,
         (SELECT group_concat(tool_key) FROM agent_tools t WHERE t.agent_id = a.id AND t.enabled = 1) AS tools
  FROM agents a
  LEFT JOIN agent_configurations c ON c.agent_id = a.id`;

/** Tous les agents (et sous-agents) avec leur configuration, dans l'ordre d'affichage. */
export function listAgents(db: Db): Agent[] {
  const rows = db
    .prepare(`${SELECT_AGENTS} ORDER BY a.project_id, a.position, a.created_at`)
    .all() as AgentRow[];
  return rows.map(toAgent);
}

export function findAgent(db: Db, id: string): Agent | undefined {
  const row = db.prepare(`${SELECT_AGENTS} WHERE a.id = ?`).get(id) as AgentRow | undefined;
  return row && toAgent(row);
}

/** Position suivant le dernier frère : un nouvel agent prend place au bout de l'éventail. */
export function nextAgentPosition(db: Db, projectId: string, parentId: string | null): number {
  return (
    db
      .prepare(
        `SELECT COALESCE(MAX(position) + 1, 0) AS n FROM agents WHERE project_id = ? AND parent_id IS ?`,
      )
      .get(projectId, parentId) as { n: number }
  ).n;
}

/** L'agent et tous ses descendants (requête récursive). */
export function branchIds(db: Db, id: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE branch(id) AS (
         SELECT id FROM agents WHERE id = ?
         UNION ALL
         SELECT a.id FROM agents a JOIN branch b ON a.parent_id = b.id
       )
       SELECT id FROM branch`,
    )
    .all(id) as { id: string }[];
  return rows.map((r) => r.id);
}

export interface AgentInsert {
  projectId: string;
  parentId?: string | null;
  name: string;
  role?: string;
  description?: string;
  kind: AgentKind;
  position?: number;
  config?: Partial<Omit<AgentConfig, 'tools'>> & { tools?: ToolKey[] };
}

/** Crée un agent, sa configuration et ses outils (à appeler dans une transaction). */
export function insertAgent(db: Db, input: AgentInsert): string {
  const id = uuidv7();
  const now = nowIso();
  const config = input.config ?? {};
  db.prepare(
    `INSERT INTO agents (id, project_id, parent_id, name, description, role, kind, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.parentId ?? null,
    input.name,
    input.description ?? '',
    input.role ?? '',
    input.kind,
    input.position ?? 0,
    now,
    now,
  );

  const params: ConfigParams = {};
  if (config.effort) params.effort = config.effort;
  if (config.maxTokens) params.maxTokens = config.maxTokens;
  db.prepare(
    `INSERT INTO agent_configurations (agent_id, provider, model, system_prompt, params_json, permission_mode, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    config.provider ?? 'anthropic',
    config.model ?? null,
    config.systemPrompt ?? '',
    JSON.stringify(params),
    config.permissionMode ?? 'ask',
    now,
  );

  replaceTools(db, id, config.tools ?? []);
  return id;
}

const AGENT_COLUMNS = {
  name: 'name',
  description: 'description',
  role: 'role',
  kind: 'kind',
  status: 'status',
} as const;

export function updateAgentRow(db: Db, id: string, patch: AgentPatch): boolean {
  const entries = Object.entries(patch).filter(
    (e): e is [keyof typeof AGENT_COLUMNS, string] => e[0] in AGENT_COLUMNS && e[1] !== undefined,
  );
  const sets = entries.map(([key]) => `${AGENT_COLUMNS[key]} = ?`);
  const result = db
    .prepare(`UPDATE agents SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ?`)
    .run(...entries.map(([, value]) => value), nowIso(), id);
  return result.changes > 0;
}

export function setAgentParent(db: Db, id: string, parentId: string | null, position: number): void {
  db.prepare('UPDATE agents SET parent_id = ?, position = ?, updated_at = ? WHERE id = ?').run(
    parentId,
    position,
    nowIso(),
    id,
  );
}

/** Met à jour la configuration ; un champ absent du patch reste inchangé, `null` le remet en héritage. */
export function updateAgentConfig(db: Db, id: string, patch: AgentConfigPatch): void {
  const current = db.prepare('SELECT params_json FROM agent_configurations WHERE agent_id = ?').get(id) as
    { params_json: string } | undefined;
  const now = nowIso();
  if (!current) {
    // Ligne manquante (base modifiée à la main) : on la recrée avec les valeurs par défaut.
    db.prepare('INSERT INTO agent_configurations (agent_id, updated_at) VALUES (?, ?)').run(id, now);
  }

  const params = parseParams(current?.params_json ?? null);
  if (patch.effort !== undefined) {
    if (patch.effort === null) delete params.effort;
    else params.effort = patch.effort;
  }
  if (patch.maxTokens !== undefined) {
    if (patch.maxTokens === null) delete params.maxTokens;
    else params.maxTokens = patch.maxTokens;
  }

  const sets = ['params_json = ?', 'updated_at = ?'];
  const values: unknown[] = [JSON.stringify(params), now];
  if (patch.model !== undefined) {
    sets.push('model = ?');
    values.push(patch.model);
  }
  if (patch.systemPrompt !== undefined) {
    sets.push('system_prompt = ?');
    values.push(patch.systemPrompt);
  }
  if (patch.permissionMode !== undefined) {
    sets.push('permission_mode = ?');
    values.push(patch.permissionMode);
  }
  db.prepare(`UPDATE agent_configurations SET ${sets.join(', ')} WHERE agent_id = ?`).run(...values, id);

  if (patch.tools !== undefined) replaceTools(db, id, patch.tools);
  db.prepare('UPDATE agents SET updated_at = ? WHERE id = ?').run(now, id);
}

function replaceTools(db: Db, id: string, tools: readonly ToolKey[]): void {
  db.prepare('DELETE FROM agent_tools WHERE agent_id = ?').run(id);
  const insert = db.prepare('INSERT INTO agent_tools (agent_id, tool_key) VALUES (?, ?)');
  for (const tool of new Set(tools)) insert.run(id, tool);
}

export function countConversationsOf(db: Db, agentIds: readonly string[]): number {
  if (agentIds.length === 0) return 0;
  return (
    db
      .prepare(`SELECT COUNT(*) AS n FROM conversations WHERE agent_id IN (SELECT value FROM json_each(?))`)
      .get(JSON.stringify(agentIds)) as { n: number }
  ).n;
}

/**
 * Garde le nom de chaque agent dans ses conversations avant sa suppression :
 * la base remet ensuite `agent_id` à NULL (ON DELETE SET NULL) et la conversation reste au projet.
 */
export function snapshotAgentNames(db: Db, agentIds: readonly string[]): void {
  db.prepare(
    `UPDATE conversations
     SET agent_name_snapshot = (SELECT name FROM agents WHERE agents.id = conversations.agent_id)
     WHERE agent_id IN (SELECT value FROM json_each(?))`,
  ).run(JSON.stringify(agentIds));
}

/** Supprime l'agent ; ses sous-agents suivent (ON DELETE CASCADE). */
export function deleteAgentRow(db: Db, id: string): boolean {
  return db.prepare('DELETE FROM agents WHERE id = ?').run(id).changes > 0;
}
