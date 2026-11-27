import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../../src/main/db/connection';
import { MIGRATIONS, migrate } from '../../src/main/db/migrate';
import { ftsQuery } from '../../src/main/db/repositories/conversations';
import { loadExample } from '../../src/main/db/seed';
import { insertStressConversations } from '../../src/main/db/seedConversations';
import { createAgent, removeAgent } from '../../src/main/domain/agents';
import {
  conversationStats,
  createConversation,
  getConversation,
  listConversations,
  listMessages,
  removeConversation,
  renameConversation,
  searchConversations,
  sendMessage,
  setConversationArchived,
  setConversationPinned,
} from '../../src/main/domain/conversations';
import { archiveProject, createProject } from '../../src/main/domain/projects';
import { HIGHLIGHT_END, HIGHLIGHT_START } from '../../src/shared/types';
import { DEFAULT_CONVERSATION_TITLE, foldText, titleFromMessage } from '../../src/shared/text';
import { createTestDb, NOW } from './helpers';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(() => db.close());

function setup() {
  const project = createProject(db, { name: 'Projet', color: 'violet', icon: 'atom' });
  const other = createProject(db, { name: 'Autre', color: 'cyan', icon: 'bolt' });
  const agent = createAgent(db, { projectId: project.id, parentId: null, name: 'Agent', kind: 'dev' });
  const sub = createAgent(db, {
    projectId: project.id,
    parentId: agent.id,
    name: 'Sous-agent',
    kind: 'tests',
  });
  const sibling = createAgent(db, { projectId: project.id, parentId: null, name: 'Voisin', kind: 'docs' });
  return { project, other, agent, sub, sibling };
}

const say = (projectId: string, agentId: string | null, text: string) =>
  createConversation(db, { projectId, agentId, text });

describe('textes', () => {
  it('replie accents, casse et ligatures', () => {
    expect(foldText('Éléphant ŒUVRE Ça déjà')).toBe('elephant oeuvre ca deja');
  });

  it('tire un titre court du premier message', () => {
    expect(titleFromMessage('  Bonjour\nseconde ligne')).toBe('Bonjour');
    expect(titleFromMessage('   ')).toBe(DEFAULT_CONVERSATION_TITLE);
    const long = titleFromMessage(
      'Peux-tu relire la configuration du pipeline de déploiement continu et proposer des améliorations ?',
    );
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith('…')).toBe(true);
  });

  it('protège la requête plein texte contre les opérateurs FTS5', () => {
    expect(ftsQuery('Déploiement "OR" NEAR(api')).toBe('"deploiement"* "or"* "near"* "api"*');
    expect(ftsQuery('  ?! ')).toBeNull();
  });
});

describe('conversations', () => {
  it('crée la conversation avec son premier message et en tire son titre', () => {
    const { project, agent } = setup();
    const c = say(project.id, agent.id, 'Revoir le schéma des commandes');
    expect(c).toMatchObject({ title: 'Revoir le schéma des commandes', messageCount: 1, pinned: false });
    expect(listMessages(db, c.id, null).items.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Revoir le schéma des commandes'],
    ]);
  });

  it('refuse un agent d’un autre projet et un projet archivé', () => {
    const { project, other, agent } = setup();
    expect(() => say(other.id, agent.id, 'x')).toThrow(/n’appartient pas/);
    archiveProject(db, project.id);
    expect(() => say(project.id, agent.id, 'x')).toThrow(/archivé/);
  });

  it('filtre par portée : projet, agent avec ses sous-agents, tout sauf les projets archivés', () => {
    const { project, other, agent, sub, sibling } = setup();
    const onAgent = say(project.id, agent.id, 'agent');
    const onSub = say(project.id, sub.id, 'sous-agent');
    const onSibling = say(project.id, sibling.id, 'voisin');
    const onProject = say(project.id, null, 'projet');
    const elsewhere = say(other.id, null, 'ailleurs');
    const ids = (scope: Parameters<typeof listConversations>[1]['scope']) =>
      listConversations(db, { scope, status: 'active' })
        .items.map((c) => c.id)
        .sort();

    expect(ids({ kind: 'agent', id: agent.id })).toEqual([onAgent.id, onSub.id].sort());
    expect(ids({ kind: 'agent', id: sub.id })).toEqual([onSub.id]);
    expect(ids({ kind: 'project', id: project.id })).toEqual(
      [onAgent.id, onSub.id, onSibling.id, onProject.id].sort(),
    );
    expect(ids({ kind: 'all' })).toHaveLength(5);

    archiveProject(db, other.id);
    expect(ids({ kind: 'all' })).not.toContain(elsewhere.id);
    expect(conversationStats(db, { kind: 'all' })).toEqual({ active: 4, archived: 0 });
  });

  it('pagine par curseur, de la plus récente à la plus ancienne, sans doublon', () => {
    const { project, agent } = setup();
    insertStressConversations(db, 250, Date.parse(NOW));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = listConversations(db, {
        scope: { kind: 'project', id: project.id },
        status: 'active',
        cursor,
        limit: 40,
      });
      expect(page.total).toBe(conversationStats(db, { kind: 'project', id: project.id }).active);
      seen.push(...page.items.map((c) => `${c.lastMessageAt}|${c.id}`));
      cursor = page.nextCursor;
      pages++;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect([...seen].sort().reverse()).toEqual(seen);
    expect(pages).toBeGreaterThan(1);
    expect(agent).toBeTruthy();
  });

  it('épingle, archive (ce qui retire l’épingle), restaure et renomme', () => {
    const { project, agent } = setup();
    const c = say(project.id, agent.id, 'Sujet');
    expect(setConversationPinned(db, c.id, true).pinned).toBe(true);
    const pinnedOnly = listConversations(db, { scope: { kind: 'all' }, status: 'active', pinned: true });
    expect(pinnedOnly.items.map((x) => x.id)).toEqual([c.id]);

    const archived = setConversationArchived(db, c.id, true);
    expect(archived).toMatchObject({ status: 'archived', pinned: false });
    expect(() => setConversationPinned(db, c.id, true)).toThrow(/Désarchivez/);
    expect(() => sendMessage(db, c.id, 'encore')).toThrow(/archivée/);
    expect(conversationStats(db, { kind: 'all' })).toEqual({ active: 0, archived: 1 });

    expect(setConversationArchived(db, c.id, false).status).toBe('active');
    expect(renameConversation(db, c.id, 'Titre choisi').title).toBe('Titre choisi');
  });

  it('ajoute des messages, remonte la conversation et pagine l’historique', () => {
    const { project, agent } = setup();
    const old = say(project.id, agent.id, 'ancienne');
    const recent = say(project.id, agent.id, 'récente');
    for (let i = 0; i < 120; i++) sendMessage(db, old.id, `message ${i}`);
    const order = listConversations(db, { scope: { kind: 'all' }, status: 'active' }).items.map((c) => c.id);
    expect(order[0]).toBe(old.id);
    expect(order).toContain(recent.id);

    const last = listMessages(db, old.id, null);
    expect(last.items).toHaveLength(100);
    expect(last.items.at(-1)?.content).toBe('message 119');
    const earlier = listMessages(db, old.id, last.olderCursor);
    expect(earlier.items[0]?.content).toBe('ancienne');
    expect(earlier.olderCursor).toBeNull();
    expect(getConversation(db, old.id).messageCount).toBe(121);
  });

  it('cherche sans accents ni casse dans les titres et les messages, avec un extrait', () => {
    const { project, agent } = setup();
    const byTitle = say(project.id, agent.id, 'Problème de DÉPLOIEMENT');
    const byContent = say(project.id, agent.id, 'Question');
    sendMessage(db, byContent.id, 'Le déploiement échoue sur la préproduction depuis hier.');
    say(project.id, agent.id, 'Sans rapport');

    const result = searchConversations(db, 'deploiement', { kind: 'all' }, 'active');
    expect(result.hits.map((h) => h.conversation.id)).toEqual([byContent.id, byTitle.id]);
    const excerpt = result.hits[0]!.excerpt!;
    expect(excerpt).toContain(`${HIGHLIGHT_START}déploiement${HIGHLIGHT_END}`);

    // Préfixe et plusieurs mots.
    expect(searchConversations(db, 'préprod hier', { kind: 'all' }, 'active').hits).toHaveLength(1);
    // Les caractères spéciaux ne cassent pas la requête.
    expect(searchConversations(db, '100% "ok" _', { kind: 'all' }, 'active').hits).toEqual([]);
    // Les archivées se cherchent à part.
    setConversationArchived(db, byTitle.id, true);
    expect(searchConversations(db, 'deploiement', { kind: 'all' }, 'archived').hits).toHaveLength(1);
  });

  it('supprime une conversation et ses messages, et conserve celles d’un agent supprimé', () => {
    const { project, agent, sub } = setup();
    const gone = say(project.id, agent.id, 'à supprimer');
    sendMessage(db, gone.id, 'deuxième');
    expect(removeConversation(db, gone.id)).toEqual({ messages: 2 });
    expect(() => getConversation(db, gone.id)).toThrow(/n’existe plus/);
    expect(searchConversations(db, 'deuxième', { kind: 'all' }, 'active').hits).toEqual([]);

    const kept = say(project.id, sub.id, 'gardée');
    removeAgent(db, agent.id);
    expect(getConversation(db, kept.id)).toMatchObject({ agentId: null, agentNameSnapshot: 'Sous-agent' });
    expect(
      listConversations(db, { scope: { kind: 'project', id: project.id }, status: 'active' }).items,
    ).toHaveLength(1);
  });
});

describe('migration 002', () => {
  it('remplit le titre de recherche et la dernière activité des conversations existantes', async () => {
    const old = openDatabase(':memory:');
    await migrate(old, { migrations: MIGRATIONS.slice(0, 1) });
    old
      .prepare(
        `INSERT INTO projects (id, name, color, icon, created_at, updated_at) VALUES ('p', 'P', 'violet', 'atom', ?, ?)`,
      )
      .run(NOW, NOW);
    old
      .prepare(
        `INSERT INTO conversations (id, project_id, title, created_at, updated_at) VALUES ('c', 'p', 'Étude de cas', ?, ?)`,
      )
      .run(NOW, NOW);
    await migrate(old);
    expect(old.prepare('SELECT title_search, last_message_at FROM conversations').get()).toEqual({
      title_search: 'etude de cas',
      last_message_at: NOW,
    });
    old.close();
  });
});

describe('jeux de données', () => {
  it('l’exemple contient des conversations, dont des épinglées et une archivée', () => {
    loadExample(db);
    const stats = conversationStats(db, { kind: 'all' });
    expect(stats).toEqual({ active: 16, archived: 1 });
    const pinned = listConversations(db, { scope: { kind: 'all' }, status: 'active', pinned: true });
    expect(pinned.items.map((c) => c.title)).toEqual([
      'Refonte du middleware d’authentification',
      'Schéma de la base de commandes',
    ]);
  });
});
