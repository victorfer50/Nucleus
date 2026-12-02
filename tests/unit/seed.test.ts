import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/main/db/connection';
import { listAgents } from '../../src/main/db/repositories/agents';
import { listProjects } from '../../src/main/db/repositories/projects';
import { loadExample, loadStressData } from '../../src/main/db/seed';
import { uuidv7 } from '../../src/main/ids';
import { createTestDb } from './helpers';

describe('identifiants', () => {
  it('produit des UUID v7 triés dans l’ordre de création', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });
});

describe('jeux de données', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });
  afterEach(() => db.close());

  it('charge l’exemple de la maquette une seule fois', () => {
    expect(loadExample(db)).toBe(true);
    expect(listProjects(db).map((p) => p.name)).toEqual([
      'Projet Alpha',
      'Projet Beta',
      'Projet Gamma',
      'Projet Delta',
    ]);
    expect(listAgents(db)).toHaveLength(27);
    expect(loadExample(db)).toBe(false);
    expect(listAgents(db)).toHaveLength(27);
  });

  it('lit la configuration, les outils et l’héritage du modèle', () => {
    loadExample(db);
    const agents = listAgents(db);
    const dev = agents.find((a) => a.name === 'Agent Développement' && a.parentId === null)!;
    const front = agents.find((a) => a.name === 'Développement Frontend')!;
    expect(dev.config).toMatchObject({ model: 'claude-opus-5-5', effort: 'high', maxTokens: 16000 });
    expect(dev.config.tools.sort()).toEqual(['fs.read', 'fs.write', 'git', 'shell']);
    expect(dev.config.systemPrompt).toContain('Agent Développement');
    expect(front.parentId).toBe(dev.id);
    expect(front.config.model).toBeNull();
  });

  // Jeu volumineux (10 000 conversations, 30 000 messages indexés) : plus long que la limite par défaut.
  it('génère le jeu de charge de 300 agents', () => {
    expect(loadStressData(db, 300)).toBe(true);
    expect(listProjects(db)).toHaveLength(6);
    expect(listAgents(db)).toHaveLength(300);
  }, 30_000);
});
