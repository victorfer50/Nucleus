// Page Consommation : rapport calculé à partir du journal des requêtes (usage_events), en heure locale.
// Les tokens sont l'unité de référence ; l'« équivalent API » en dollars n'est qu'une estimation (tarifs publics),
// convertie dans la monnaie choisie seulement à l'affichage et à l'export.
import { ENGINE_LABELS, MODEL_PRICES, type ModelPrice } from '../../shared/catalog';
import { convertUsd, DOLLARS, type Money } from '../../shared/money';
import type {
  PlanLimitEvent,
  UsageBucket,
  UsageConversation,
  UsageEventView,
  UsageFilter,
  UsageReport,
  UsageSlice,
  UsageTotals,
} from '../../shared/types';
import { USAGE_KIND_LABELS } from '../../shared/types';
import type { Db } from '../db/connection';
import {
  firstUsageAt,
  planLimitRows,
  usageEngines,
  usageModels,
  usageRows,
  usageScopes,
  type UsageRow,
} from '../db/repositories/usage';

const DAY = 24 * 3_600_000;
const PERIOD_DAYS = { '7d': 7, '30d': 30, '90d': 90, '365d': 365 } as const;
/** Requêtes détaillées renvoyées à l'interface (l'export CSV, lui, les contient toutes). */
const RECENT_LIMIT = 200;
const TOP_CONVERSATIONS = 10;

export interface TokenCounts {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

/** Tarif d'un modèle : nom exact, ou préfixe (identifiants datés, variantes « [1m] »). */
export function priceOf(model: string): ModelPrice | null {
  const exact = MODEL_PRICES[model];
  if (exact) return exact;
  const key = Object.keys(MODEL_PRICES).find((k) => model.startsWith(k));
  return key ? MODEL_PRICES[key]! : null;
}

/** Équivalent API en dollars d'une requête ; null si le modèle n'a pas de tarif connu. */
export function costOf(model: string, tokens: TokenCounts): number | null {
  const price = priceOf(model);
  if (!price) return null;
  const totalInput = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const rates = price.long && totalInput > price.long.threshold ? price.long : price;
  return (
    (tokens.input * rates.input +
      tokens.cacheRead * rates.cacheRead +
      tokens.cacheWrite * rates.cacheWrite +
      tokens.output * rates.output) /
    1_000_000
  );
}

const countsOf = (row: UsageRow): TokenCounts => ({
  input: row.input_tokens,
  cacheRead: row.cache_read_tokens,
  cacheWrite: row.cache_write_tokens,
  output: row.output_tokens,
});
const totalOf = (row: UsageRow) =>
  row.input_tokens + row.cache_read_tokens + row.cache_write_tokens + row.output_tokens;

/** Début du jour local. */
function startOfDay(ms: number): Date {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Date locale AAAA-MM-JJ. */
export function localDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Début de l'intervalle (jour, semaine commençant le lundi, mois) qui contient `date`. */
function bucketStart(date: Date, granularity: UsageReport['granularity']): Date {
  const d = startOfDay(date.getTime());
  if (granularity === 'week') return addDays(d, -((d.getDay() + 6) % 7));
  if (granularity === 'month') d.setDate(1);
  return d;
}

function nextBucket(date: Date, granularity: UsageReport['granularity']): Date {
  if (granularity === 'day') return addDays(date, 1);
  if (granularity === 'week') return addDays(date, 7);
  const d = new Date(date);
  d.setMonth(d.getMonth() + 1);
  return d;
}

/** Bornes de la période : `days` jours entiers, aujourd'hui compris, et la période de même durée juste avant. */
export function periodBounds(
  filter: UsageFilter,
  now: number,
): { from: Date | null; to: Date; previous: { from: Date; to: Date } | null } {
  const to = new Date(now + 1);
  if (filter.period === 'all') return { from: null, to, previous: null };
  const days = PERIOD_DAYS[filter.period];
  const from = addDays(startOfDay(now), -(days - 1));
  return { from, to, previous: { from: addDays(from, -days), to: from } };
}

/** L'agent et tous ses sous-agents (le filtre « Agent » les inclut). */
function agentWithDescendants(db: Db, agentId: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE tree(id) AS (
         SELECT id FROM agents WHERE id = ?
         UNION ALL SELECT a.id FROM agents a JOIN tree t ON a.parent_id = t.id
       ) SELECT id FROM tree`,
    )
    .all(agentId) as { id: string }[];
  return rows.length ? rows.map((r) => r.id) : [agentId];
}

function query(db: Db, filter: UsageFilter, from: Date | null, to: Date): UsageRow[] {
  return usageRows(db, {
    from: from?.toISOString() ?? null,
    to: to.toISOString(),
    projectId: filter.projectId,
    agentIds: filter.agentId ? agentWithDescendants(db, filter.agentId) : null,
    engine: filter.engine,
    model: filter.model,
  });
}

function emptyTotals(): UsageTotals {
  return {
    requests: 0,
    replies: 0,
    titles: 0,
    designs: 0,
    conversations: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cost: 0,
    unpricedRequests: 0,
    errors: 0,
    stopped: 0,
    avgDurationMs: null,
    avgFirstTokenMs: null,
  };
}

function totalsOf(rows: UsageRow[], costs: (number | null)[]): UsageTotals {
  const t = emptyTotals();
  const conversations = new Set<string>();
  let durations = 0;
  let durationCount = 0;
  let firsts = 0;
  let firstCount = 0;
  rows.forEach((row, i) => {
    t.requests++;
    if (row.kind === 'title') t.titles++;
    else if (row.kind === 'agents') t.designs++;
    else t.replies++;
    if (row.conversation_id) conversations.add(row.conversation_id);
    t.inputTokens += row.input_tokens;
    t.cacheReadTokens += row.cache_read_tokens;
    t.cacheWriteTokens += row.cache_write_tokens;
    t.outputTokens += row.output_tokens;
    const cost = costs[i];
    if (cost === null || cost === undefined) t.unpricedRequests++;
    else t.cost += cost;
    if (row.outcome === 'error') t.errors++;
    if (row.outcome === 'stopped') t.stopped++;
    // Délais mesurés sur les réponses abouties seulement (les titres, très courts, fausseraient la moyenne).
    if (row.kind === 'reply' && row.outcome === 'complete') {
      if (row.duration_ms !== null) {
        durations += row.duration_ms;
        durationCount++;
      }
      if (row.first_token_ms !== null) {
        firsts += row.first_token_ms;
        firstCount++;
      }
    }
  });
  t.conversations = conversations.size;
  t.totalTokens = t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens + t.outputTokens;
  t.avgDurationMs = durationCount ? Math.round(durations / durationCount) : null;
  t.avgFirstTokenMs = firstCount ? Math.round(firsts / firstCount) : null;
  return t;
}

/** Regroupe les requêtes par clé et trie les parts par tokens décroissants. */
function slices(
  rows: UsageRow[],
  costs: (number | null)[],
  describe: (row: UsageRow) => Omit<UsageSlice, 'tokens' | 'outputTokens' | 'requests' | 'cost'>,
): UsageSlice[] {
  const map = new Map<string, UsageSlice>();
  rows.forEach((row, i) => {
    const base = describe(row);
    let slice = map.get(base.key);
    if (!slice) {
      slice = { ...base, tokens: 0, outputTokens: 0, requests: 0, cost: 0 };
      map.set(base.key, slice);
    }
    slice.tokens += totalOf(row);
    slice.outputTokens += row.output_tokens;
    slice.requests++;
    slice.cost += costs[i] ?? 0;
  });
  return [...map.values()].sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label, 'fr'));
}

function granularityFor(from: Date | null, firstAt: string | null, now: number): UsageReport['granularity'] {
  const start = from?.getTime() ?? (firstAt ? Date.parse(firstAt) : now);
  const days = (now - start) / DAY;
  if (days <= 35) return 'day';
  if (days <= 200) return 'week';
  return 'month';
}

function timelineOf(
  rows: UsageRow[],
  costs: (number | null)[],
  from: Date | null,
  now: number,
  granularity: UsageReport['granularity'],
): UsageBucket[] {
  const first = from ?? (rows[0] ? new Date(rows[0].at) : new Date(now));
  const buckets: UsageBucket[] = [];
  const index = new Map<string, UsageBucket>();
  const end = new Date(now);
  for (let d = bucketStart(first, granularity); d <= end; d = nextBucket(d, granularity)) {
    const bucket: UsageBucket = {
      start: localDay(d),
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      requests: 0,
      cost: 0,
    };
    buckets.push(bucket);
    index.set(bucket.start, bucket);
  }
  rows.forEach((row, i) => {
    const bucket = index.get(localDay(bucketStart(new Date(row.at), granularity)));
    if (!bucket) return;
    bucket.inputTokens += row.input_tokens;
    bucket.cacheReadTokens += row.cache_read_tokens;
    bucket.cacheWriteTokens += row.cache_write_tokens;
    bucket.outputTokens += row.output_tokens;
    bucket.requests++;
    bucket.cost += costs[i] ?? 0;
  });
  return buckets;
}

const projectName = (row: UsageRow) => row.current_project_name ?? row.project_name ?? '';
const agentName = (row: UsageRow) => row.current_agent_name ?? row.agent_name;
const agentKind = (row: UsageRow) => row.current_agent_kind ?? row.agent_kind;
const conversationTitle = (row: UsageRow) => row.current_conversation_title ?? row.conversation_title;

/** Conversation de projet (sans agent) ou agent supprimé depuis : la ligne le dit. */
function agentSlice(row: UsageRow): Omit<UsageSlice, 'tokens' | 'outputTokens' | 'requests' | 'cost'> {
  const name = agentName(row);
  if (row.agent_id) {
    return {
      key: row.agent_id,
      label: name ?? 'Agent',
      detail: projectName(row) || null,
      color: agentKind(row),
      deleted: false,
    };
  }
  if (!name) {
    return {
      key: `project:${row.project_id ?? projectName(row)}`,
      label: 'Conversations de projet',
      detail: projectName(row) || null,
      color: null,
      deleted: false,
    };
  }
  return {
    key: `deleted:${projectName(row)}:${name}`,
    label: name,
    detail: projectName(row) || null,
    color: agentKind(row),
    deleted: true,
  };
}

function eventView(row: UsageRow, cost: number | null): UsageEventView {
  return {
    id: row.id,
    at: row.at,
    kind: row.kind,
    engine: row.engine,
    model: row.model,
    projectName: projectName(row),
    agentName: agentName(row),
    conversationTitle: conversationTitle(row),
    inputTokens: row.input_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheWriteTokens: row.cache_write_tokens,
    outputTokens: row.output_tokens,
    cost,
    durationMs: row.duration_ms,
    firstTokenMs: row.first_token_ms,
    outcome: row.outcome,
  };
}

function topConversations(rows: UsageRow[], costs: (number | null)[]): UsageConversation[] {
  const map = new Map<string, UsageConversation>();
  rows.forEach((row, i) => {
    const title = conversationTitle(row);
    if (!row.conversation_id && !title) return;
    const key = row.conversation_id ?? `deleted:${projectName(row)}:${title}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        id: key,
        title: title ?? 'Conversation',
        projectName: projectName(row),
        agentName: agentName(row),
        tokens: 0,
        requests: 0,
        cost: 0,
        lastAt: row.at,
        exists: row.current_conversation_title !== null,
      };
      map.set(key, entry);
    }
    entry.tokens += totalOf(row);
    entry.requests++;
    entry.cost += costs[i] ?? 0;
    if (row.at > entry.lastAt) entry.lastAt = row.at;
  });
  return [...map.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens).slice(0, TOP_CONVERSATIONS);
}

function limitView(row: ReturnType<typeof planLimitRows>[number]): PlanLimitEvent {
  return {
    id: row.id,
    at: row.at,
    engine: row.engine,
    status: row.status,
    window: row.window_type,
    resetsAt: row.resets_at,
    utilization: row.utilization,
  };
}

/** Rapport complet de la page Consommation pour un filtre donné. */
export function buildUsageReport(db: Db, filter: UsageFilter, now = Date.now()): UsageReport {
  const bounds = periodBounds(filter, now);
  const rows = query(db, filter, bounds.from, bounds.to);
  const costs = rows.map((row) => costOf(row.model, countsOf(row)));
  const previousRows = bounds.previous ? query(db, filter, bounds.previous.from, bounds.previous.to) : null;
  const firstEventAt = firstUsageAt(db);
  const granularity = granularityFor(bounds.from, rows[0]?.at ?? null, now);

  const types = new Map(
    (db.prepare('SELECT id, name, color FROM agent_types').all() as { id: string; name: string }[]).map(
      (t) => [t.id, t.name],
    ),
  );

  const requests = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const tokens = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const row of rows) {
    const date = new Date(row.at);
    const day = (date.getDay() + 6) % 7;
    requests[day]![date.getHours()]!++;
    tokens[day]![date.getHours()]! += totalOf(row);
  }

  const recent: UsageEventView[] = [];
  for (let i = rows.length - 1; i >= 0 && recent.length < RECENT_LIMIT; i--) {
    recent.push(eventView(rows[i]!, costs[i] ?? null));
  }

  const scopes = usageScopes(db);
  const limits = planLimitRows(db, bounds.from?.toISOString() ?? null, bounds.to.toISOString())
    .filter((l) => !filter.engine || l.engine === filter.engine)
    .map(limitView);

  return {
    filter,
    from: bounds.from?.toISOString() ?? null,
    to: new Date(now).toISOString(),
    granularity,
    totals: totalsOf(rows, costs),
    previous: previousRows
      ? totalsOf(
          previousRows,
          previousRows.map((row) => costOf(row.model, countsOf(row))),
        )
      : null,
    timeline: timelineOf(rows, costs, bounds.from, now, granularity),
    byModel: slices(rows, costs, (row) => ({
      key: row.model,
      label: row.model,
      detail: priceOf(row.model) ? null : 'tarif inconnu',
      color: null,
      deleted: false,
    })),
    byEngine: slices(rows, costs, (row) => ({
      key: row.engine,
      label: ENGINE_LABELS[row.engine] ?? row.engine,
      detail: null,
      color: null,
      deleted: false,
    })),
    byProject: slices(rows, costs, (row) => ({
      key: row.project_id ?? `deleted:${row.project_name}`,
      label: projectName(row) || 'Projet supprimé',
      detail: null,
      color: row.project_color,
      deleted: row.current_project_name === null,
    })),
    byAgent: slices(rows, costs, agentSlice),
    byType: slices(rows, costs, (row) => {
      const kind = row.agent_id || agentName(row) ? agentKind(row) : null;
      if (!kind) {
        return {
          key: 'none',
          label: 'Sans agent',
          detail: 'Conversations de projet',
          color: null,
          deleted: false,
        };
      }
      return {
        key: kind,
        label: types.get(kind) ?? kind,
        detail: null,
        color: kind,
        deleted: !types.has(kind),
      };
    }),
    heatmap: { requests, tokens },
    topConversations: topConversations(rows, costs),
    recent,
    limits,
    options: {
      projects: scopes.projects,
      agents: scopes.agents,
      engines: usageEngines(db),
      models: usageModels(db),
    },
    firstEventAt,
  };
}

// ---------------------------------------------------------------------------
// Export CSV (tableur français : séparateur « ; », virgule décimale, BOM pour l'UTF-8)
// ---------------------------------------------------------------------------

const OUTCOME_LABELS = { complete: 'Terminée', error: 'En échec', stopped: 'Arrêtée' } as const;

function csvField(value: string | number | null): string {
  if (value === null) return '';
  const text = typeof value === 'number' ? String(value).replace('.', ',') : value;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function localDateTime(iso: string): string {
  const d = new Date(iso);
  return `${localDay(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const seconds = (ms: number | null) => (ms === null ? null : Math.round(ms / 100) / 10);

/** Toutes les requêtes de la période filtrée, une ligne chacune ; l'équivalent API dans la monnaie choisie. */
export function usageCsv(db: Db, filter: UsageFilter, now = Date.now(), money: Money = DOLLARS): string {
  const bounds = periodBounds(filter, now);
  const rows = query(db, filter, bounds.from, bounds.to);
  const header = [
    'Date',
    'Requête',
    'Moteur',
    'Modèle',
    'Projet',
    'Agent',
    'Conversation',
    'Entrée hors cache',
    'Cache lu',
    'Cache écrit',
    'Sortie',
    'Total tokens',
    `Équivalent API (${money.currency}, indicatif)`,
    'Durée (s)',
    'Premier mot (s)',
    'Issue',
  ];
  const lines = rows.map((row) => {
    const cost = costOf(row.model, countsOf(row));
    return [
      localDateTime(row.at),
      USAGE_KIND_LABELS[row.kind],
      ENGINE_LABELS[row.engine] ?? row.engine,
      row.model,
      projectName(row),
      agentName(row),
      conversationTitle(row),
      row.input_tokens,
      row.cache_read_tokens,
      row.cache_write_tokens,
      row.output_tokens,
      totalOf(row),
      cost === null ? null : Math.round(convertUsd(cost, money) * 10_000) / 10_000,
      seconds(row.duration_ms),
      seconds(row.first_token_ms),
      OUTCOME_LABELS[row.outcome],
    ]
      .map(csvField)
      .join(';');
  });
  return '﻿' + [header.map(csvField).join(';'), ...lines].join('\r\n') + '\r\n';
}

/** Nom de fichier proposé : consommation-nucleus-AAAA-MM-JJ.csv. */
export function usageCsvFileName(now = Date.now()): string {
  return `consommation-nucleus-${localDay(new Date(now))}.csv`;
}
