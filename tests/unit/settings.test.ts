import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/main/db/connection';
import { createSettingsStore, type SettingsStore } from '../../src/main/settings';
import { createTestDb } from './helpers';

describe('réglages', () => {
  let db: Db;
  let settings: SettingsStore;
  beforeEach(async () => {
    db = await createTestDb();
    settings = createSettingsStore(db);
  });
  afterEach(() => db.close());

  it('renvoie la valeur par défaut tant que rien n’est enregistré', () => {
    expect(settings.get('theme')).toBe('dark');
  });

  it('enregistre une valeur valide', () => {
    settings.set('theme', 'light');
    expect(createSettingsStore(db).get('theme')).toBe('light');
  });

  it('refuse une valeur invalide sans rien écrire', () => {
    expect(() => settings.set('theme', 'rose')).toThrow();
    expect(settings.get('theme')).toBe('dark');
  });

  it('ignore une valeur corrompue en base', () => {
    db.prepare(`INSERT INTO settings (key, value_json) VALUES ('theme', '{pas du json')`).run();
    expect(settings.get('theme')).toBe('dark');
  });

  it('mémorise l’état de la fenêtre', () => {
    expect(settings.getWindowState()).toBeUndefined();
    const state = { x: 10, y: 20, width: 1280, height: 800, maximized: true };
    settings.setWindowState(state);
    expect(settings.getWindowState()).toEqual(state);
  });

  it('garde la monnaie choisie ; le dollar pour les réglages enregistrés avant son ajout', () => {
    const before = { startupView: 'space', closeToTray: true, globalShortcut: null, confirmArchive: false };
    db.prepare(`INSERT INTO settings (key, value_json) VALUES ('general', ?)`).run(JSON.stringify(before));
    expect(settings.get('general')).toEqual({ ...before, currency: 'USD' });
    settings.set('general', { ...before, currency: 'EUR' });
    expect(createSettingsStore(db).get('general').currency).toBe('EUR');
    expect(() => settings.set('general', { ...before, currency: 'JPY' })).toThrow();
  });

  it('mémorise les derniers taux de change de la BCE', () => {
    expect(settings.getExchangeRates()).toBeUndefined();
    const rates = { EUR: 0.86, GBP: 0.75, date: '2026-12-03', source: 'ecb' as const, fetchedAt: 1 };
    settings.setExchangeRates(rates);
    expect(createSettingsStore(db).getExchangeRates()).toEqual(rates);
    expect(() => settings.setExchangeRates({ ...rates, EUR: -1 })).toThrow();
  });
});
