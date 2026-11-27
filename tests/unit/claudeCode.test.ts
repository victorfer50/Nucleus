import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ClaudeCodeProvider,
  NEUTRAL_SYSTEM,
  buildArgs,
  buildPrompt,
  errorFromResult,
  finish,
  formatReset,
  handleLine,
  newStreamState,
} from '../../src/main/ai/claudeCode';
import {
  cleanEnv,
  findClaudeCode,
  inspectClaudeCode,
  parseAuthStatus,
  type ClaudeCodeCommand,
} from '../../src/main/ai/claudeCodeCli';
import { ProviderError, type ChatRequest } from '../../src/main/ai/provider';
import { createAiService } from '../../src/main/ai/service';
import type { Db } from '../../src/main/db/connection';
import { historyRows } from '../../src/main/db/repositories/messages';
import { createAgent, configureAgent } from '../../src/main/domain/agents';
import { createConversation, listMessages } from '../../src/main/domain/conversations';
import { createProject } from '../../src/main/domain/projects';
import type { AiEvent } from '../../src/shared/types';
import { createTestDb } from './helpers';

/** Imitation de Claude Code lancée avec Node : aucun réseau, aucun quota. */
const FAKE: ClaudeCodeCommand = {
  command: process.execPath,
  prefixArgs: [resolve(__dirname, '../fixtures/fake-claude.cjs')],
};
const EXE = process.platform === 'win32' ? 'claude.exe' : 'claude';
const noop = { onText: () => undefined, onReasoning: () => undefined };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nucleus-cc-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const request = (overrides: Partial<ChatRequest> = {}): ChatRequest => ({
  model: 'claude-opus-5-5',
  system: 'Tu es l’agent Documentation.\nRègle : sois bref.',
  messages: [{ role: 'user', content: 'Bonjour' }],
  effort: null,
  maxTokens: 16_000,
  ...overrides,
});

describe('lancement de Claude Code', () => {
  it('ne transmet aucune variable qui changerait la connexion ou la facturation', () => {
    const env = cleanEnv({
      PATH: 'C:\\bin',
      ANTHROPIC_API_KEY: 'sk-ant-secret',
      ANTHROPIC_BASE_URL: 'http://proxy',
      ANTHROPIC_AUTH_TOKEN: 'jeton',
      CLAUDE_CODE_OAUTH_TOKEN: 'jeton',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDECODE: '1',
      Claude_Code_Entrypoint: 'desktop',
      CLAUDE_CONFIG_DIR: 'C:\\config',
      USERPROFILE: 'C:\\Users\\moi',
    });
    expect(env).toEqual({ PATH: 'C:\\bin', CLAUDE_CONFIG_DIR: 'C:\\config', USERPROFILE: 'C:\\Users\\moi' });
  });

  it('trouve l’installation officielle, puis le PATH', () => {
    const home = join(dir, 'home');
    const other = join(dir, 'autre');
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, EXE), '');
    expect(findClaudeCode({ PATH: other }, home)).toBe(join(other, EXE));
    expect(findClaudeCode({ Path: other }, home)).toBe(join(other, EXE));

    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
    writeFileSync(join(home, '.local', 'bin', EXE), '');
    expect(findClaudeCode({ PATH: other }, home)).toBe(join(home, '.local', 'bin', EXE));
    expect(findClaudeCode({ PATH: '' }, join(dir, 'vide'))).toBeNull();
  });

  it('lance un Claude neutre : sans outils, sans personnalisation, sans session, avec les instructions de l’agent', () => {
    const args = buildArgs(request({ effort: 'high' }), 'C:\\instructions.txt');
    expect(args).toEqual(
      expect.arrayContaining([
        '-p',
        'stream-json',
        '--include-partial-messages',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--safe-mode',
        '--no-session-persistence',
      ]),
    );
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args[args.indexOf('--system-prompt-file') + 1]).toBe('C:\\instructions.txt');
    expect(args[args.indexOf('--model') + 1]).toBe('claude-opus-5-5');
    expect(args[args.indexOf('--effort') + 1]).toBe('high');
    // Le mode « bare » ignorerait la connexion par forfait.
    expect(args).not.toContain('--bare');
    expect(buildArgs(request(), 'f')).not.toContain('--effort');
  });

  it('envoie le dernier message, précédé de l’historique en texte seul', () => {
    expect(buildPrompt([{ role: 'user', content: 'Bonjour' }])).toBe('Bonjour');
    const prompt = buildPrompt([
      { role: 'user', content: 'Un' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'secret', signature: 'x' },
          { type: 'text', text: 'Réponse un' },
        ],
      },
      { role: 'user', content: 'Deux' },
    ]);
    expect(prompt).toContain('<user>\nUn\n</user>');
    expect(prompt).toContain('<assistant>\nRéponse un\n</assistant>');
    expect(prompt).not.toContain('secret');
    expect(prompt.trimEnd().endsWith('<message>\nDeux\n</message>')).toBe(true);
  });
});

describe('flux de Claude Code', () => {
  it('lit le texte en continu et ignore la réflexion vide', () => {
    const state = newStreamState();
    const texts: string[] = [];
    const handlers = { onText: (t: string) => texts.push(t), onReasoning: () => undefined };
    const line = (event: object) => JSON.stringify({ type: 'stream_event', event, parent_tool_use_id: null });
    handleLine(
      state,
      JSON.stringify({ type: 'system', subtype: 'init', apiKeySource: 'none', model: 'm' }),
      handlers,
    );
    handleLine(
      state,
      line({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '' } }),
      handlers,
    );
    handleLine(
      state,
      line({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Bon' } }),
      handlers,
    );
    handleLine(
      state,
      line({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'jour' } }),
      handlers,
    );
    handleLine(state, 'pas du JSON', handlers);
    expect(texts).toEqual(['Bon', 'jour']);
    expect(state).toMatchObject({ text: 'Bonjour', reasoning: '', model: 'm' });
  });

  it('s’arrête si Claude Code passerait par une clé API ou un autre service', () => {
    for (const init of [
      { apiKeySource: 'ANTHROPIC_API_KEY' },
      { apiKeySource: 'none', served_by_anthropic: false },
    ]) {
      expect(() =>
        handleLine(newStreamState(), JSON.stringify({ type: 'system', subtype: 'init', ...init }), noop),
      ).toThrow(/facturation inattendue/);
    }
  });

  it('traduit les erreurs, dont la limite du forfait avec son heure de réinitialisation', () => {
    const state = newStreamState();
    handleLine(
      state,
      JSON.stringify({
        type: 'rate_limit_event',
        rate_limit_info: { status: 'rejected', resetsAt: 1_795_788_600, rateLimitType: 'five_hour' },
      }),
      noop,
    );
    state.result = { type: 'result', is_error: true, api_error_status: 429 };
    const limit = errorFromResult(state, 'm');
    expect(limit.kind).toBe('rate_limit');
    expect(limit.message).toBe(
      `La limite d’utilisation de votre forfait est atteinte (fenêtre de 5 heures) ; elle se réinitialise ${formatReset(1_795_788_600)}.`,
    );

    const error = (api_error_status: number) => {
      const s = newStreamState();
      s.result = { is_error: true, api_error_status, result: 'détail' };
      return errorFromResult(s, 'claude-fable-5-2');
    };
    expect(error(401).kind).toBe('auth');
    expect(error(404).message).toContain('« claude-fable-5-2 » est introuvable ou n’est pas inclus');
    expect(error(529).kind).toBe('overloaded');
    expect(error(500).kind).toBe('server');
    expect(error(400).message).toBe('Requête refusée : détail');

    expect(() => finish(newStreamState(), 3, 'trace\npanne simulée\n', 'm')).toThrow(
      'Claude Code s’est arrêté sans répondre (code 3) : panne simulée',
    );
  });
});

describe('fournisseur Claude Code (imitation)', () => {
  const provider = (env: NodeJS.ProcessEnv = process.env) =>
    new ClaudeCodeProvider({ command: FAKE, dataDir: dir, env });

  it('rédige en continu avec un environnement nettoyé et les instructions de l’agent', async () => {
    const texts: string[] = [];
    const reasoning: string[] = [];
    const result = await provider({
      ...process.env,
      ANTHROPIC_API_KEY: 'sk-ant-secret',
      CLAUDECODE: '1',
    }).stream(
      request({
        effort: 'low',
        messages: [
          { role: 'user', content: 'Un' },
          { role: 'assistant', content: 'Réponse un' },
          { role: 'user', content: 'Deux' },
        ],
      }),
      { onText: (t) => texts.push(t), onReasoning: (t) => reasoning.push(t) },
      new AbortController().signal,
    );
    expect(texts.length).toBeGreaterThan(3);
    expect(result.text).toBe(texts.join(''));
    expect(result.text).toBe(
      'Réponse de Claude Code (claude-opus-5-5, effort low). Instructions : « Tu es l’agent Documentation. ». Tours reçus : 3. Environnement propre.',
    );
    expect(reasoning.join('')).toBe('Je relis la demande.');
    expect(result).toMatchObject({
      stopReason: 'end_turn',
      model: 'claude-opus-5-5',
      inputTokens: 602,
      outputTokens: 40,
      blocks: [{ type: 'text', text: result.text }],
    });
    // Le fichier d'instructions temporaire est supprimé.
    expect(readdirSync(join(dir, 'instructions'))).toEqual([]);
  });

  it('remplace les instructions de Claude Code même quand l’agent n’en a pas', async () => {
    const result = await provider().stream(request({ system: '  ' }), noop, new AbortController().signal);
    expect(result.text).toContain(`Instructions : « ${NEUTRAL_SYSTEM} »`);
  });

  it('signale les erreurs de façon lisible', async () => {
    const run = (text: string, env?: NodeJS.ProcessEnv) =>
      provider(env).stream(
        request({ messages: [{ role: 'user', content: text }] }),
        noop,
        new AbortController().signal,
      );
    await expect(run('[limite] encore')).rejects.toThrow(
      /limite d’utilisation de votre forfait est atteinte/,
    );
    await expect(run('[modèle]')).rejects.toMatchObject({ kind: 'not_found' });
    await expect(run('[muet]')).rejects.toThrow(/sans répondre \(code 3\) : panne simulée/);
    await expect(
      run('Bonjour', { ...process.env, FAKE_CC_KEY_SOURCE: 'ANTHROPIC_API_KEY' }),
    ).rejects.toMatchObject({
      kind: 'auth',
    });
    const missing = new ClaudeCodeProvider({
      command: { command: join(dir, EXE), prefixArgs: [] },
      dataDir: dir,
    });
    await expect(missing.stream(request(), noop, new AbortController().signal)).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  it('s’arrête à la demande', async () => {
    const controller = new AbortController();
    const texts: string[] = [];
    const pending = provider().stream(
      request({ messages: [{ role: 'user', content: '[lent] longue réponse' }] }),
      { onText: (t) => texts.push(t), onReasoning: () => undefined },
      controller.signal,
    );
    while (texts.length < 2) await new Promise((r) => setTimeout(r, 20));
    const started = Date.now();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'aborted' });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('vérifie la version et la connexion sans rien générer', async () => {
    const ok = await inspectClaudeCode(FAKE, { env: process.env, cwd: dir });
    expect(ok).toEqual({
      path: process.execPath,
      version: '2.1.999',
      loggedIn: true,
      subscription: true,
      plan: 'team',
      organization: 'Exemple SA',
      problem: null,
    });
    const notLogged = await inspectClaudeCode(FAKE, {
      env: { ...process.env, FAKE_CC_AUTH: 'none' },
      cwd: dir,
    });
    expect(notLogged.problem).toMatch(/aucun compte : lancez « claude auth login »/);
    const viaKey = await inspectClaudeCode(FAKE, {
      env: { ...process.env, FAKE_CC_AUTH: 'api_key' },
      cwd: dir,
    });
    expect(viaKey.problem).toMatch(/connecté par une clé API, pas par un forfait/);
    expect((await inspectClaudeCode(null, { env: process.env })).problem).toBe(
      'Claude Code est introuvable sur ce poste.',
    );
    expect(parseAuthStatus('illisible')).toMatchObject({ loggedIn: false, subscription: false });
  });
});

describe('choix du moteur', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });
  afterEach(() => db.close());

  const encryptor = {
    isAvailable: async () => true,
    encrypt: async (plain: string) => Buffer.from(plain),
    decrypt: async (data: Buffer) => ({ value: data.toString(), reEncrypt: false }),
  };
  const service = (events: AiEvent[] = [], env: NodeJS.ProcessEnv = process.env) =>
    createAiService({
      db,
      encryptor,
      emit: (e) => events.push(e),
      claudeCode: { dataDir: dir, command: FAKE, env },
    });

  it('se souvient du moteur et répond avec Claude Code', async () => {
    const events: AiEvent[] = [];
    const ai = service(events);
    expect(await ai.status()).toMatchObject({ engine: 'anthropic', provider: 'anthropic', claudeCode: null });

    const status = await ai.setEngine('claude-code');
    expect(status).toMatchObject({ engine: 'claude-code', provider: 'claude-code', configured: true });
    expect(status.claudeCode).toMatchObject({ plan: 'team', organization: 'Exemple SA', problem: null });
    expect(await service().status()).toMatchObject({ engine: 'claude-code' });
    await expect(ai.test()).resolves.toBeDefined();

    const project = createProject(db, { name: 'Projet', description: '', color: 'violet', icon: 'atom' });
    const agent = createAgent(db, { projectId: project.id, parentId: null, name: 'Doc', kind: 'docs' });
    configureAgent(db, agent.id, { model: 'claude-sonnet-5-5', systemPrompt: 'Tu documentes.' });
    const c = createConversation(db, { projectId: project.id, agentId: agent.id, text: 'Bonjour' });
    await ai.generation.start(c.id);
    await ai.generation.settled(c.id);
    const reply = listMessages(db, c.id, null).items.at(-1);
    expect(reply).toMatchObject({ status: 'complete', model: 'claude-sonnet-5-5' });
    expect(reply?.content).toContain('Instructions : « Tu documentes. »');
    expect(historyRows(db, c.id).at(-1)?.provider).toBe('claude-code');
    expect(events.at(-1)?.type).toBe('done');
  });

  it('explique ce qui manque quand Claude Code n’est pas connecté', async () => {
    const ai = service([], { ...process.env, FAKE_CC_AUTH: 'none' });
    const status = await ai.setEngine('claude-code');
    expect(status.configured).toBe(false);
    await expect(ai.test()).rejects.toBeInstanceOf(ProviderError);

    const project = createProject(db, { name: 'Projet', description: '', color: 'violet', icon: 'atom' });
    const c = createConversation(db, { projectId: project.id, agentId: null, text: 'Bonjour' });
    await expect(ai.generation.start(c.id)).rejects.toThrow(/aucun compte.*Voir les réglages/);
  });
});
