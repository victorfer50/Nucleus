import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildReplyContext, combineInstructions } from '../../src/main/ai/context';
import { FakeProvider } from '../../src/main/ai/fake';
import { GenerationManager } from '../../src/main/ai/generation';
import { ProviderError, type ChatProvider } from '../../src/main/ai/provider';
import { cleanTitle, generateTitle } from '../../src/main/ai/titles';
import {
  checkNucleusDatabase,
  listBackupInfos,
  runPendingAction,
  schedulePendingAction,
} from '../../src/main/data';
import { backupDatabase } from '../../src/main/db/backup';
import { openDatabase, type Db } from '../../src/main/db/connection';
import { LATEST_SCHEMA_VERSION, migrate } from '../../src/main/db/migrate';
import { insertMessage } from '../../src/main/db/repositories/messages';
import { createAgent, configureAgent } from '../../src/main/domain/agents';
import {
  autoArchiveInactive,
  createConversation,
  getConversation,
  listMessages,
  renameConversation,
  sendMessage,
  setConversationPinned,
} from '../../src/main/domain/conversations';
import { conversationMarkdown, markdownFileName } from '../../src/main/domain/export';
import { createProject } from '../../src/main/domain/projects';
import { appendLog } from '../../src/main/logger';
import { createSettingsStore } from '../../src/main/settings';
import { importSound, readSound, removeSound } from '../../src/main/sound';
import type { AiEvent } from '../../src/shared/types';
import { createTestDb } from './helpers';

let db: Db;
let dir: string;
beforeEach(async () => {
  db = await createTestDb();
  dir = mkdtempSync(join(tmpdir(), 'nucleus-prefs-'));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const project = () =>
  createProject(db, { name: 'Projet', description: 'Une API', color: 'violet', icon: 'atom' });

describe('réglages de l’interface', () => {
  it('complète un réglage enregistré par une version précédente avec les nouveaux champs', () => {
    db.prepare(`INSERT INTO settings (key, value_json) VALUES ('appearance', ?)`).run(
      JSON.stringify({ zoom: 1.25, accent: 'orange' }),
    );
    const settings = createSettingsStore(db);
    expect(settings.get('appearance')).toMatchObject({
      zoom: 1.25,
      accent: 'orange',
      density: 'comfortable',
    });
    expect(settings.get('theme')).toBe('dark');
    settings.set('theme', 'system');
    expect(settings.get('theme')).toBe('system');
  });

  it('refuse les valeurs hors liste avec un message lisible', () => {
    const settings = createSettingsStore(db);
    const general = settings.get('general');
    expect(() => settings.parse('general', { ...general, globalShortcut: 'Ctrl+Q' })).toThrow(
      'Ce réglage n’est pas valide.',
    );
    expect(() => settings.parse('appearance', { ...settings.get('appearance'), zoom: 3 })).toThrow();
    expect(() =>
      settings.parse('conversations', { ...settings.get('conversations'), autoArchiveDays: 12 }),
    ).toThrow();
    expect(settings.parse('general', { ...general, globalShortcut: 'Ctrl+Alt+N' }).globalShortcut).toBe(
      'Ctrl+Alt+N',
    );
  });
});

describe('réglages de l’IA', () => {
  it('ajoute les instructions communes avant celles de l’agent et du projet', () => {
    expect(combineInstructions('  Commun  ', 'Propre')).toBe('Commun\n\nPropre');
    expect(combineInstructions('', 'Propre')).toBe('Propre');
    const p = project();
    const agent = createAgent(db, { projectId: p.id, parentId: null, name: 'Agent', kind: 'dev' });
    configureAgent(db, agent.id, { systemPrompt: 'Tu codes.' });
    const withAgent = createConversation(db, { projectId: p.id, agentId: agent.id, text: 'Bonjour' });
    const options = { commonInstructions: 'Réponds en français.', projectModel: 'claude-haiku-5-5' };
    expect(buildReplyContext(db, withAgent.id, undefined, options).request.system).toBe(
      'Réponds en français.\n\nTu codes.',
    );
    const projectLevel = createConversation(db, { projectId: p.id, agentId: null, text: 'Bonjour' });
    const request = buildReplyContext(db, projectLevel.id, undefined, options).request;
    expect(request.system.startsWith('Réponds en français.\n\nTu es l’assistant du projet « Projet »')).toBe(
      true,
    );
    expect(request.model).toBe('claude-haiku-5-5');
  });

  it('donne aux nouveaux agents racines les réglages par défaut choisis', () => {
    const p = project();
    const root = createAgent(
      db,
      { projectId: p.id, parentId: null, name: 'Racine', kind: 'dev' },
      { model: 'claude-sonnet-5-5', effort: 'low', maxTokens: 4000 },
    );
    expect(root.config).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'low', maxTokens: 4000 });
    const sub = createAgent(db, { projectId: p.id, parentId: root.id, name: 'Sous', kind: 'dev' });
    expect(sub.config).toMatchObject({ model: null, effort: null, maxTokens: null });
  });

  it('réessaie une fois après une panne passagère, seulement si c’est activé', async () => {
    const p = project();
    const fake = new FakeProvider(1);
    let calls = 0;
    const flaky: ChatProvider = {
      id: 'anthropic',
      label: 'test',
      check: async () => undefined,
      stream: async (request, handlers, signal) => {
        calls++;
        if (calls === 1) throw new ProviderError('connection', 'Connexion impossible.');
        return fake.stream(request, handlers, signal);
      },
    };
    const run = async (autoRetry: boolean) => {
      calls = 0;
      const events: AiEvent[] = [];
      const generation = new GenerationManager({
        db,
        provider: () => flaky,
        emit: (e) => events.push(e),
        flushMs: 5,
        retryDelayMs: 10,
        options: () => ({ autoRetry }),
      });
      const c = createConversation(db, { projectId: p.id, agentId: null, text: 'Bonjour' });
      await generation.start(c.id);
      await generation.settled(c.id);
      return (events.at(-1) as Extract<AiEvent, { type: 'done' }>).message;
    };
    expect((await run(true)).status).toBe('complete');
    expect(calls).toBe(2);
    expect(await run(false)).toMatchObject({ status: 'error', error: 'Connexion impossible.' });
    expect(calls).toBe(1);
  });

  it('rédige un titre seulement pour une conversation qui garde le titre de son premier message', async () => {
    expect(cleanTitle('Titre : « Plan de migration ».\nAutre ligne')).toBe('Plan de migration');
    expect(cleanTitle('  \n ')).toBeNull();
    const p = project();
    const provider: ChatProvider = {
      id: 'anthropic',
      label: 'test',
      check: async () => undefined,
      stream: async () => ({
        blocks: [],
        text: '"Migration de la base"',
        reasoning: '',
        stopReason: 'end_turn',
        refusalCategory: null,
        model: 'claude-haiku-5-5',
        inputTokens: 10,
        outputTokens: 5,
      }),
    };
    const c = createConversation(db, { projectId: p.id, agentId: null, text: 'Comment migrer ma base ?' });
    expect(await generateTitle(db, provider, c.id)).toBeNull(); // pas encore de réponse
    insertMessage(db, { conversationId: c.id, role: 'assistant', content: 'Voici comment.' });
    expect((await generateTitle(db, provider, c.id))?.title).toBe('Migration de la base');

    const renamed = createConversation(db, { projectId: p.id, agentId: null, text: 'Autre question' });
    insertMessage(db, { conversationId: renamed.id, role: 'assistant', content: 'Réponse.' });
    renameConversation(db, renamed.id, 'Mon titre');
    expect(await generateTitle(db, provider, renamed.id)).toBeNull();
    expect(getConversation(db, renamed.id).title).toBe('Mon titre');
  });
});

describe('conversations', () => {
  it('archive automatiquement les conversations inactives, jamais les épinglées', () => {
    const p = project();
    const old = createConversation(db, { projectId: p.id, agentId: null, text: 'Ancienne' });
    const pinned = createConversation(db, { projectId: p.id, agentId: null, text: 'Épinglée' });
    const recent = createConversation(db, { projectId: p.id, agentId: null, text: 'Récente' });
    setConversationPinned(db, pinned.id, true);
    db.prepare(
      `UPDATE conversations SET last_message_at = '2026-01-01T00:00:00.000Z' WHERE id IN (?, ?)`,
    ).run(old.id, pinned.id);
    const now = new Date('2026-12-02T10:00:00Z');
    expect(autoArchiveInactive(db, 0, now)).toBe(0);
    expect(autoArchiveInactive(db, 90, now)).toBe(1);
    expect(getConversation(db, old.id).status).toBe('archived');
    expect(getConversation(db, pinned.id).status).toBe('active');
    expect(getConversation(db, recent.id).status).toBe('active');
  });

  it('exporte le fil affiché en Markdown, sans les réponses vides en échec', () => {
    expect(markdownFileName('Plan : v2 / API?*')).toBe('Plan v2 API.md');
    expect(markdownFileName('   ')).toBe('Conversation.md');
    const p = project();
    const c = createConversation(db, { projectId: p.id, agentId: null, text: 'Première question' });
    insertMessage(db, { conversationId: c.id, role: 'assistant', content: '', status: 'error' });
    sendMessage(db, c.id, 'Deuxième question');
    insertMessage(db, {
      conversationId: c.id,
      role: 'assistant',
      content: 'Une **réponse**.',
      model: 'claude-opus-5-5',
    });
    const markdown = conversationMarkdown(db, c.id, new Date('2026-12-02T10:00:00Z'));
    expect(markdown.startsWith('# Première question\n')).toBe(true);
    expect(markdown).toContain('## Vous — ');
    expect(markdown).toContain('Une **réponse**.');
    expect(markdown).toContain('· claude-opus-5-5');
    expect(markdown.match(/^## /gm)).toHaveLength(3);
    expect(listMessages(db, c.id, null).items).toHaveLength(4);
  });
});

describe('données', () => {
  async function fileDb(name: string) {
    const file = join(dir, name);
    const base = openDatabase(file);
    await migrate(base);
    return { file, base };
  }

  it('reconnaît une base Nucléus et refuse le reste', async () => {
    const { file, base } = await fileDb('export.db');
    base.close();
    expect(() => checkNucleusDatabase(file, LATEST_SCHEMA_VERSION)).not.toThrow();
    expect(() => checkNucleusDatabase(file, 1)).toThrow(/version plus récente/);
    writeFileSync(join(dir, 'texte.db'), 'pas une base');
    expect(() => checkNucleusDatabase(join(dir, 'texte.db'), LATEST_SCHEMA_VERSION)).toThrow(/pas une base/);
  });

  it('restaure une sauvegarde au démarrage, après une copie de la base actuelle', async () => {
    const backups = join(dir, 'backups');
    const { file: dbPath, base } = await fileDb('nucleus.db');
    base.prepare(`INSERT INTO settings (key, value_json) VALUES ('marque', '"avant"')`).run();
    const saved = await backupDatabase(base, backups, 'manual', new Date('2026-12-01T10:00:00Z'), 1);
    base.prepare(`UPDATE settings SET value_json = '"après"' WHERE key = 'marque'`).run();
    base.close();

    // Une seule copie « avant une restauration » gardée : la source ne doit pas disparaître pour autant.
    schedulePendingAction(dir, { kind: 'restore', source: saved });
    expect(await runPendingAction(dir, dbPath, backups, 1)).toBe('restore');
    const restored = openDatabase(dbPath);
    expect(restored.prepare(`SELECT value_json FROM settings WHERE key = 'marque'`).get()).toEqual({
      value_json: '"avant"',
    });
    restored.close();
    expect(
      listBackupInfos(backups)
        .map((b) => b.kind)
        .sort(),
    ).toEqual(['manual', 'pre-restore']);
    expect(await runPendingAction(dir, dbPath, backups, 1)).toBeNull();
  });

  it('efface tout au démarrage, en gardant les sauvegardes', async () => {
    const backups = join(dir, 'backups');
    const { file: dbPath, base } = await fileDb('nucleus.db');
    base.close();
    mkdirSync(join(dir, 'sounds'));
    schedulePendingAction(dir, { kind: 'erase' });
    expect(await runPendingAction(dir, dbPath, backups, 7)).toBe('erase');
    expect(existsSync(dbPath)).toBe(false);
    expect(existsSync(join(dir, 'sounds'))).toBe(false);
    expect(readdirSync(backups)).toHaveLength(1);
  });

  it('importe un son, le relit et le retire', () => {
    const source = join(dir, 'ding.wav');
    writeFileSync(source, Buffer.from([1, 2, 3, 4]));
    expect(importSound(db, dir, source)).toBe('ding.wav');
    expect(readSound(db, dir)).toEqual({ name: 'ding.wav', data: new Uint8Array([1, 2, 3, 4]) });
    expect(() => importSound(db, dir, join(dir, 'texte.txt'))).toThrow(/Format non pris en charge/);
    removeSound(db, dir);
    expect(readSound(db, dir)).toBeNull();
    expect(readdirSync(join(dir, 'sounds'))).toEqual([]);
  });

  it('écrit le journal de diagnostic', () => {
    const log = join(dir, 'logs', 'nucleus.log');
    appendLog(log, 'WARN', ['Attention', { code: 3 }]);
    expect(existsSync(log)).toBe(true);
  });
});
