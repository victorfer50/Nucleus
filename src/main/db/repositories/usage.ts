import type { UsageKind } from '../../../shared/types';
import { nowIso, uuidv7 } from '../../ids';
import type { Db } from '../connection';

/** Une requête à enregistrer dans le journal de consommation. */
export interface UsageInsert {
  at: string;
  kind: UsageKind;
  engine: string;
  model: string;
  conversationId: string | null;
  messageId: string | null;
  /**
   * Requête hors conversation (agents proposés par l'IA) : le projet et, le cas échéant, l'agent concernés.
   * Ignorés quand une conversation est donnée (elle porte déjà son projet et son agent).
   */
  projectId?: string | null;
  agentId?: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  durationMs: number | null;
  firstTokenMs: number | null;
  outcome: 'complete' | 'error' | 'stopped';
  errorKind: string | null;
}

/**
 * Enregistre une requête, avec le projet, l'agent et le titre de sa conversation tels qu'ils sont à cet
 * instant (ils restent affichables si la conversation est supprimée ensuite).
 */
export function insertUsageEvent(db: Db, input: UsageInsert): string {
  type Context = {
    conversation_id: string | null;
    title: string | null;
    project_id: string | null;
    project_name: string | null;
    agent_id: string | null;
    agent_name: string | null;
    agent_kind: string | null;
  };
  const context = input.conversationId
    ? (db
        .prepare(
          `SELECT c.id AS conversation_id, c.title, c.project_id, p.name AS project_name,
                  a.id AS agent_id, COALESCE(a.name, c.agent_name_snapshot) AS agent_name, a.kind AS agent_kind
           FROM conversations c
           LEFT JOIN projects p ON p.id = c.project_id
           LEFT JOIN agents a ON a.id = c.agent_id
           WHERE c.id = ?`,
        )
        .get(input.conversationId) as Context | undefined)
    : input.projectId
      ? (db
          .prepare(
            `SELECT NULL AS conversation_id, NULL AS title, p.id AS project_id, p.name AS project_name,
                    a.id AS agent_id, a.name AS agent_name, a.kind AS agent_kind
             FROM projects p
             LEFT JOIN agents a ON a.id = ? AND a.project_id = p.id
             WHERE p.id = ?`,
          )
          .get(input.agentId ?? null, input.projectId) as Context | undefined)
      : undefined;
  const id = uuidv7(Date.parse(input.at) || Date.now());
  db.prepare(
    `INSERT INTO usage_events (
       id, at, kind, engine, model, project_id, agent_id, conversation_id, message_id,
       project_name, agent_name, agent_kind, conversation_title,
       input_tokens, cache_read_tokens, cache_write_tokens, output_tokens,
       duration_ms, first_token_ms, outcome, error_kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.at,
    input.kind,
    input.engine,
    input.model,
    context?.project_id ?? null,
    context?.agent_id ?? null,
    context?.conversation_id ?? null,
    input.messageId,
    context?.project_name ?? '',
    context?.agent_name ?? null,
    context?.agent_kind ?? null,
    context?.title ?? null,
    Math.max(0, Math.round(input.inputTokens)),
    Math.max(0, Math.round(input.cacheReadTokens)),
    Math.max(0, Math.round(input.cacheWriteTokens)),
    Math.max(0, Math.round(input.outputTokens)),
    input.durationMs,
    input.firstTokenMs,
    input.outcome,
    input.errorKind,
  );
  return id;
}

export interface PlanLimitInsert {
  at?: string;
  engine: string;
  status: string;
  window: string | null;
  resetsAt: string | null;
  utilization: number | null;
}

export function insertPlanLimit(db: Db, input: PlanLimitInsert): void {
  db.prepare(
    `INSERT INTO plan_limits (id, at, engine, status, window_type, resets_at, utilization)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    uuidv7(input.at ? Date.parse(input.at) || Date.now() : Date.now()),
    input.at ?? nowIso(),
    input.engine,
    input.status,
    input.window,
    input.resetsAt,
    input.utilization,
  );
}

/** Ligne du journal, avec les noms actuels quand le projet, l'agent ou la conversation existent encore. */
export interface UsageRow {
  id: string;
  at: string;
  kind: UsageKind;
  engine: string;
  model: string;
  project_id: string | null;
  agent_id: string | null;
  conversation_id: string | null;
  project_name: string;
  agent_name: string | null;
  agent_kind: string | null;
  conversation_title: string | null;
  input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  duration_ms: number | null;
  first_token_ms: number | null;
  outcome: 'complete' | 'error' | 'stopped';
  current_project_name: string | null;
  project_color: string | null;
  current_agent_name: string | null;
  current_agent_kind: string | null;
  agent_project_id: string | null;
  current_conversation_title: string | null;
}

export interface UsageQuery {
  from: string | null;
  to: string;
  projectId: string | null;
  /** Agents retenus (l'agent filtré et ses sous-agents). */
  agentIds: readonly string[] | null;
  engine: string | null;
  model: string | null;
}

/** Requêtes du journal entre `from` (inclus) et `to` (exclu), du plus ancien au plus récent. */
export function usageRows(db: Db, query: UsageQuery): UsageRow[] {
  const where = ['u.at < ?'];
  const values: unknown[] = [query.to];
  if (query.from) {
    where.push('u.at >= ?');
    values.push(query.from);
  }
  if (query.projectId) {
    where.push('u.project_id = ?');
    values.push(query.projectId);
  }
  if (query.agentIds) {
    where.push('u.agent_id IN (SELECT value FROM json_each(?))');
    values.push(JSON.stringify(query.agentIds));
  }
  if (query.engine) {
    where.push('u.engine = ?');
    values.push(query.engine);
  }
  if (query.model) {
    where.push('u.model = ?');
    values.push(query.model);
  }
  return db
    .prepare(
      `SELECT u.*, p.name AS current_project_name, p.color AS project_color,
              a.name AS current_agent_name, a.kind AS current_agent_kind, a.project_id AS agent_project_id,
              c.title AS current_conversation_title
       FROM usage_events u
       LEFT JOIN projects p ON p.id = u.project_id
       LEFT JOIN agents a ON a.id = u.agent_id
       LEFT JOIN conversations c ON c.id = u.conversation_id
       WHERE ${where.join(' AND ')}
       ORDER BY u.at, u.id`,
    )
    .all(...values) as UsageRow[];
}

export interface PlanLimitRow {
  id: string;
  at: string;
  engine: string;
  status: string;
  window_type: string | null;
  resets_at: string | null;
  utilization: number | null;
}

export function planLimitRows(db: Db, from: string | null, to: string, limit = 50): PlanLimitRow[] {
  return db
    .prepare(`SELECT * FROM plan_limits WHERE at < ? AND (? IS NULL OR at >= ?) ORDER BY at DESC LIMIT ?`)
    .all(to, from, from, limit) as PlanLimitRow[];
}

export function firstUsageAt(db: Db): string | null {
  return (db.prepare('SELECT MIN(at) AS at FROM usage_events').get() as { at: string | null }).at;
}

/** Moteurs présents dans le journal, par ordre alphabétique (filtres). */
export function usageEngines(db: Db): string[] {
  const rows = db.prepare('SELECT DISTINCT engine AS v FROM usage_events ORDER BY engine').all() as {
    v: string;
  }[];
  return rows.map((r) => r.v);
}

/**
 * Modèles présents dans le journal, du plus utilisé au moins utilisé sur tout l'historique : cet ordre
 * donne leur couleur dans les graphiques, sans dépendre des filtres.
 */
export function usageModels(db: Db): string[] {
  const rows = db
    .prepare(
      `SELECT model AS v FROM usage_events GROUP BY model
       ORDER BY SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) DESC, model`,
    )
    .all() as { v: string }[];
  return rows.map((r) => r.v);
}

/** Projets et agents présents dans le journal (qui existent encore), pour les filtres. */
export function usageScopes(db: Db): {
  projects: { id: string; name: string }[];
  agents: { id: string; name: string; projectId: string; projectName: string }[];
} {
  const projects = db
    .prepare(
      `SELECT DISTINCT p.id, p.name FROM usage_events u JOIN projects p ON p.id = u.project_id
       ORDER BY p.name COLLATE NOCASE`,
    )
    .all() as { id: string; name: string }[];
  const agents = db
    .prepare(
      `SELECT DISTINCT a.id, a.name, a.project_id AS projectId, p.name AS projectName
       FROM usage_events u JOIN agents a ON a.id = u.agent_id JOIN projects p ON p.id = a.project_id
       ORDER BY p.name COLLATE NOCASE, a.name COLLATE NOCASE`,
    )
    .all() as { id: string; name: string; projectId: string; projectName: string }[];
  return { projects, agents };
}

// ---------------------------------------------------------------------------
// Données de démonstration (exemple de la maquette, jeu de charge)
// ---------------------------------------------------------------------------

/** Générateur pseudo-aléatoire reproductible (mulberry32) : la démonstration est identique à chaque fois. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Consommation fictive de l'exemple : environ 60 jours de requêtes réparties sur ses conversations, aux heures
 * de bureau, avec quelques titres, échecs et limites du forfait. Elle ne sert qu'à la démonstration.
 */
export function insertExampleUsage(db: Db, now = Date.now()): number {
  const conversations = db
    .prepare(
      `SELECT c.id, cfg.model FROM conversations c
       LEFT JOIN agent_configurations cfg ON cfg.agent_id = c.agent_id
       ORDER BY c.id`,
    )
    .all() as { id: string; model: string | null }[];
  if (conversations.length === 0) return 0;
  const rand = random(20261202);
  let count = 0;
  for (let day = 59; day >= 0; day--) {
    const date = new Date(now - day * DAY);
    const weekday = date.getDay();
    const weekend = weekday === 0 || weekday === 6;
    // Activité croissante sur la période, plus faible le week-end.
    const base = weekend ? 1 : 3 + Math.round((59 - day) / 12);
    const requests = Math.max(0, Math.round(base + (rand() - 0.4) * 4));
    for (let r = 0; r < requests; r++) {
      const conversation = conversations[Math.floor(rand() * conversations.length)]!;
      const hour = weekend ? 10 + Math.floor(rand() * 8) : 8 + Math.floor(rand() * 11);
      const at = new Date(date);
      at.setHours(hour, Math.floor(rand() * 60), Math.floor(rand() * 60), 0);
      if (at.getTime() > now) continue;
      const title = rand() < 0.08;
      const model = title ? 'claude-haiku-5-5' : (conversation.model ?? 'claude-opus-5-5');
      const failed = rand() < 0.04;
      const stopped = !failed && rand() < 0.03;
      const history = 1500 + Math.floor(rand() * 22000);
      const cached = title ? 0 : Math.floor(history * (0.4 + rand() * 0.5));
      insertUsageEvent(db, {
        at: at.toISOString(),
        kind: title ? 'title' : 'reply',
        engine: rand() < 0.85 ? 'claude-code' : 'anthropic',
        model,
        conversationId: conversation.id,
        messageId: null,
        inputTokens: title ? 180 + Math.floor(rand() * 400) : history - cached,
        cacheReadTokens: cached,
        cacheWriteTokens: title ? 0 : Math.floor(rand() * 2500),
        outputTokens: failed ? 0 : title ? 12 + Math.floor(rand() * 10) : 250 + Math.floor(rand() * 3200),
        durationMs: title ? 700 + Math.floor(rand() * 900) : 4000 + Math.floor(rand() * 42000),
        firstTokenMs: failed ? null : 600 + Math.floor(rand() * 3400),
        outcome: failed ? 'error' : stopped ? 'stopped' : 'complete',
        errorKind: failed ? (rand() < 0.5 ? 'overloaded' : 'rate_limit') : null,
      });
      count++;
    }
  }
  // Deux limites du forfait atteintes, dont une il y a quelques jours.
  for (const [daysAgo, hour] of [
    [12, 16],
    [3, 15],
  ] as const) {
    const at = new Date(now - daysAgo * DAY);
    at.setHours(hour, 42, 0, 0);
    insertPlanLimit(db, {
      at: new Date(at.getTime() - 40 * 60_000).toISOString(),
      engine: 'claude-code',
      status: 'allowed_warning',
      window: 'five_hour',
      resetsAt: new Date(at.getTime() + 2 * HOUR).toISOString(),
      utilization: 0.9,
    });
    insertPlanLimit(db, {
      at: at.toISOString(),
      engine: 'claude-code',
      status: 'rejected',
      window: 'five_hour',
      resetsAt: new Date(at.getTime() + 2 * HOUR).toISOString(),
      utilization: 1,
    });
  }
  return count;
}

/** Jeu de charge : une requête par réponse enregistrée, avec des tokens variés (calcul sans hasard). */
export function insertStressUsage(db: Db): number {
  return db
    .prepare(
      `INSERT INTO usage_events (
         id, at, kind, engine, model, project_id, agent_id, conversation_id, message_id,
         project_name, agent_name, agent_kind, conversation_title,
         input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, duration_ms, first_token_ms, outcome)
       SELECT 's-' || m.id, m.created_at, 'reply',
              CASE WHEN m.seq % 5 = 0 THEN 'anthropic' ELSE 'claude-code' END,
              CASE m.seq % 3 WHEN 0 THEN 'claude-sonnet-5-5' ELSE 'claude-opus-5-5' END,
              c.project_id, a.id, c.id, m.id, p.name, a.name, a.kind, c.title,
              500 + (m.seq * 37) % 4000, (m.seq * 53) % 9000, (m.seq * 11) % 1200, 200 + (m.seq * 29) % 2500,
              3000 + (m.seq * 97) % 30000, 500 + (m.seq * 13) % 2500,
              CASE WHEN m.seq % 41 = 0 THEN 'error' ELSE 'complete' END
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       JOIN projects p ON p.id = c.project_id
       LEFT JOIN agents a ON a.id = m.agent_id
       WHERE m.role = 'assistant'`,
    )
    .run().changes;
}
