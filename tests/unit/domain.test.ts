import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TYPES } from '../../src/shared/catalog';
import type { Db } from '../../src/main/db/connection';
import { listAgents } from '../../src/main/db/repositories/agents';
import { listProjects } from '../../src/main/db/repositories/projects';
import {
  agentRemovalImpact,
  configureAgent,
  createAgent,
  getAgent,
  moveAgent,
  removeAgent,
  updateAgent,
} from '../../src/main/domain/agents';
import {
  archiveProject,
  createProject,
  projectRemovalImpact,
  removeProject,
  restoreProject,
  updateProject,
} from '../../src/main/domain/projects';
import {
  agentConfigPatchSchema,
  agentPatchSchema,
  newAgentSchema,
  newProjectSchema,
} from '../../src/main/validation';
import { createTestDb, insertConversation, insertMessage } from './helpers';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(() => db.close());

const project = (name = 'Projet') => createProject(db, { name, color: 'violet', icon: 'atom' });
const agent = (projectId: string, parentId: string | null, name = 'Agent') =>
  createAgent(db, { projectId, parentId, name, kind: 'dev' });

describe('projets', () => {
  it('ajoute chaque nouveau projet au bout de l’orbite', () => {
    const a = project('A');
    const b = project('B');
    expect([a.position, b.position]).toEqual([0, 1]);
    expect(listProjects(db).map((p) => p.name)).toEqual(['A', 'B']);
  });

  it('modifie seulement les champs fournis', () => {
    const p = createProject(db, { name: 'A', description: 'Desc', color: 'violet', icon: 'atom' });
    const next = updateProject(db, p.id, { color: 'cyan' });
    expect(next).toMatchObject({ name: 'A', description: 'Desc', color: 'cyan', icon: 'atom' });
    expect(() => updateProject(db, 'inconnu', { name: 'X' })).toThrow(/n’existe plus/);
  });

  it('archive et restaure sans rien perdre', () => {
    const p = project();
    agent(p.id, null);
    expect(archiveProject(db, p.id).status).toBe('archived');
    const row = db.prepare('SELECT archived_at FROM projects WHERE id = ?').get(p.id) as {
      archived_at: string | null;
    };
    expect(row.archived_at).not.toBeNull();
    expect(restoreProject(db, p.id).status).toBe('active');
    expect(listAgents(db)).toHaveLength(1);
  });

  it('refuse d’ajouter un agent à un projet archivé', () => {
    const p = project();
    archiveProject(db, p.id);
    expect(() => agent(p.id, null)).toThrow(/archivé/);
  });

  it('supprime définitivement le projet, ses agents, ses conversations et leurs messages', () => {
    const p = project();
    const other = project('Autre');
    const root = agent(p.id, null);
    const sub = agent(p.id, root.id);
    agent(other.id, null);
    insertConversation(db, 'c1', p.id, sub.id);
    insertConversation(db, 'c2', p.id, null);
    insertMessage(db, 'm1', 'c1', 'bonjour');

    expect(projectRemovalImpact(db, p.id)).toEqual({ agents: 2, conversations: 2 });
    expect(removeProject(db, p.id)).toEqual({ agents: 2, conversations: 2 });

    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect(listProjects(db).map((x) => x.name)).toEqual(['Autre']);
    expect(count('agents')).toBe(1);
    expect(count('agent_configurations')).toBe(1);
    expect(count('conversations')).toBe(0);
    expect(count('messages')).toBe(0);
  });
});

describe('agents et sous-agents', () => {
  it('donne des réglages par défaut à un agent racine et fait hériter les sous-agents', () => {
    const p = project('Projet Omega');
    const root = createAgent(db, {
      projectId: p.id,
      parentId: null,
      name: 'Racine',
      kind: 'tests',
      role: 'Teste',
    });
    const sub = agent(p.id, root.id, 'Sous');

    expect(root.config).toMatchObject({ model: 'claude-opus-5-5', effort: 'high', maxTokens: 16000 });
    expect(root.config.tools).toEqual(DEFAULT_AGENT_TYPES.find((t) => t.id === 'tests')!.tools);
    expect(root.config.systemPrompt).toContain('« Racine »');
    expect(root.config.systemPrompt).toContain('« Projet Omega »');
    expect(root.config.systemPrompt).toContain('Rôle : Teste');
    expect(sub.config).toMatchObject({ model: null, effort: null, maxTokens: null });
    expect(sub.parentId).toBe(root.id);
  });

  it('range les frères dans l’ordre de création, sur plusieurs niveaux', () => {
    const p = project();
    const root = agent(p.id, null);
    const a = agent(p.id, root.id, 'a');
    const b = agent(p.id, root.id, 'b');
    const deep = agent(p.id, b.id, 'deep');
    const deeper = agent(p.id, deep.id, 'deeper');
    expect([a.position, b.position]).toEqual([0, 1]);
    expect(agent(p.id, null, 'second').position).toBe(1);
    expect(getAgent(db, deeper.id).parentId).toBe(deep.id);
  });

  it('refuse un parent d’un autre projet', () => {
    const p = project();
    const other = project('Autre');
    const foreign = agent(other.id, null);
    expect(() => agent(p.id, foreign.id)).toThrow(/même projet/);
  });

  it('met à jour le profil et la configuration, null remettant l’héritage', () => {
    const p = project();
    const root = agent(p.id, null);
    expect(updateAgent(db, root.id, { name: 'Renommé', status: 'paused' })).toMatchObject({
      name: 'Renommé',
      status: 'paused',
    });

    const configured = configureAgent(db, root.id, {
      model: 'claude-sonnet-5-5',
      effort: null,
      maxTokens: 8000,
      tools: ['web', 'git', 'web'],
      permissionMode: 'read',
      systemPrompt: 'Nouveau',
    });
    expect(configured.config).toMatchObject({
      model: 'claude-sonnet-5-5',
      effort: null,
      maxTokens: 8000,
      permissionMode: 'read',
      systemPrompt: 'Nouveau',
    });
    expect([...configured.config.tools].sort()).toEqual(['git', 'web']);

    // Un patch partiel ne touche pas au reste.
    const partial = configureAgent(db, root.id, { model: null });
    expect(partial.config).toMatchObject({ model: null, maxTokens: 8000, systemPrompt: 'Nouveau' });
  });

  it('déplace un agent sans jamais créer de cycle', () => {
    const p = project();
    const root = agent(p.id, null, 'root');
    const child = agent(p.id, root.id, 'child');
    const grandChild = agent(p.id, child.id, 'grandChild');
    const sibling = agent(p.id, null, 'sibling');

    expect(() => moveAgent(db, root.id, root.id)).toThrow(/lui-même/);
    expect(() => moveAgent(db, root.id, grandChild.id)).toThrow(/sous-agents/);

    // Sous un autre agent : il passe au bout de l'éventail et garde sa branche.
    const moved = moveAgent(db, child.id, sibling.id);
    expect(moved.parentId).toBe(sibling.id);
    expect(getAgent(db, grandChild.id).parentId).toBe(child.id);

    // À la racine du projet.
    expect(moveAgent(db, grandChild.id, null)).toMatchObject({ parentId: null, position: 2 });
  });

  it('refuse un déplacement vers un autre projet', () => {
    const p = project();
    const other = project('Autre');
    const a = agent(p.id, null);
    const foreign = agent(other.id, null);
    expect(() => moveAgent(db, a.id, foreign.id)).toThrow(/même projet/);
  });

  it('supprime une branche mais conserve ses conversations avec le nom de l’agent', () => {
    const p = project();
    const root = agent(p.id, null, 'Agent Dév');
    const sub = agent(p.id, root.id, 'Sous-agent Tests');
    const kept = agent(p.id, null, 'Autre');
    insertConversation(db, 'c-root', p.id, root.id);
    insertConversation(db, 'c-sub', p.id, sub.id);
    insertConversation(db, 'c-other', p.id, kept.id);
    insertMessage(db, 'm1', 'c-sub', 'historique');

    expect(agentRemovalImpact(db, root.id)).toEqual({ agents: 2, conversations: 2 });
    expect(removeAgent(db, root.id)).toEqual({ agents: 2, conversations: 2 });

    expect(listAgents(db).map((a) => a.name)).toEqual(['Autre']);
    const conversations = db
      .prepare('SELECT id, project_id, agent_id, agent_name_snapshot FROM conversations ORDER BY id')
      .all();
    expect(conversations).toEqual([
      { id: 'c-other', project_id: p.id, agent_id: kept.id, agent_name_snapshot: null },
      { id: 'c-root', project_id: p.id, agent_id: null, agent_name_snapshot: 'Agent Dév' },
      { id: 'c-sub', project_id: p.id, agent_id: null, agent_name_snapshot: 'Sous-agent Tests' },
    ]);
    expect((db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(1);
  });
});

describe('validation des données reçues de l’interface', () => {
  it('nettoie les noms et refuse un nom vide', () => {
    expect(newProjectSchema.parse({ name: '  Projet  ', color: 'cyan', icon: 'bolt' })).toEqual({
      name: 'Projet',
      color: 'cyan',
      icon: 'bolt',
    });
    expect(newProjectSchema.safeParse({ name: '   ', color: 'cyan', icon: 'bolt' }).success).toBe(false);
  });

  it('refuse les valeurs hors catalogue et les champs inconnus', () => {
    expect(newProjectSchema.safeParse({ name: 'P', color: 'rose', icon: 'bolt' }).success).toBe(false);
    expect(
      newAgentSchema.safeParse({ projectId: 'p', parentId: null, name: 'A', kind: 'dev', admin: true })
        .success,
    ).toBe(false);
    expect(agentPatchSchema.safeParse({ projectId: 'autre' }).success).toBe(false);
    expect(agentConfigPatchSchema.safeParse({ tools: ['rm -rf'] }).success).toBe(false);
    expect(agentConfigPatchSchema.safeParse({ model: 'Modèle; DROP TABLE' }).success).toBe(false);
    expect(agentConfigPatchSchema.safeParse({ maxTokens: 0 }).success).toBe(false);
    expect(agentConfigPatchSchema.parse({ model: null, effort: null, maxTokens: null })).toEqual({
      model: null,
      effort: null,
      maxTokens: null,
    });
  });
});
