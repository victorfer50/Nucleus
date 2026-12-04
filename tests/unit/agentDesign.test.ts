import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DESIGN_INTRO,
  designAgents,
  designMessages,
  designSystemPrompt,
  designUserPrompt,
  extractJson,
  sanitizePlan,
  type DesignContext,
} from '../../src/main/ai/agentDesigner';
import { FakeProvider } from '../../src/main/ai/fake';
import { metered } from '../../src/main/ai/metered';
import type { ChatProvider, ChatRequest, ChatResult } from '../../src/main/ai/provider';
import { openDatabase, type Db } from '../../src/main/db/connection';
import { MIGRATIONS, migrate } from '../../src/main/db/migrate';
import { listAgents } from '../../src/main/db/repositories/agents';
import { insertUsageEvent, type UsageInsert } from '../../src/main/db/repositories/usage';
import { listAgentTypes } from '../../src/main/domain/agentTypes';
import {
  configureAgent,
  createAgent,
  createAgentTeam,
  defaultSystemPrompt,
} from '../../src/main/domain/agents';
import { archiveProject, createProject, getProject, updateProject } from '../../src/main/domain/projects';
import { buildUsageReport, usageCsv } from '../../src/main/domain/usage';
import { UserError } from '../../src/main/errors';
import { agentDesignRequestSchema, agentTeamSchema } from '../../src/main/validation';
import { AGENT_DESIGN_MAX, ROOT_AGENT_DEFAULTS } from '../../src/shared/catalog';
import { DEFAULT_USAGE_FILTER, type Agent, type AgentPlan, type PlannedAgent } from '../../src/shared/types';
import { NOW, createTestDb, insertProject } from './helpers';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(() => db.close());

function setup() {
  const project = createProject(db, { name: 'Alpha', color: 'orange', icon: 'atom' });
  const root = createAgent(db, { projectId: project.id, parentId: null, name: 'Racine', kind: 'dev' });
  const sub = createAgent(db, { projectId: project.id, parentId: root.id, name: 'Sous', kind: 'tests' });
  const context = (parent: Agent | null = null): DesignContext => ({
    project: getProject(db, project.id),
    parent,
    agents: listAgents(db).filter((a) => a.projectId === project.id),
    types: listAgentTypes(db),
  });
  return { project, root, sub, context };
}

/** Agent tel que le moteur le renvoie (format JSON demandé). */
function raw(name: string, patch: Record<string, unknown> = {}) {
  return {
    name,
    type: 'dev',
    role: `Rôle de ${name}`,
    description: `Description de ${name}`,
    instructions: `Instructions de ${name}`,
    tools: ['fs.read'],
    permission: 'read',
    model: null,
    effort: null,
    subagents: [],
    ...patch,
  };
}

function planned(name: string, patch: Partial<PlannedAgent> = {}): PlannedAgent {
  return {
    key: name,
    name,
    kind: 'dev',
    role: '',
    description: '',
    instructions: `Instructions de ${name}`,
    tools: ['fs.read'],
    permissionMode: 'ask',
    model: null,
    effort: null,
    children: [],
    ...patch,
  };
}

const signal = () => new AbortController().signal;

/** Moteur bouchon : renvoie les réponses données, dans l'ordre, et garde les requêtes reçues. */
function scripted(...answers: Partial<ChatResult>[]) {
  const requests: ChatRequest[] = [];
  const provider: ChatProvider = {
    id: 'anthropic',
    label: 'Bouchon',
    check: async () => undefined,
    stream: async (request, handlers) => {
      requests.push(request);
      const answer = answers[Math.min(requests.length - 1, answers.length - 1)];
      const text = answer.text ?? '';
      handlers.onText(text);
      return {
        blocks: [],
        text,
        reasoning: '',
        stopReason: 'end_turn',
        refusalCategory: null,
        model: request.model,
        inputTokens: 100,
        outputTokens: 50,
        ...answer,
      };
    },
  };
  return { provider, requests };
}

/** Compte les requêtes reçues par un fournisseur. */
function counting(provider: ChatProvider) {
  const requests: ChatRequest[] = [];
  const wrapped: ChatProvider = {
    ...provider,
    check: (model) => provider.check(model),
    stream: (request, handlers, s) => {
      requests.push(request);
      return provider.stream(request, handlers, s);
    },
  };
  return { provider: wrapped, requests };
}

const options = (request: string, patch: Partial<Parameters<typeof designAgents>[2]> = {}) => ({
  model: 'claude-sonnet-5-5',
  request,
  refine: null,
  signal: signal(),
  ...patch,
});

describe('migration du journal (schéma 8)', () => {
  it('accepte les créations d’agents en gardant les requêtes déjà inscrites', async () => {
    const old = openDatabase(':memory:');
    await migrate(old, { migrations: MIGRATIONS.slice(0, 7) });
    insertProject(old, 'p1', 'Projet un');
    const event = (kind: UsageInsert['kind']): UsageInsert => ({
      at: NOW,
      kind,
      engine: 'claude-code',
      model: 'claude-opus-5-5',
      conversationId: null,
      messageId: null,
      projectId: 'p1',
      inputTokens: 1000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 500,
      durationMs: 4000,
      firstTokenMs: 800,
      outcome: 'complete',
      errorKind: null,
    });
    const kept = insertUsageEvent(old, event('reply'));
    expect(() => insertUsageEvent(old, event('agents'))).toThrow();

    expect(await migrate(old)).toEqual([8, 9, 10]);
    const rows = old.prepare('SELECT * FROM usage_events').all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: kept,
      kind: 'reply',
      project_id: 'p1',
      project_name: 'Projet un',
      input_tokens: 1000,
      output_tokens: 500,
    });
    insertUsageEvent(old, event('agents'));
    expect(() =>
      insertUsageEvent(old, { ...event('reply'), kind: 'autre' as UsageInsert['kind'] }),
    ).toThrow();
    const indexes = old
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'usage_events' ORDER BY name`,
      )
      .all() as { name: string }[];
    expect(indexes.map((i) => i.name).filter((n) => n.startsWith('idx_'))).toEqual([
      'idx_usage_agent',
      'idx_usage_at',
      'idx_usage_conversation',
      'idx_usage_message',
      'idx_usage_project',
    ]);
    old.close();
  });
});

describe('lecture de la réponse', () => {
  it('extrait l’objet JSON, même entouré de texte ou de balises de code', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Voici :\n```json\n{"a":{"b":[1,2]}}\n```\nBonne journée.')).toEqual({
      a: { b: [1, 2] },
    });
    expect(extractJson('Pas de JSON ici.')).toBeNull();
    expect(extractJson('{"a": 1,}')).toBeNull();
    expect(extractJson('} puis {')).toBeNull();
  });

  it('retrouve le type par identifiant, puis par nom, sinon le premier type (ou celui du parent)', () => {
    const { root, context } = setup();
    const plan = sanitizePlan(
      {
        summary: 'Équipe',
        agents: [
          raw('Un', { type: 'review' }),
          raw('Deux', { type: ' code review ' }),
          raw('Trois', { type: 'Developpement' }),
          raw('Quatre', { type: 'inconnu' }),
        ],
      },
      context(),
    );
    expect(plan?.agents.map((a) => a.kind)).toEqual(['review', 'review', 'dev', 'dev']);

    const parent = { ...root, kind: 'arch' };
    const sub = sanitizePlan({ summary: '', agents: [raw('Cinq', { type: '?' })] }, context(parent));
    expect(sub?.agents[0].kind).toBe('arch');
  });

  it('garde les seuls outils connus, ou ceux du type quand l’IA n’en donne pas', () => {
    const { context } = setup();
    const plan = sanitizePlan(
      {
        summary: '',
        agents: [
          raw('Un', { tools: ['git', 'rm -rf', 'fs.read', 42] }),
          raw('Deux', { type: 'tests', tools: null }),
          raw('Trois', { type: 'tests', tools: undefined }),
          raw('Quatre', { tools: [] }),
        ],
      },
      context(),
    );
    expect(plan?.agents.map((a) => a.tools)).toEqual([
      ['fs.read', 'git'],
      ['fs.read', 'fs.write', 'shell'],
      ['fs.read', 'fs.write', 'shell'],
      [],
    ]);
  });

  it('ne propose jamais le mode autonome et s’en tient au catalogue de modèles et d’efforts', () => {
    const { context } = setup();
    const plan = sanitizePlan(
      {
        summary: '',
        agents: [
          raw('Un', { permission: 'auto', model: 'gpt-9', effort: 'extrême' }),
          raw('Deux', { permission: ' read ', model: 'claude-opus-5-5', effort: 'high' }),
          raw('Trois', { permission: null, model: 12, effort: ['max'] }),
        ],
      },
      context(),
    );
    expect(plan?.agents.map((a) => [a.permissionMode, a.model, a.effort])).toEqual([
      ['ask', null, null],
      ['read', 'claude-opus-5-5', 'high'],
      ['ask', null, null],
    ]);
  });

  it('nettoie les noms, distingue les doublons et écarte les agents sans nom', () => {
    const { context } = setup();
    const plan = sanitizePlan(
      {
        summary: '  Une équipe\nsur deux lignes  ',
        agents: [
          raw('  Revue\n de code '),
          raw('revue de code'),
          raw('Revue de code'),
          raw('   '),
          raw('Long'.repeat(40)),
        ],
      },
      context(),
    );
    expect(plan?.summary).toBe('Une équipe sur deux lignes');
    expect(plan?.agents.map((a) => a.name)).toEqual([
      'Revue de code',
      'revue de code (2)',
      'Revue de code (3)',
      'Long'.repeat(20),
    ]);
    expect(new Set(plan?.agents.map((a) => a.key)).size).toBe(4);
  });

  it('rédige les instructions par défaut quand l’IA n’en donne pas', () => {
    const { context } = setup();
    const plan = sanitizePlan(
      { summary: '', agents: [raw('Veille', { instructions: '   ', role: 'Surveille les dépendances' })] },
      context(),
    );
    expect(plan?.agents[0].instructions).toBe(
      defaultSystemPrompt('Veille', 'Alpha', 'Surveille les dépendances'),
    );
  });

  it(`plafonne la proposition à ${AGENT_DESIGN_MAX} agents, sous-agents compris`, () => {
    const { context } = setup();
    const team = (prefix: string) =>
      raw(prefix, { subagents: [raw(`${prefix} 1`), raw(`${prefix} 2`), raw(`${prefix} 3`)] });
    const plan = sanitizePlan({ summary: '', agents: ['A', 'B', 'C', 'D', 'E'].map(team) }, context());
    expect(plan?.agents.map((a) => a.name)).toEqual(['A', 'B', 'C']);
    expect(plan?.agents.flatMap((a) => a.children).length).toBe(9);

    const flat = sanitizePlan(
      { summary: '', agents: Array.from({ length: 20 }, (_, i) => raw(`Agent ${i + 1}`)) },
      context(),
    );
    expect(flat?.agents).toHaveLength(AGENT_DESIGN_MAX);
  });

  it('ignore les sous-agents de sous-agents et ceux proposés pour un agent', () => {
    const { root, context } = setup();
    const answer = {
      summary: '',
      agents: [raw('Parent', { subagents: [raw('Enfant', { subagents: [raw('Petit-enfant')] })] })],
    };
    const plan = sanitizePlan(answer, context());
    expect(plan?.agents[0].children.map((c) => [c.name, c.children])).toEqual([['Enfant', []]]);
    expect(sanitizePlan(answer, context(root))?.agents[0].children).toEqual([]);
  });

  it('refuse une réponse qui n’a pas la forme attendue', () => {
    const { context } = setup();
    expect(sanitizePlan(null, context())).toBeNull();
    expect(sanitizePlan({ summary: 'x', agents: 'aucun' }, context())).toBeNull();
    expect(sanitizePlan({ summary: 'x', agents: [{ name: 3 }] }, context())).toBeNull();
    expect(sanitizePlan({ agents: [] }, context())).toEqual({ summary: '', agents: [] });
  });
});

describe('instructions envoyées au moteur', () => {
  it('présente les types, les outils et le format attendu', () => {
    const { root, context } = setup();
    const system = designSystemPrompt(context());
    expect(system.startsWith(DESIGN_INTRO)).toBe(true);
    expect(system).toContain('- review : Code Review (outils habituels : fs.read, git)');
    expect(system).toContain('- fs.read : ');
    expect(system).toContain('"subagents": []');
    expect(system).not.toContain('Un seul niveau');
    const sub = designSystemPrompt(context(root));
    expect(sub).toContain('Un seul niveau');
    expect(sub).toContain('« Racine »');
  });

  it('donne le projet, les agents existants et l’agent qui recevra les sous-agents', () => {
    const { project, root, context } = setup();
    updateProject(db, project.id, { description: 'Une API de réservation.' });
    configureAgent(db, root.id, { systemPrompt: 'Tu codes en TypeScript.\n'.repeat(200) });
    const parent = listAgents(db).find((a) => a.id === root.id) ?? root;
    const prompt = designUserPrompt(context(parent), '  Il faut une équipe de tests.  ');
    expect(prompt).toContain('Projet : « Alpha »');
    expect(prompt).toContain('Description du projet : Une API de réservation.');
    expect(prompt).toContain('Agents existants :\n- Racine (Développement)\n  - Sous (Tests)');
    expect(prompt).toContain('Agent qui recevra les sous-agents : « Racine » (Développement)');
    const extract = prompt.split('Ses instructions (extrait) : ')[1].split('\n\nBesoins')[0];
    expect(extract.length).toBeLessThanOrEqual(1500);
    expect(prompt.endsWith('Besoins de l’utilisateur :\nIl faut une équipe de tests.')).toBe(true);

    const empty = createProject(db, { name: 'Vide', color: 'violet', icon: 'atom' });
    expect(
      designUserPrompt({ project: empty, parent: null, agents: [], types: listAgentTypes(db) }, 'Besoin'),
    ).toContain('Agents existants :\n(aucun)');
  });

  it('renvoie la proposition précédente et la précision pour un affinage', () => {
    const { context } = setup();
    const plan: AgentPlan = {
      summary: 'Avant',
      agents: [planned('Revue', { kind: 'review', permissionMode: 'read', children: [planned('Sécurité')] })],
    };
    const messages = designMessages(context(), {
      request: 'Besoin',
      refine: { plan, note: ' Ajoute la doc ' },
    });
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(JSON.parse(messages[1].content as string)).toMatchObject({
      summary: 'Avant',
      agents: [{ name: 'Revue', type: 'review', permission: 'read', subagents: [{ name: 'Sécurité' }] }],
    });
    expect(messages[2].content).toContain('Ajoute la doc');
    expect(designMessages(context(), { request: 'Besoin', refine: null })).toHaveLength(1);
  });
});

describe('proposition par le moteur', () => {
  it('propose une équipe à deux niveaux avec le fournisseur simulé, en signalant la progression', async () => {
    const { context } = setup();
    const progress: number[] = [];
    const { provider, requests } = counting(new FakeProvider(0));
    const plan = await designAgents(
      provider,
      context(),
      options('Une API REST et ses tests', { onProgress: (n) => progress.push(n) }),
    );
    expect(plan.agents.map((a) => [a.name, a.kind, a.permissionMode])).toEqual([
      ['Développement API', 'dev', 'ask'],
      ['Revue de code', 'review', 'read'],
      ['Tests automatisés', 'tests', 'ask'],
    ]);
    expect(plan.agents[0].children.map((c) => [c.name, c.model, c.effort])).toEqual([
      ['Base de données', 'claude-haiku-5-5', null],
      ['Sécurité de l’API', 'claude-opus-5-5', 'high'],
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'medium', maxTokens: 24_000 });
    expect(progress.length).toBeGreaterThan(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });

  it('affine une proposition et propose des sous-agents pour un agent', async () => {
    const { root, context } = setup();
    const engine = new FakeProvider(0);
    const first = await designAgents(engine, context(), options('Une API'));
    const refined = await designAgents(
      engine,
      context(),
      options('Une API', { refine: { plan: first, note: 'Ajoute la documentation.' } }),
    );
    expect(refined.agents.map((a) => a.name)).toContain('Documentation technique');

    const sub = await designAgents(engine, context(root), options('Découper le travail'));
    expect(sub.agents.map((a) => [a.name, a.kind, a.children.length])).toEqual([
      ['Schéma de données', 'arch', 0],
      ['Requêtes SQL', 'dev', 0],
    ]);
  });

  it('redemande une fois une réponse illisible, puis invite à reformuler', async () => {
    const { context } = setup();
    const { provider, requests } = counting(new FakeProvider(0));
    const attempt = designAgents(provider, context(), options('Des agents [illisible]'));
    await expect(attempt).rejects.toBeInstanceOf(UserError);
    await expect(attempt).rejects.toThrow('pas renvoyé de proposition lisible');
    expect(requests).toHaveLength(2);
    const retry = requests[1].messages;
    expect(retry.at(-1)?.content).toContain('pas un objet JSON valide');
  });

  it('reprend une réponse coupée en demandant une équipe plus courte', async () => {
    const { context } = setup();
    const valid = JSON.stringify({ summary: 'Court', agents: [raw('Seul')] });
    const { provider, requests } = scripted(
      { text: '{"summary": "Long', stopReason: 'max_tokens' },
      { text: valid },
    );
    const plan = await designAgents(provider, context(), options('Beaucoup d’agents'));
    expect(plan.agents.map((a) => a.name)).toEqual(['Seul']);
    expect(requests).toHaveLength(2);
    expect(requests[1].messages.at(-1)?.content).toContain('coupée');
  });

  it('explique un refus, une proposition vide, ou l’absence de types', async () => {
    const { context } = setup();
    await expect(
      designAgents(scripted({ text: '', stopReason: 'refusal' }).provider, context(), options('x')),
    ).rejects.toThrow('refusé');
    await expect(
      designAgents(scripted({ text: '{"summary":"","agents":[]}' }).provider, context(), options('x')),
    ).rejects.toThrow('aucun agent');
    await expect(
      designAgents(new FakeProvider(0), { ...context(), types: [] }, options('x')),
    ).rejects.toThrow('Aucun type d’agent');
  });

  it('laisse passer les erreurs du moteur et l’annulation', async () => {
    const { context } = setup();
    await expect(designAgents(new FakeProvider(0), context(), options('x [erreur]'))).rejects.toMatchObject({
      kind: 'rate_limit',
    });
    const controller = new AbortController();
    const pending = designAgents(
      new FakeProvider(50),
      context(),
      options('x', { signal: controller.signal }),
    );
    controller.abort();
    await expect(pending).rejects.toThrow();
  });

  it('inscrit la proposition au journal de consommation, rattachée au projet et à l’agent', async () => {
    const { project, root, context } = setup();
    const engine = metered(db, new FakeProvider(0), {
      kind: 'agents',
      conversationId: null,
      messageId: null,
      projectId: project.id,
      agentId: root.id,
    });
    await designAgents(engine, context(root), options('Découper le travail'));
    const rows = db.prepare('SELECT * FROM usage_events').all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'agents',
      engine: 'fake',
      model: 'claude-sonnet-5-5',
      project_id: project.id,
      project_name: 'Alpha',
      agent_id: root.id,
      agent_name: 'Racine',
      conversation_id: null,
      conversation_title: null,
      outcome: 'complete',
    });

    const now = Date.now();
    const report = buildUsageReport(db, { ...DEFAULT_USAGE_FILTER, projectId: project.id }, now);
    expect(report.totals).toMatchObject({ requests: 1, designs: 1, replies: 0, titles: 0, conversations: 0 });
    expect(usageCsv(db, DEFAULT_USAGE_FILTER, now)).toContain(';Création d’agents;');
  });
});

describe('création de l’équipe proposée', () => {
  it('crée les agents et leurs sous-agents avec les réglages proposés, à la suite des agents existants', () => {
    const { project, root } = setup();
    const created = createAgentTeam(db, {
      projectId: project.id,
      parentId: null,
      agents: [
        planned('API', {
          role: 'Code l’API',
          tools: ['fs.read', 'fs.write'],
          children: [
            planned('Base', { model: 'claude-haiku-5-5' }),
            planned('Sécurité', { permissionMode: 'read' }),
          ],
        }),
        planned('Revue', { kind: 'review', permissionMode: 'read', model: 'claude-opus-5-5', effort: 'max' }),
      ],
    });
    expect(created.map((a) => [a.name, a.parentId === null])).toEqual([
      ['API', true],
      ['Base', false],
      ['Sécurité', false],
      ['Revue', true],
    ]);
    const [api, base, security, review] = created;
    expect(base.parentId).toBe(api.id);
    expect(security.parentId).toBe(api.id);
    expect(api.config).toMatchObject({
      model: ROOT_AGENT_DEFAULTS.model,
      effort: ROOT_AGENT_DEFAULTS.effort,
      maxTokens: ROOT_AGENT_DEFAULTS.maxTokens,
      systemPrompt: 'Instructions de API',
      permissionMode: 'ask',
      tools: ['fs.read', 'fs.write'],
    });
    expect(base.config).toMatchObject({ model: 'claude-haiku-5-5', effort: null, maxTokens: null });
    expect(security.config).toMatchObject({ model: null, permissionMode: 'read' });
    expect(review).toMatchObject({ kind: 'review' });
    expect(review.config).toMatchObject({ model: 'claude-opus-5-5', effort: 'max', permissionMode: 'read' });

    const roots = listAgents(db)
      .filter((a) => a.projectId === project.id && a.parentId === null)
      .sort((a, b) => a.position - b.position);
    expect(roots.map((a) => a.id)).toEqual([root.id, api.id, review.id]);
  });

  it('applique les réglages par défaut choisis et rédige les instructions manquantes', () => {
    const { project } = setup();
    const [agent] = createAgentTeam(
      db,
      {
        projectId: project.id,
        parentId: null,
        agents: [planned('Veille', { role: 'Surveille', instructions: '  ' })],
      },
      { model: 'claude-sonnet-5-5', effort: 'low', maxTokens: 8000 },
    );
    expect(agent.config).toMatchObject({
      model: 'claude-sonnet-5-5',
      effort: 'low',
      maxTokens: 8000,
      systemPrompt: defaultSystemPrompt('Veille', 'Alpha', 'Surveille'),
    });
  });

  it('ajoute des sous-agents à un agent, qui héritent de son modèle', () => {
    const { project, root, sub } = setup();
    const created = createAgentTeam(db, {
      projectId: project.id,
      parentId: root.id,
      agents: [planned('Schéma'), planned('Requêtes', { effort: 'low' })],
    });
    expect(created.map((a) => [a.parentId, a.config.model, a.config.maxTokens, a.config.effort])).toEqual([
      [root.id, null, null, null],
      [root.id, null, null, 'low'],
    ]);
    const children = listAgents(db)
      .filter((a) => a.parentId === root.id)
      .sort((a, b) => a.position - b.position);
    expect(children.map((a) => a.id)).toEqual([sub.id, ...created.map((a) => a.id)]);
  });

  it('ne crée rien si un agent est invalide, et refuse les cas hors hiérarchie', () => {
    const { project, root } = setup();
    const before = listAgents(db).length;
    expect(() =>
      createAgentTeam(db, {
        projectId: project.id,
        parentId: null,
        agents: [planned('Valide'), planned('Type disparu', { kind: 'disparu' })],
      }),
    ).toThrow();
    expect(listAgents(db)).toHaveLength(before);

    expect(() =>
      createAgentTeam(db, {
        projectId: project.id,
        parentId: root.id,
        agents: [planned('Parent', { children: [planned('Enfant')] })],
      }),
    ).toThrow('ne peuvent pas avoir de sous-agents');

    const other = createProject(db, { name: 'Bêta', color: 'violet', icon: 'atom' });
    expect(() =>
      createAgentTeam(db, { projectId: other.id, parentId: root.id, agents: [planned('Ailleurs')] }),
    ).toThrow();

    archiveProject(db, project.id);
    expect(() =>
      createAgentTeam(db, { projectId: project.id, parentId: null, agents: [planned('Tard')] }),
    ).toThrow('archivé');
    expect(listAgents(db)).toHaveLength(before);
  });
});

describe('vérification des demandes', () => {
  const team = (agents: PlannedAgent[], parentId: string | null = null) =>
    agentTeamSchema.safeParse({ projectId: 'p1', parentId, agents });
  const messageOf = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
    result.error?.issues[0]?.message;

  it('accepte une équipe proposée et refuse ce que l’IA n’a pas le droit de créer', () => {
    expect(team([planned('A', { children: [planned('B')] })]).success).toBe(true);
    expect(messageOf(team([]))).toBe('Choisissez au moins un agent.');
    expect(team([planned('A', { permissionMode: 'auto' as never })]).success).toBe(false);
    expect(team([planned('A', { children: [planned('B', { children: [planned('C')] })] })]).success).toBe(
      false,
    );
    expect(team([planned('A', { tools: ['rm' as never] })]).success).toBe(false);
    expect(team([planned('   ')]).success).toBe(false);
    const full = Array.from({ length: 4 }, (_, i) =>
      planned(`A${i}`, { children: [planned(`B${i}`), planned(`C${i}`)] }),
    );
    expect(team(full).success).toBe(true);
    const many = Array.from({ length: 5 }, (_, i) =>
      planned(`A${i}`, { children: [planned(`B${i}`), planned(`C${i}`)] }),
    );
    expect(messageOf(team(many))).toBe(`${AGENT_DESIGN_MAX} agents au plus, sous-agents compris.`);
    expect(team([planned('A', { extra: 1 } as never)]).success).toBe(false);
  });

  it('vérifie la demande et l’éventuel affinage', () => {
    const request = (patch: Record<string, unknown>) =>
      agentDesignRequestSchema.safeParse({
        requestId: 'r1',
        projectId: 'p1',
        parentId: null,
        request: 'Une API',
        refine: null,
        ...patch,
      });
    expect(request({}).success).toBe(true);
    expect(messageOf(request({ request: '   ' }))).toBe('Décrivez vos besoins.');
    expect(messageOf(request({ request: 'x'.repeat(4001) }))).toBe('Cette demande est trop longue.');
    expect(
      request({ refine: { plan: { summary: 'S', agents: [planned('A')] }, note: 'Plus court' } }).success,
    ).toBe(true);
    expect(messageOf(request({ refine: { plan: { summary: 'S', agents: [] }, note: ' ' } }))).toBe(
      'Décrivez vos besoins.',
    );
  });
});
