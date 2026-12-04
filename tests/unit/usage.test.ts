import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeProvider } from '../../src/main/ai/fake';
import { GenerationManager } from '../../src/main/ai/generation';
import { metered } from '../../src/main/ai/metered';
import { ProviderError, type ChatProvider } from '../../src/main/ai/provider';
import { generateTitle } from '../../src/main/ai/titles';
import { openDatabase, type Db } from '../../src/main/db/connection';
import { MIGRATIONS, migrate } from '../../src/main/db/migrate';
import { insertPlanLimit, insertUsageEvent, type UsageInsert } from '../../src/main/db/repositories/usage';
import { loadExample, loadStressData } from '../../src/main/db/seed';
import { createAgent, removeAgent } from '../../src/main/domain/agents';
import { createConversation, removeConversation } from '../../src/main/domain/conversations';
import { createProject, removeProject } from '../../src/main/domain/projects';
import { buildUsageReport, costOf, localDay, periodBounds, usageCsv } from '../../src/main/domain/usage';
import { moneyFor } from '../../src/shared/money';
import { DEFAULT_USAGE_FILTER, type UsageFilter } from '../../src/shared/types';
import { NOW, createTestDb, insertAgent, insertConversation, insertProject } from './helpers';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(() => db.close());

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Un mercredi à 15 h, heure locale : les périodes et la carte de chaleur se vérifient facilement. */
const now = new Date(2026, 10, 25, 15, 0, 0).getTime();
const filter = (patch: Partial<UsageFilter> = {}): UsageFilter => ({ ...DEFAULT_USAGE_FILTER, ...patch });

function usage(patch: Partial<UsageInsert> & { at: string }): string {
  return insertUsageEvent(db, {
    kind: 'reply',
    engine: 'claude-code',
    model: 'claude-opus-5-5',
    conversationId: null,
    messageId: null,
    inputTokens: 1000,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 500,
    durationMs: 4000,
    firstTokenMs: 800,
    outcome: 'complete',
    errorKind: null,
    ...patch,
  });
}

function setup() {
  const project = createProject(db, { name: 'Alpha', color: 'orange', icon: 'atom' });
  const root = createAgent(db, { projectId: project.id, parentId: null, name: 'Racine', kind: 'dev' });
  const sub = createAgent(db, { projectId: project.id, parentId: root.id, name: 'Sous', kind: 'tests' });
  const other = createAgent(db, { projectId: project.id, parentId: null, name: 'Autre', kind: 'review' });
  const conv = (agentId: string | null, text = 'Bonjour') =>
    createConversation(db, { projectId: project.id, agentId, text });
  return { project, root, sub, other, conv };
}

describe('équivalent API', () => {
  it('applique les tarifs publics par million de tokens, cache compris', () => {
    expect(costOf('claude-opus-5-5', { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0 })).toBe(4);
    expect(
      costOf('claude-opus-5-5', {
        input: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite: 1_000_000,
        output: 1_000_000,
      }),
    ).toBeCloseTo(4 + 0.2 + 5 + 20);
    expect(costOf('claude-sonnet-5-5', { input: 0, cacheRead: 0, cacheWrite: 0, output: 1_000_000 })).toBe(
      10,
    );
  });

  it('reconnaît les identifiants dérivés et ignore les modèles inconnus', () => {
    expect(
      costOf('claude-sonnet-5-5[1m]', { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0 }),
    ).toBe(2);
    expect(costOf('inconnu', { input: 1000, cacheRead: 0, cacheWrite: 0, output: 0 })).toBeNull();
  });

  it('passe Haiku au tarif long au-delà de 100 000 tokens d’entrée', () => {
    const short = costOf('claude-haiku-5-5', { input: 100_000, cacheRead: 0, cacheWrite: 0, output: 0 });
    const long = costOf('claude-haiku-5-5', { input: 100_000, cacheRead: 1, cacheWrite: 0, output: 0 });
    expect(short).toBeCloseTo(0.01);
    expect(long).toBeCloseTo(0.05);
  });
});

describe('migration du journal (schéma 6)', () => {
  it('reprend les réponses déjà rédigées, sans les messages de l’exemple ni les réponses en cours', async () => {
    const old = openDatabase(':memory:');
    await migrate(old, { migrations: MIGRATIONS.slice(0, 5) });
    insertProject(old, 'p1', 'Projet un');
    insertAgent(old, 'a1', 'p1');
    insertConversation(old, 'c1', 'p1', 'a1');
    const message = old.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, agent_id, provider, model, status, input_tokens, output_tokens, created_at)
       VALUES (?, 'c1', ?, 'texte', 'a1', ?, 'claude-opus-5-5', ?, ?, ?, ?)`,
    );
    message.run('m1', 'user', null, 'complete', null, null, NOW);
    message.run('m2', 'assistant', 'claude-code', 'complete', 1200, 300, NOW);
    message.run('m3', 'assistant', 'anthropic', 'error', null, null, NOW);
    message.run('m4', 'assistant', 'claude-code', 'streaming', null, null, NOW);
    message.run('m5', 'assistant', null, 'complete', null, null, NOW);

    expect(await migrate(old)).toEqual([6, 7, 8, 9, 10]);
    const rows = old.prepare('SELECT * FROM usage_events ORDER BY id').all() as Record<string, unknown>[];
    expect(rows.map((r) => r.id)).toEqual(['h-m2', 'h-m3']);
    expect(rows[0]).toMatchObject({
      kind: 'reply',
      engine: 'claude-code',
      project_name: 'Projet un',
      agent_name: 'a1',
      conversation_title: 'c1',
      input_tokens: 1200,
      output_tokens: 300,
      outcome: 'complete',
    });
    expect(rows[1]).toMatchObject({ engine: 'anthropic', input_tokens: 0, outcome: 'error' });
    old.close();
  });
});

describe('journal des requêtes', () => {
  function manager(provider: ChatProvider = new FakeProvider(1)) {
    return new GenerationManager({ db, provider: () => provider, emit: () => undefined, flushMs: 5 });
  }
  const rows = () =>
    db.prepare('SELECT * FROM usage_events ORDER BY at, id').all() as Record<string, unknown>[];

  it('inscrit chaque réponse avec son contexte, ses tokens et sa durée', async () => {
    const { root, conv } = setup();
    const c = conv(root.id, 'Explique');
    const generation = manager();
    const { reply } = await generation.start(c.id);
    await generation.settled(c.id);
    const [row] = rows();
    expect(row).toMatchObject({
      kind: 'reply',
      engine: 'fake',
      model: 'claude-opus-5-5',
      agent_id: root.id,
      conversation_id: c.id,
      message_id: reply.id,
      project_name: 'Alpha',
      agent_name: 'Racine',
      agent_kind: 'dev',
      conversation_title: 'Explique',
      input_tokens: 100,
      outcome: 'complete',
    });
    expect(row!.output_tokens).toBeGreaterThan(0);
    expect(row!.duration_ms).toEqual(expect.any(Number));
    expect(row!.first_token_ms).toEqual(expect.any(Number));
  });

  it('inscrit aussi les échecs, les arrêts et les limites du forfait', async () => {
    const { root, conv } = setup();
    const failed = conv(root.id, '[erreur] [limite]');
    const generation = manager();
    await generation.start(failed.id);
    await generation.settled(failed.id);
    const slow = conv(root.id, '[lent]');
    await generation.start(slow.id);
    await new Promise((r) => setTimeout(r, 30));
    generation.cancel(slow.id);
    await generation.settled(slow.id);

    expect(rows().map((r) => [r.outcome, r.error_kind])).toEqual([
      ['error', 'rate_limit'],
      ['stopped', null],
    ]);
    const limits = db.prepare('SELECT * FROM plan_limits').all() as Record<string, unknown>[];
    expect(limits).toHaveLength(1);
    expect(limits[0]).toMatchObject({
      engine: 'fake',
      status: 'allowed_warning',
      window_type: 'five_hour',
      utilization: 0.92,
    });
    expect(limits[0]!.resets_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('compte à part l’entrée lue et écrite dans le cache', async () => {
    const { root, conv } = setup();
    const c = conv(root.id);
    const engine: ChatProvider = {
      id: 'anthropic',
      label: 'Test',
      check: async () => undefined,
      stream: async (request) => ({
        blocks: [],
        text: 'ok',
        reasoning: '',
        stopReason: 'end_turn',
        refusalCategory: null,
        model: request.model,
        inputTokens: 10_000,
        cacheReadTokens: 7000,
        cacheWriteTokens: 2000,
        outputTokens: 40,
      }),
    };
    let t = 1_000;
    await metered(
      db,
      engine,
      { kind: 'reply', conversationId: c.id, messageId: null },
      () => (t += 250),
    ).stream(
      { model: 'claude-sonnet-5-5', system: '', messages: [], effort: null, maxTokens: 100 },
      { onText: () => undefined, onReasoning: () => undefined },
      new AbortController().signal,
    );
    expect(rows()[0]).toMatchObject({
      engine: 'anthropic',
      model: 'claude-sonnet-5-5',
      input_tokens: 1000,
      cache_read_tokens: 7000,
      cache_write_tokens: 2000,
      output_tokens: 40,
      duration_ms: 250,
    });
  });

  it('inscrit le titre rédigé par l’IA comme une requête « titre »', async () => {
    const { root, conv } = setup();
    const c = conv(root.id, 'Comment structurer le projet ?');
    const generation = manager();
    await generation.start(c.id);
    await generation.settled(c.id);
    await generateTitle(db, new FakeProvider(1), c.id);
    expect(rows().map((r) => [r.kind, r.model])).toEqual([
      ['reply', 'claude-opus-5-5'],
      ['title', 'claude-haiku-5-5'],
    ]);
  });

  it('ne bloque jamais la réponse si le journal ne peut pas être écrit', async () => {
    const { root, conv } = setup();
    const c = conv(root.id);
    db.exec('DROP TABLE usage_events');
    const engine = new FakeProvider(1);
    const result = await metered(db, engine, { kind: 'reply', conversationId: c.id, messageId: null }).stream(
      {
        model: 'claude-opus-5-5',
        system: '',
        messages: [{ role: 'user', content: 'x' }],
        effort: null,
        maxTokens: 10,
      },
      { onText: () => undefined, onReasoning: () => undefined },
      new AbortController().signal,
    );
    expect(result.text).toContain('Réponse simulée');
  });

  it('laisse passer les erreurs du moteur telles quelles', async () => {
    const engine: ChatProvider = {
      id: 'claude-code',
      label: 'Test',
      check: async () => undefined,
      stream: async () => {
        throw new ProviderError('overloaded', 'Surcharge');
      },
    };
    await expect(
      metered(db, engine, { kind: 'reply', conversationId: null, messageId: null }).stream(
        { model: 'claude-opus-5-5', system: '', messages: [], effort: null, maxTokens: 10 },
        { onText: () => undefined, onReasoning: () => undefined },
        new AbortController().signal,
      ),
    ).rejects.toThrow('Surcharge');
    expect(rows()[0]).toMatchObject({ outcome: 'error', error_kind: 'overloaded', project_name: '' });
  });
});

describe('rapport de consommation', () => {
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();

  it('borne la période en jours entiers et la compare à la précédente', () => {
    const { from, previous } = periodBounds(filter({ period: '7d' }), now);
    expect(localDay(from!)).toBe('2026-11-19');
    expect(from!.getHours()).toBe(0);
    expect(localDay(previous!.from)).toBe('2026-11-12');
    expect(previous!.to).toEqual(from);
    expect(periodBounds(filter({ period: 'all' }), now)).toMatchObject({ from: null, previous: null });
  });

  it('additionne les tokens, l’équivalent API et les compare à la période précédente', () => {
    const { root, conv } = setup();
    const c = conv(root.id);
    usage({ at: at(HOUR), conversationId: c.id, inputTokens: 1_000_000, outputTokens: 0 });
    usage({
      at: at(2 * DAY),
      conversationId: c.id,
      kind: 'title',
      model: 'claude-haiku-5-5',
      outputTokens: 10,
    });
    usage({ at: at(3 * DAY), conversationId: c.id, outcome: 'error', inputTokens: 0, outputTokens: 0 });
    usage({ at: at(10 * DAY), conversationId: c.id, inputTokens: 500 });
    usage({ at: at(40 * DAY), model: 'mystère' });

    const report = buildUsageReport(db, filter({ period: '7d' }), now);
    expect(report.totals).toMatchObject({
      requests: 3,
      replies: 2,
      titles: 1,
      conversations: 1,
      inputTokens: 1_001_000,
      outputTokens: 10,
      errors: 1,
      unpricedRequests: 0,
    });
    expect(report.totals.cost).toBeCloseTo(4 + (1000 * 0.1 + 10 * 0.5) / 1_000_000);
    expect(report.previous).toMatchObject({ requests: 1, inputTokens: 500, outputTokens: 500 });
    expect(report.granularity).toBe('day');
    expect(report.timeline).toHaveLength(7);
    expect(report.timeline.at(-1)).toMatchObject({ start: '2026-11-25', inputTokens: 1_000_000 });

    const all = buildUsageReport(db, filter({ period: 'all' }), now);
    expect(all.totals.requests).toBe(5);
    expect(all.totals.unpricedRequests).toBe(1);
    expect(all.previous).toBeNull();
    expect(all.byModel.find((s) => s.key === 'mystère')?.detail).toBe('tarif inconnu');
  });

  it('filtre par agent en incluant ses sous-agents, puis par moteur et par modèle', () => {
    const { root, sub, other, conv } = setup();
    usage({ at: at(HOUR), conversationId: conv(root.id).id });
    usage({ at: at(HOUR), conversationId: conv(sub.id).id, engine: 'anthropic' });
    usage({ at: at(HOUR), conversationId: conv(other.id).id, model: 'claude-sonnet-5-5' });
    usage({ at: at(HOUR), conversationId: conv(null).id });

    const byRoot = buildUsageReport(db, filter({ agentId: root.id }), now);
    expect(byRoot.byAgent.map((s) => s.label).sort()).toEqual(['Racine', 'Sous']);
    expect(buildUsageReport(db, filter({ agentId: sub.id }), now).totals.requests).toBe(1);
    expect(buildUsageReport(db, filter({ engine: 'anthropic' }), now).totals.requests).toBe(1);
    expect(buildUsageReport(db, filter({ model: 'claude-sonnet-5-5' }), now).byAgent[0]?.label).toBe('Autre');

    const report = buildUsageReport(db, filter(), now);
    expect(report.byAgent.find((s) => s.label === 'Conversations de projet')).toMatchObject({ color: null });
    expect(report.byType.map((s) => s.key).sort()).toEqual(['dev', 'none', 'review', 'tests']);
    expect(report.byType.find((s) => s.key === 'tests')?.color).toBe('tests');
    expect(report.byProject).toEqual([
      expect.objectContaining({ label: 'Alpha', color: 'orange', requests: 4, deleted: false }),
    ]);
    expect(report.options.agents.map((a) => a.name).sort()).toEqual(['Autre', 'Racine', 'Sous']);
    expect(report.options.engines).toEqual(['anthropic', 'claude-code']);
  });

  it('garde la consommation des projets, agents et conversations supprimés, sous leur ancien nom', () => {
    const { project, root, sub, conv } = setup();
    const kept = conv(sub.id, 'Conversation gardée');
    usage({ at: at(HOUR), conversationId: kept.id });
    const gone = conv(root.id, 'Conversation supprimée');
    usage({ at: at(HOUR), conversationId: gone.id, outputTokens: 9000 });
    removeConversation(db, gone.id);
    removeAgent(db, sub.id);

    let report = buildUsageReport(db, filter(), now);
    expect(report.byAgent.find((s) => s.label === 'Sous')).toMatchObject({ deleted: true, color: 'tests' });
    expect(report.topConversations[0]).toMatchObject({ title: 'Conversation supprimée', exists: false });

    removeProject(db, project.id);
    report = buildUsageReport(db, filter(), now);
    expect(report.totals.requests).toBe(2);
    expect(report.byProject).toEqual([expect.objectContaining({ label: 'Alpha', deleted: true })]);
    expect(report.options.projects).toEqual([]);
  });

  it('place chaque requête dans la carte de chaleur (jour de la semaine × heure locale)', () => {
    usage({ at: new Date(2026, 10, 23, 9, 30).toISOString() }); // lundi 9 h
    usage({ at: new Date(2026, 10, 25, 14, 5).toISOString(), inputTokens: 10, outputTokens: 0 }); // mercredi 14 h
    const { heatmap } = buildUsageReport(db, filter(), now);
    expect(heatmap.requests[0]![9]).toBe(1);
    expect(heatmap.requests[2]![14]).toBe(1);
    expect(heatmap.tokens[2]![14]).toBe(10);
    expect(heatmap.requests.flat().reduce((a, b) => a + b, 0)).toBe(2);
  });

  it('regroupe la courbe par semaine ou par mois sur les longues périodes', () => {
    usage({ at: at(80 * DAY) });
    usage({ at: at(DAY) });
    const quarter = buildUsageReport(db, filter({ period: '90d' }), now);
    expect(quarter.granularity).toBe('week');
    expect(new Date(`${quarter.timeline[0]!.start}T00:00:00`).getDay()).toBe(1);
    expect(quarter.timeline.reduce((n, b) => n + b.requests, 0)).toBe(2);
    const year = buildUsageReport(db, filter({ period: '365d' }), now);
    expect(year.granularity).toBe('month');
    expect(year.timeline.every((b) => b.start.endsWith('-01'))).toBe(true);
  });

  it('renvoie les limites du forfait de la période', () => {
    insertPlanLimit(db, {
      at: at(DAY),
      engine: 'claude-code',
      status: 'rejected',
      window: 'five_hour',
      resetsAt: at(DAY - 2 * HOUR),
      utilization: 1,
    });
    insertPlanLimit(db, {
      at: at(20 * DAY),
      engine: 'claude-code',
      status: 'rejected',
      window: null,
      resetsAt: null,
      utilization: null,
    });
    const report = buildUsageReport(db, filter({ period: '7d' }), now);
    expect(report.limits).toEqual([expect.objectContaining({ status: 'rejected', window: 'five_hour' })]);
    expect(buildUsageReport(db, filter({ engine: 'anthropic' }), now).limits).toEqual([]);
  });
});

describe('export CSV', () => {
  it('produit un fichier lisible par un tableur français', () => {
    const { root, conv } = setup();
    const c = conv(root.id, 'Titre ; avec "guillemets"');
    usage({ at: new Date(2026, 10, 25, 9, 5, 7).toISOString(), conversationId: c.id, durationMs: 1250 });
    const csv = usageCsv(db, filter(), now);
    expect(csv.startsWith('﻿Date;Requête;Moteur')).toBe(true);
    const [, line] = csv.split('\r\n');
    expect(line).toBe(
      '2026-11-25 09:05:07;Réponse;Claude Code (forfait);claude-opus-5-5;Alpha;Racine;' +
        '"Titre ; avec ""guillemets""";1000;0;0;500;1500;0,014;1,3;0,8;Terminée',
    );
    expect(csv).toContain(';Équivalent API (USD, indicatif);');
  });

  it('donne l’équivalent API dans la monnaie choisie', () => {
    const { root, conv } = setup();
    usage({ at: new Date(2026, 10, 25, 9, 5, 7).toISOString(), conversationId: conv(root.id, 'A').id });
    const euros = moneyFor('EUR', { EUR: 0.5, GBP: 0.25, date: '2026-12-03', source: 'ecb' });
    const [header, line] = usageCsv(db, filter(), now, euros).split('\r\n');
    expect(header).toContain(';Équivalent API (EUR, indicatif);');
    // 0,014 $ au taux de 0,5 € pour 1 $.
    expect(line).toContain(';1500;0,007;');
  });
});

describe('données de démonstration', () => {
  it('donne une consommation reproductible à l’exemple', () => {
    loadExample(db);
    const report = buildUsageReport(db, filter({ period: 'all' }));
    expect(report.totals.requests).toBeGreaterThan(100);
    expect(report.totals.titles).toBeGreaterThan(0);
    expect(report.limits.length).toBeGreaterThan(0);
    expect(report.byProject.length).toBeGreaterThan(1);
  });

  it('donne une requête par réponse au jeu de charge', () => {
    loadStressData(db, 30, 50);
    const replies = (
      db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE role = 'assistant'`).get() as { n: number }
    ).n;
    expect(buildUsageReport(db, filter({ period: 'all' })).totals.requests).toBe(replies);
  });
});
