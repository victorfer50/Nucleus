import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildReplyContext } from '../../src/main/ai/context';
import { openDatabase, type Db } from '../../src/main/db/connection';
import { MIGRATIONS, migrate } from '../../src/main/db/migrate';
import { listAgents } from '../../src/main/db/repositories/agents';
import { loadExample } from '../../src/main/db/seed';
import { configureAgent, createAgent, updateAgent } from '../../src/main/domain/agents';
import {
  createAgentType,
  getAgentType,
  listAgentTypes,
  removeAgentType,
  reorderAgentTypes,
  updateAgentType,
} from '../../src/main/domain/agentTypes';
import { createConversation } from '../../src/main/domain/conversations';
import { createProject, removeProject } from '../../src/main/domain/projects';
import { UserError } from '../../src/main/errors';
import { DEFAULT_AGENT_TYPES } from '../../src/shared/catalog';
import { createTestDb, insertAgent, insertProject } from './helpers';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(() => {
  db.close();
});

const project = (name = 'Projet') => createProject(db, { name, color: 'violet', icon: 'atom' });

describe('migration des types d’agent (schéma 5)', () => {
  it('recopie les six types d’origine sans toucher aux agents existants', async () => {
    const old = openDatabase(':memory:');
    await migrate(old, { migrations: MIGRATIONS.slice(0, 4) });
    insertProject(old, 'p1');
    insertAgent(old, 'a1', 'p1');
    old.prepare(`UPDATE agents SET kind = 'tests' WHERE id = 'a1'`).run();
    insertAgent(old, 'a2', 'p1');
    // Type écrit à la main dans la base : il devient un type à part entière.
    old.prepare(`UPDATE agents SET kind = 'maison' WHERE id = 'a2'`).run();

    expect(await migrate(old)).toEqual([5, 6, 7, 8, 9, 10]);
    const types = listAgentTypes(old);
    expect(
      types.slice(0, 6).map(({ id, name, color, icon, tools }) => ({ id, name, color, icon, tools })),
    ).toEqual(DEFAULT_AGENT_TYPES.map((t) => ({ ...t, tools: [...t.tools] })));
    expect(types.find((t) => t.id === 'tests')?.agentCount).toBe(1);
    expect(types.find((t) => t.id === 'maison')).toMatchObject({
      name: 'maison',
      agentCount: 1,
      icon: 'hex',
    });
    expect(listAgents(old).map((a) => a.kind)).toEqual(['tests', 'maison']);
    old.close();
  });

  it('la base refuse un type inconnu et la suppression d’un type utilisé', () => {
    insertProject(db, 'p1');
    expect(() =>
      db
        .prepare(
          `INSERT INTO agents (id, project_id, name, kind, created_at, updated_at) VALUES ('x', 'p1', 'x', 'inconnu', '', '')`,
        )
        .run(),
    ).toThrow(/unknown agent type/);
    insertAgent(db, 'a1', 'p1');
    expect(() => db.prepare(`UPDATE agents SET kind = 'inconnu' WHERE id = 'a1'`).run()).toThrow(
      /unknown agent type/,
    );
    expect(() => db.prepare(`DELETE FROM agent_types WHERE id = 'dev'`).run()).toThrow(/in use/);
  });
});

describe('gestion des types d’agent', () => {
  it('crée un type au bout de la liste, avec un nom unique sans tenir compte des accents', () => {
    const type = createAgentType(db, {
      name: 'Sécurité',
      color: 'magenta',
      icon: 'shield',
      tools: ['fs.read'],
    });
    expect(type).toMatchObject({ name: 'Sécurité', position: 6, agentCount: 0, instructions: '' });
    expect(listAgentTypes(db).at(-1)?.id).toBe(type.id);
    expect(() =>
      createAgentType(db, { name: 'developpement', color: 'cyan', icon: 'code', tools: [] }),
    ).toThrow(/déjà « Développement »/);
  });

  it('modifie nom, apparence, outils et instructions', () => {
    const type = updateAgentType(db, 'docs', {
      name: 'Rédaction',
      color: 'orange',
      icon: 'book',
      tools: ['fs.read', 'fs.read', 'web'],
      instructions: 'Écris pour des débutants.',
    });
    expect(type).toMatchObject({
      name: 'Rédaction',
      color: 'orange',
      tools: ['fs.read', 'web'],
      instructions: 'Écris pour des débutants.',
    });
    // Garder son propre nom (même avec une autre casse) est permis ; prendre celui d'un autre, non.
    expect(updateAgentType(db, 'docs', { name: 'rédaction' }).name).toBe('rédaction');
    expect(() => updateAgentType(db, 'docs', { name: 'Tests' })).toThrow(UserError);
    expect(() => updateAgentType(db, 'absent', { name: 'X' })).toThrow(/n’existe plus/);
  });

  it('change l’ordre de la liste, à condition de recevoir chaque type une fois', () => {
    const ids = listAgentTypes(db).map((t) => t.id);
    const reversed = [...ids].reverse();
    expect(reorderAgentTypes(db, reversed).map((t) => t.id)).toEqual(reversed);
    expect(() => reorderAgentTypes(db, ids.slice(1))).toThrow(UserError);
    expect(() => reorderAgentTypes(db, [...ids.slice(1), ids[1]!])).toThrow(UserError);
  });

  it('refuse de supprimer un type utilisé, en disant par combien d’agents et dans quels projets', () => {
    const alpha = project('Alpha');
    const beta = project('Beta');
    const root = createAgent(db, { projectId: alpha.id, parentId: null, name: 'A', kind: 'review' });
    createAgent(db, { projectId: alpha.id, parentId: root.id, name: 'B', kind: 'review' });
    createAgent(db, { projectId: beta.id, parentId: null, name: 'C', kind: 'review' });
    expect(() => removeAgentType(db, 'review')).toThrow(
      '« Code Review » est utilisé par 3 agents dans les projets « Alpha », « Beta ». Changez d’abord leur type pour pouvoir le supprimer.',
    );

    // Une fois plus utilisé (projet supprimé, type changé), il se supprime.
    removeProject(db, beta.id);
    updateAgent(db, root.id, { kind: 'dev' });
    expect(() => removeAgentType(db, 'review')).toThrow(/1 agent dans le projet « Alpha »/);
    const sub = listAgents(db).find((a) => a.name === 'B')!;
    updateAgent(db, sub.id, { kind: 'dev' });
    removeAgentType(db, 'review');
    expect(listAgentTypes(db).map((t) => t.id)).not.toContain('review');
  });

  it('garde toujours au moins un type', () => {
    for (const id of ['review', 'arch', 'docs', 'evo', 'tests']) removeAgentType(db, id);
    expect(() => removeAgentType(db, 'dev')).toThrow(/au moins un type/);
  });
});

describe('agents et types', () => {
  it('un nouvel agent reçoit les outils de son type ; un type inconnu est refusé', () => {
    const p = project();
    const type = createAgentType(db, {
      name: 'Veille',
      color: 'jaune',
      icon: 'globe',
      tools: ['web', 'fs.read'],
    });
    const agent = createAgent(db, { projectId: p.id, parentId: null, name: 'Veilleur', kind: type.id });
    expect(agent.kind).toBe(type.id);
    expect(agent.config.tools.sort()).toEqual(['fs.read', 'web']);
    expect(getAgentType(db, type.id).agentCount).toBe(1);

    // Changer les outils du type ne modifie pas les agents existants.
    updateAgentType(db, type.id, { tools: [] });
    expect(listAgents(db)[0]!.config.tools.sort()).toEqual(['fs.read', 'web']);

    expect(() => createAgent(db, { projectId: p.id, parentId: null, name: 'X', kind: 'absent' })).toThrow(
      /type d’agent n’existe plus/,
    );
    expect(() => updateAgent(db, agent.id, { kind: 'absent' })).toThrow(/type d’agent n’existe plus/);
    expect(listAgents(db)[0]!.kind).toBe(type.id);
  });

  it('envoie les instructions communes à tous, puis celles du type, puis celles de l’agent', () => {
    const p = project();
    const agent = createAgent(db, { projectId: p.id, parentId: null, name: 'Testeur', kind: 'tests' });
    configureAgent(db, agent.id, { systemPrompt: 'Tu testes l’API.' });
    const conversation = createConversation(db, { projectId: p.id, agentId: agent.id, text: 'Bonjour' });
    const system = () =>
      buildReplyContext(db, conversation.id, undefined, { commonInstructions: 'Réponds en français.' })
        .request.system;

    expect(system()).toBe('Réponds en français.\n\nTu testes l’API.');
    updateAgentType(db, 'tests', { instructions: '  Écris un test par cas limite.  ' });
    expect(system()).toBe('Réponds en français.\n\nÉcris un test par cas limite.\n\nTu testes l’API.');

    // Un autre type : ses instructions ne s'appliquent pas à cet agent.
    updateAgentType(db, 'dev', { instructions: 'Instructions des développeurs.' });
    expect(system()).not.toContain('développeurs');

    // Les conversations de projet ne reçoivent que les instructions communes à tous.
    const projectLevel = createConversation(db, { projectId: p.id, agentId: null, text: 'Bonjour' });
    const projectSystem = buildReplyContext(db, projectLevel.id, undefined, {
      commonInstructions: 'Réponds en français.',
    }).request.system;
    expect(projectSystem).not.toContain('cas limite');
  });

  it('l’exemple recrée les types d’origine supprimés dont il a besoin', () => {
    for (const id of ['review', 'tests']) removeAgentType(db, id);
    createAgentType(db, { name: 'Tests', color: 'cyan', icon: 'flask', tools: [] });
    expect(loadExample(db)).toBe(true);
    const names = listAgentTypes(db).map((t) => t.name);
    expect(names).toContain('Code Review');
    // Un type du même nom existe déjà : celui de l'exemple est distingué.
    expect(names).toContain('Tests (exemple)');
    expect(listAgents(db).every((a) => getAgentType(db, a.kind))).toBe(true);
  });
});
