import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeProvider } from '../../src/main/ai/fake';
import { GenerationManager } from '../../src/main/ai/generation';
import type { Db } from '../../src/main/db/connection';
import { insertMessage } from '../../src/main/db/repositories/messages';
import { createAgent, updateAgent } from '../../src/main/domain/agents';
import {
  createConversation,
  listMessages,
  sendMessage,
  showMessageVersion,
} from '../../src/main/domain/conversations';
import { createProject } from '../../src/main/domain/projects';
import type { AiEvent, Message } from '../../src/shared/types';
import { createTestDb } from './helpers';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(() => db.close());

function setup() {
  const project = createProject(db, { name: 'Projet', description: '', color: 'violet', icon: 'atom' });
  const agent = createAgent(db, { projectId: project.id, parentId: null, name: 'Agent', kind: 'dev' });
  const provider = new FakeProvider(1);
  const events: AiEvent[] = [];
  const generation = new GenerationManager({
    db,
    provider: () => provider,
    emit: (e) => events.push(e),
    flushMs: 5,
  });
  const conversation = createConversation(db, { projectId: project.id, agentId: agent.id, text: 'Un' });
  return { project, agent, provider, generation, conversation, events };
}

/** Fil affiché, en résumé : « rôle:texte[version/total] ». */
const show = (items: Message[]) =>
  items.map(
    (m) =>
      `${m.role[0]}:${m.content.slice(0, 12)}${m.versionCount > 1 ? `[${m.versionIndex}/${m.versionCount}]` : ''}`,
  );
const thread = (conversationId: string) => show(listMessages(db, conversationId, null).items);

describe('versions des messages', () => {
  it('modifier un message crée une version, relance la réponse et garde l’ancienne suite', async () => {
    const { generation, conversation: c, provider } = setup();
    await generation.start(c.id);
    await generation.settled(c.id);
    sendMessage(db, c.id, 'Deux');
    await generation.start(c.id);
    await generation.settled(c.id);
    const before = listMessages(db, c.id, null).items;
    expect(before.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);

    // Modifier « Deux » : nouvelle version, réponse relancée, l'ancienne suite n'est plus dans le fil.
    const started = await generation.edit(before[2]!.id, 'Deux, reformulé');
    expect(started.reply.status).toBe('streaming');
    expect(show(started.thread.items).slice(0, 3)).toEqual(['u:Un', 'a:Réponse simu', 'u:Deux, reform[2/2]']);
    await generation.settled(c.id);
    expect(thread(c.id)).toEqual(['u:Un', 'a:Réponse simu', 'u:Deux, reform[2/2]', 'a:Réponse simu']);
    // Seul le fil affiché est envoyé au modèle.
    const sent = provider.lastRequest!.messages;
    expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(sent.at(-1)!.content).toBe('Deux, reformulé');

    // Revenir à la version 1 : l'ancienne suite réapparaît, intacte.
    const back = showMessageVersion(db, listMessages(db, c.id, null).items[2]!.id, -1);
    expect(show(back.items)).toEqual(['u:Un', 'a:Réponse simu', 'u:Deux[1/2]', 'a:Réponse simu']);
    expect(back.items[3]!.id).toBe(before[3]!.id);
    const forward = showMessageVersion(db, back.items[2]!.id, 1);
    expect(show(forward.items)[2]).toBe('u:Deux, reform[2/2]');
    expect(() => showMessageVersion(db, forward.items[2]!.id, 1)).toThrow('Cette version n’existe pas.');
  });

  it('revenir à une version retrouve la suite qu’on y regardait', async () => {
    const { generation, conversation: c } = setup();
    await generation.start(c.id);
    await generation.settled(c.id);
    const [question, first] = listMessages(db, c.id, null).items;
    const { reply: second } = await generation.regenerate(first!.id);
    await generation.settled(c.id);
    // On regarde la première réponse (1/2), puis on modifie la question.
    showMessageVersion(db, second.id, -1);
    await generation.edit(question!.id, 'Un bis');
    await generation.settled(c.id);
    expect(thread(c.id)).toEqual(['u:Un bis[2/2]', 'a:Réponse simu']);
    // Retour à la première question : sa réponse affichée est celle qu'on regardait (1/2), pas la plus récente.
    const back = showMessageVersion(db, listMessages(db, c.id, null).items[0]!.id, -1);
    expect(show(back.items)).toEqual(['u:Un[1/2]', 'a:Réponse simu[1/2]']);
    expect(back.items[1]!.id).toBe(first!.id);
  });

  it('modifier le premier message crée une nouvelle racine', async () => {
    const { generation, conversation: c } = setup();
    await generation.start(c.id);
    await generation.settled(c.id);
    const first = listMessages(db, c.id, null).items[0]!;
    await generation.edit(first.id, 'Un bis');
    await generation.settled(c.id);
    expect(thread(c.id)).toEqual(['u:Un bis[2/2]', 'a:Réponse simu']);
    expect(thread(c.id)).toHaveLength(2);
  });

  it('recommencer une réponse ajoute une version et garde l’ancienne', async () => {
    const { generation, conversation: c } = setup();
    await generation.start(c.id);
    await generation.settled(c.id);
    const first = listMessages(db, c.id, null).items[1]!;
    const { reply } = await generation.regenerate(first.id);
    expect(reply).toMatchObject({ versionIndex: 2, versionCount: 2 });
    await generation.settled(c.id);
    expect(thread(c.id)).toEqual(['u:Un', 'a:Réponse simu[2/2]']);
    const back = showMessageVersion(db, reply.id, -1);
    expect(back.items[1]!.id).toBe(first.id);
    await expect(generation.regenerate(back.items[0]!.id)).rejects.toThrow(
      'Seule une réponse peut être recommencée.',
    );
    await expect(generation.edit(first.id, 'x')).rejects.toThrow('Seuls vos messages peuvent être modifiés.');
  });

  it('« Réessayer » remplace une réponse vide en échec, mais garde une réponse partielle comme version', async () => {
    const { generation, conversation: c, agent } = setup();
    const user = listMessages(db, c.id, null).items[0]!;
    insertMessage(db, {
      conversationId: c.id,
      role: 'assistant',
      content: '',
      status: 'error',
      agentId: agent.id,
    });
    await generation.start(c.id);
    await generation.settled(c.id);
    expect(thread(c.id)).toEqual(['u:Un', 'a:Réponse simu']);

    insertMessage(db, {
      conversationId: c.id,
      parentId: user.id,
      role: 'assistant',
      content: 'moitié',
      status: 'error',
      agentId: agent.id,
    });
    await generation.start(c.id);
    await generation.settled(c.id);
    expect(thread(c.id)).toEqual(['u:Un', 'a:Réponse simu[3/3]']);
  });

  it('n’enregistre rien si la réponse ne peut pas être lancée', async () => {
    const { generation, conversation: c, agent } = setup();
    await generation.start(c.id);
    await generation.settled(c.id);
    const [question, answer] = listMessages(db, c.id, null).items;
    updateAgent(db, agent.id, { status: 'paused' });
    await expect(generation.edit(question!.id, 'Autre')).rejects.toThrow(/en pause/);
    await expect(generation.regenerate(answer!.id)).rejects.toThrow(/en pause/);
    expect(thread(c.id)).toEqual(['u:Un', 'a:Réponse simu']);

    updateAgent(db, agent.id, { status: 'active' });
    sendMessage(db, c.id, '[lent] long');
    await generation.start(c.id);
    await expect(generation.edit(question!.id, 'Autre')).rejects.toThrow(/déjà en cours/);
    generation.cancel(c.id);
    await generation.settled(c.id);
  });

  it('charge les pages plus anciennes en suivant le fil affiché', () => {
    const { conversation: c } = setup();
    const ids = [listMessages(db, c.id, null).items[0]!.id];
    for (let i = 2; i <= 230; i++) ids.push(sendMessage(db, c.id, `m${i}`).id);
    // Une autre version du 50e message, avec sa propre suite : elle ne doit pas apparaître.
    const branch = insertMessage(db, {
      conversationId: c.id,
      parentId: ids[48]!,
      role: 'user',
      content: 'branche',
    });
    expect(thread(c.id).at(-1)).toBe('u:branche[2/2]');
    showMessageVersion(db, branch.id, -1);

    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const page = listMessages(db, c.id, cursor);
      pages.push(page.items.map((m) => m.id));
      cursor = page.olderCursor;
    } while (cursor);
    expect(pages.map((p) => p.length)).toEqual([100, 100, 30]);
    expect(pages.reverse().flat()).toEqual(ids);
  });
});
