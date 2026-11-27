import Anthropic from '@anthropic-ai/sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnthropicProvider, toProviderError } from '../../src/main/ai/anthropic';
import {
  buildHistory,
  buildReplyContext,
  effectiveAgentConfig,
  systemHashOf,
} from '../../src/main/ai/context';
import { FakeProvider } from '../../src/main/ai/fake';
import { GenerationManager } from '../../src/main/ai/generation';
import { createKeyStore, type Encryptor } from '../../src/main/ai/keys';
import { ProviderError, type ChatProvider, type ChatRequest } from '../../src/main/ai/provider';
import type { Db } from '../../src/main/db/connection';
import {
  failInterruptedReplies,
  threadRows,
  insertMessage,
  type MessageRow,
} from '../../src/main/db/repositories/messages';
import { configureAgent, createAgent, removeAgent, updateAgent } from '../../src/main/domain/agents';
import {
  createConversation,
  listMessages,
  sendMessage,
  setConversationArchived,
} from '../../src/main/domain/conversations';
import { createProject } from '../../src/main/domain/projects';
import type { AiEvent } from '../../src/shared/types';
import { createTestDb } from './helpers';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(() => db.close());

/** Chiffrement factice : réversible, et détectable si la clé était stockée en clair. */
const encryptor = (available = true, reEncrypt = false): Encryptor => ({
  isAvailable: async () => available,
  encrypt: async (plain) => Buffer.from([...plain].reverse().join(''), 'utf8'),
  decrypt: async (data) => ({ value: [...data.toString('utf8')].reverse().join(''), reEncrypt }),
});

function setup() {
  const project = createProject(db, {
    name: 'Projet',
    description: 'Une API',
    color: 'violet',
    icon: 'atom',
  });
  const root = createAgent(db, { projectId: project.id, parentId: null, name: 'Racine', kind: 'dev' });
  const sub = createAgent(db, { projectId: project.id, parentId: root.id, name: 'Sous', kind: 'tests' });
  return { project, root, sub };
}

describe('clé API', () => {
  it('est chiffrée, jamais stockée en clair, et seuls ses 4 derniers caractères sont exposés', async () => {
    const keys = createKeyStore(db, encryptor());
    expect(keys.hasKey()).toBe(false);
    await keys.set('  sk-ant-test-0123456789abcdef  ');
    expect(await keys.get()).toBe('sk-ant-test-0123456789abcdef');
    expect(keys.hint()).toBe('cdef');
    const raw = JSON.stringify(db.prepare('SELECT value_json FROM settings').all());
    expect(raw).not.toContain('sk-ant-test');
    keys.remove();
    expect(keys.hasKey()).toBe(false);
  });

  it('chiffre à nouveau la clé quand le système le demande', async () => {
    await createKeyStore(db, encryptor()).set('sk-ant-test-0123456789abcdef');
    const before = JSON.stringify(db.prepare('SELECT value_json FROM settings').all());
    let encrypted = 0;
    const rotating: Encryptor = {
      ...encryptor(true, true),
      encrypt: async (plain) => {
        encrypted++;
        return Buffer.from(`v2:${plain}`, 'utf8');
      },
    };
    expect(await createKeyStore(db, rotating).get()).toBe('sk-ant-test-0123456789abcdef');
    expect(encrypted).toBe(1);
    expect(JSON.stringify(db.prepare('SELECT value_json FROM settings').all())).not.toBe(before);
  });

  it('refuse une clé invalide ou un système sans chiffrement', async () => {
    await expect(createKeyStore(db, encryptor()).set('trop courte')).rejects.toThrow(/valide/);
    await expect(createKeyStore(db, encryptor(false)).set('sk-ant-test-0123456789abcdef')).rejects.toThrow(
      /chiffrement/,
    );
  });
});

describe('contexte envoyé au modèle', () => {
  it('hérite modèle, effort et longueur maximale du parent', () => {
    const { root, sub } = setup();
    configureAgent(db, root.id, { model: 'claude-sonnet-5-5', effort: 'low', maxTokens: 8000 });
    expect(effectiveAgentConfig(db, sub.id)).toEqual({
      model: 'claude-sonnet-5-5',
      effort: 'low',
      maxTokens: 8000,
    });
    configureAgent(db, sub.id, { effort: 'max' });
    expect(effectiveAgentConfig(db, sub.id).effort).toBe('max');
  });

  it('utilise les instructions de l’agent et refuse ce qui ne peut pas recevoir de réponse', () => {
    const { project, root } = setup();
    const c = createConversation(db, { projectId: project.id, agentId: root.id, text: 'Bonjour' });
    const context = buildReplyContext(db, c.id);
    expect(context.request.system).toContain('« Racine »');
    expect(context.request.messages).toEqual([{ role: 'user', content: 'Bonjour' }]);

    updateAgent(db, root.id, { status: 'paused' });
    expect(() => buildReplyContext(db, c.id)).toThrow(/en pause/);
    updateAgent(db, root.id, { status: 'active' });

    setConversationArchived(db, c.id, true);
    expect(() => buildReplyContext(db, c.id)).toThrow(/archivée/);
    setConversationArchived(db, c.id, false);

    insertMessage(db, { conversationId: c.id, role: 'assistant', content: 'Salut' });
    expect(() => buildReplyContext(db, c.id)).toThrow(/Aucun message/);

    removeAgent(db, root.id);
    sendMessage(db, c.id, 'Encore ?');
    expect(() => buildReplyContext(db, c.id)).toThrow(/supprimé/);
  });

  it('donne aux conversations de projet des instructions tirées du projet', () => {
    const { project } = setup();
    const c = createConversation(db, { projectId: project.id, agentId: null, text: 'Question' });
    const { request } = buildReplyContext(db, c.id);
    expect(request.system).toContain('« Projet »');
    expect(request.system).toContain('Une API');
    expect(request.model).toBe('claude-opus-5-5');
  });

  it('écarte les réponses en échec et rejoue les blocs des réponses réussies', () => {
    const row = (seq: number, role: 'user' | 'assistant', extra: Partial<MessageRow> = {}): MessageRow => ({
      seq,
      id: `m${seq}`,
      conversation_id: 'c',
      parent_id: seq > 1 ? `m${seq - 1}` : null,
      active_child_id: null,
      role,
      content: `texte ${seq}`,
      content_json: null,
      agent_id: null,
      provider: null,
      model: null,
      status: 'complete',
      error: null,
      input_tokens: null,
      output_tokens: null,
      created_at: '',
      ...extra,
    });
    const blocks = (hash: string) =>
      JSON.stringify({
        blocks: [
          { type: 'thinking', thinking: 'r', signature: 's' },
          { type: 'text', text: 'réponse' },
        ],
        systemHash: hash,
      });
    const rows = [
      row(1, 'user'),
      row(2, 'assistant', { content_json: blocks('A') }),
      row(3, 'user'),
      row(4, 'assistant', { status: 'error', content: 'partiel' }),
      row(5, 'user'),
      row(6, 'assistant', { content_json: blocks('B') }),
      row(7, 'user'),
    ];

    const same = buildHistory(rows, 'B');
    expect(same.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'user', 'assistant', 'user']);
    // Le tour 2 a été produit sous d'autres instructions : sa réflexion est retirée (en tête), pas celle du tour 6.
    expect(same[1]!.content).toEqual([{ type: 'text', text: 'réponse' }]);
    expect((same[4]!.content as unknown[]).length).toBe(2);

    // Nouvelles instructions : toute la réflexion antérieure est retirée.
    const changed = buildHistory(rows, 'C');
    expect(changed[4]!.content).toEqual([{ type: 'text', text: 'réponse' }]);
    expect(systemHashOf('a')).not.toBe(systemHashOf('b'));
  });
});

describe('rédaction des réponses', () => {
  function manager(provider: ChatProvider = new FakeProvider(1)) {
    const events: AiEvent[] = [];
    const generation = new GenerationManager({
      db,
      provider: () => provider,
      emit: (e) => events.push(e),
      flushMs: 5,
    });
    return { generation, events, provider };
  }

  it('diffuse la réponse en continu puis l’enregistre avec sa consommation', async () => {
    const { project, root } = setup();
    const c = createConversation(db, { projectId: project.id, agentId: root.id, text: 'Explique' });
    const { generation, events } = manager();
    const { reply: pending, thread } = await generation.start(c.id);
    expect(pending.status).toBe('streaming');
    expect(thread.items.map((m) => m.role)).toEqual(['user', 'assistant']);
    await expect(generation.start(c.id)).rejects.toThrow(/déjà en cours/);
    await generation.settled(c.id);

    const streamed = events
      .filter((e) => e.type === 'text')
      .map((e) => (e as { delta: string }).delta)
      .join('');
    const done = events.at(-1);
    expect(done?.type).toBe('done');
    const final = (done as Extract<AiEvent, { type: 'done' }>).message;
    expect(final).toMatchObject({ status: 'complete', role: 'assistant', model: 'claude-opus-5-5' });
    expect(final.content).toBe(streamed);
    expect(final.reasoning).toContain('Je relis');
    expect(final.outputTokens).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'reasoning')).toBe(true);

    // Le tour suivant rejoue les blocs bruts de la réponse.
    sendMessage(db, c.id, 'Et ensuite ?');
    const history = buildReplyContext(db, c.id).request.messages;
    expect(history[1]!.content).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'thinking' })]),
    );
  });

  it('s’arrête à la demande en gardant le texte reçu', async () => {
    const { project, root } = setup();
    const c = createConversation(db, {
      projectId: project.id,
      agentId: root.id,
      text: '[lent] longue réponse',
    });
    const { generation, events } = manager(new FakeProvider(1));
    await generation.start(c.id);
    await new Promise((r) => setTimeout(r, 1500));
    generation.cancel(c.id);
    await generation.settled(c.id);
    const final = (events.at(-1) as Extract<AiEvent, { type: 'done' }>).message;
    expect(final).toMatchObject({ status: 'error', error: 'Réponse arrêtée.' });
    expect(final.content.length).toBeGreaterThan(0);
  });

  it('transforme erreurs et refus en messages lisibles, et nettoie avant de réessayer', async () => {
    const { project, root } = setup();
    const c = createConversation(db, { projectId: project.id, agentId: root.id, text: '[erreur]' });
    const { generation, events } = manager();
    await generation.start(c.id);
    await generation.settled(c.id);
    expect((events.at(-1) as Extract<AiEvent, { type: 'done' }>).message).toMatchObject({
      status: 'error',
      error: 'Limite de requêtes atteinte : réessayez dans un instant.',
    });

    // Réessayer supprime la réponse vide en échec avant d'en rédiger une nouvelle.
    await generation.start(c.id);
    await generation.settled(c.id);
    expect(listMessages(db, c.id, null).items.filter((m) => m.role === 'assistant')).toHaveLength(1);

    const refused = createConversation(db, { projectId: project.id, agentId: root.id, text: '[refus]' });
    await generation.start(refused.id);
    await generation.settled(refused.id);
    expect((events.at(-1) as Extract<AiEvent, { type: 'done' }>).message.error).toBe(
      'L’agent a refusé de répondre à cette demande (filtre « cyber »).',
    );
  });

  it('réessaie une fois sans blocs de réflexion si l’API refuse l’historique', async () => {
    const { project, root } = setup();
    const c = createConversation(db, { projectId: project.id, agentId: root.id, text: 'Un' });
    const { generation } = manager();
    await generation.start(c.id);
    await generation.settled(c.id);
    sendMessage(db, c.id, 'Deux');

    const requests: ChatRequest[] = [];
    const fake = new FakeProvider(1);
    const picky: ChatProvider = {
      id: 'anthropic',
      label: 'test',
      check: async () => undefined,
      stream: async (request, handlers, signal) => {
        requests.push(request);
        if (requests.length === 1) throw new ProviderError('bad_request', 'signature invalide');
        return fake.stream(request, handlers, signal);
      },
    };
    const retrying = manager(picky);
    await retrying.generation.start(c.id);
    await retrying.generation.settled(c.id);
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1]!.messages)).not.toContain('"thinking"');
    expect((retrying.events.at(-1) as Extract<AiEvent, { type: 'done' }>).message.status).toBe('complete');
  });

  it('marque en erreur les réponses interrompues par une fermeture de l’application', () => {
    const { project, root } = setup();
    const c = createConversation(db, { projectId: project.id, agentId: root.id, text: 'x' });
    insertMessage(db, { conversationId: c.id, role: 'assistant', content: 'moitié', status: 'streaming' });
    expect(failInterruptedReplies(db)).toBe(1);
    expect(threadRows(db, c.id).at(-1)).toMatchObject({ status: 'error', content: 'moitié' });
  });
});

describe('fournisseur Anthropic', () => {
  it('envoie réflexion adaptative, effort, cache et instructions, et lit la réponse', async () => {
    let sent: Anthropic.MessageStreamParams | null = null;
    let options: unknown = null;
    const finalMessage = {
      model: 'claude-opus-5-5',
      stop_reason: 'end_turn',
      stop_details: null,
      content: [
        { type: 'thinking', thinking: 'Résumé', signature: 'sig' },
        { type: 'text', text: 'Bonjour !' },
      ],
      usage: {
        input_tokens: 10,
        cache_creation_input_tokens: 5,
        cache_read_input_tokens: 85,
        output_tokens: 7,
      },
    };
    const client = {
      messages: {
        stream: (params: Anthropic.MessageStreamParams, opts: unknown) => {
          sent = params;
          options = opts;
          const listeners: Record<string, (d: string) => void> = {};
          return {
            on(event: string, fn: (d: string) => void) {
              listeners[event] = fn;
              return this;
            },
            async finalMessage() {
              listeners.thinking?.('Résumé');
              listeners.text?.('Bonjour !');
              return finalMessage;
            },
          };
        },
      },
      models: { retrieve: async () => ({ id: 'claude-opus-5-5' }) },
    } as unknown as Anthropic;

    const provider = new AnthropicProvider('sk-ant-test', client);
    const deltas: string[] = [];
    const controller = new AbortController();
    const result = await provider.stream(
      {
        model: 'claude-opus-5-5',
        system: 'Instructions',
        messages: [{ role: 'user', content: 'Salut' }],
        effort: 'high',
        maxTokens: 16000,
      },
      { onText: (d) => deltas.push(d), onReasoning: () => undefined },
      controller.signal,
    );
    expect(sent).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      system: 'Instructions',
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: 'high' },
      cache_control: { type: 'ephemeral' },
    });
    expect(options).toEqual({ signal: controller.signal });
    expect(deltas).toEqual(['Bonjour !']);
    expect(result).toMatchObject({
      text: 'Bonjour !',
      reasoning: 'Résumé',
      stopReason: 'end_turn',
      inputTokens: 100,
      outputTokens: 7,
    });
  });

  it('traduit les erreurs typées du SDK en messages lisibles', () => {
    const error = (status: number) =>
      Anthropic.APIError.generate(status, { error: { message: 'boom' } }, 'boom', new Headers());
    expect(toProviderError(error(401), 'm').kind).toBe('auth');
    expect(toProviderError(error(403), 'm').message).toContain('« m »');
    expect(toProviderError(error(429), 'm').kind).toBe('rate_limit');
    expect(toProviderError(error(529), 'm').kind).toBe('overloaded');
    expect(toProviderError(error(500), 'm').kind).toBe('server');
    expect(toProviderError(error(400), 'm').kind).toBe('bad_request');
    expect(toProviderError(new Anthropic.APIUserAbortError(), 'm').kind).toBe('aborted');
    expect(toProviderError(new Anthropic.APIConnectionError({ message: 'x' }), 'm').kind).toBe('connection');
  });
});
