import { describe, expect, it, vi } from 'vitest';
import { createMoneyService, FAKE_ECB_XML, ECB_DAILY_URL, type RatesFetch } from '../../src/main/money';
import type { CachedExchangeRates } from '../../src/main/settings';
import {
  BUILTIN_RATES,
  DOLLARS,
  describeRate,
  formatMoney,
  formatRate,
  moneyFor,
  parseEcbRates,
  type Currency,
  type Money,
} from '../../src/shared/money';
import { DEFAULT_SETTINGS, type GeneralSettings } from '../../src/shared/types';

// Intl insère des espaces insécables : on les normalise pour comparer.
const plain = (s: string | null) => s?.replace(/[\u202f\u00a0]/g, ' ') ?? null;

const ECB = { EUR: 0.5, GBP: 0.25, date: '2026-12-03', source: 'ecb' } as const;

describe('montants dans la monnaie choisie', () => {
  it('écrit les dollars sans conversion, et les sommes infimes comme telles', () => {
    expect(plain(formatMoney(12.345, DOLLARS))).toBe('12,35 $');
    expect(plain(formatMoney(0, DOLLARS))).toBe('0,00 $');
    expect(plain(formatMoney(0.001, DOLLARS))).toBe('< 0,01 $');
    expect(formatRate(DOLLARS)).toBeNull();
    expect(describeRate(DOLLARS)).toBeNull();
  });

  it('convertit en euros et en livres au taux donné', () => {
    expect(plain(formatMoney(10, moneyFor('EUR', ECB)))).toBe('5,00 €');
    expect(plain(formatMoney(10, moneyFor('GBP', ECB)))).toBe('2,50 £');
    expect(plain(formatMoney(0.012, moneyFor('GBP', ECB)))).toBe('< 0,01 £');
    expect(moneyFor('USD', ECB)).toEqual(DOLLARS);
  });

  it('dit d’où vient le taux', () => {
    expect(plain(describeRate(moneyFor('EUR', ECB)))).toBe(
      'taux de référence de la BCE du 3 décembre 2026 (1 $ = 0,5 €)',
    );
    expect(plain(describeRate(moneyFor('GBP', BUILTIN_RATES)))).toBe(
      'taux approximatif intégré à Nucléus (1 $ = 0,77 £), en attendant celui de la BCE',
    );
  });

  it('lit le fichier quotidien de la BCE et ramène ses taux au dollar', () => {
    const rates = parseEcbRates(FAKE_ECB_XML);
    expect(rates.date).toBe('2026-12-03');
    expect(rates.source).toBe('ecb');
    expect(rates.EUR).toBeCloseTo(1 / 1.1642, 6);
    expect(rates.GBP).toBeCloseTo(0.8743 / 1.1642, 6);
    expect(plain(formatRate(moneyFor('EUR', rates)))).toBe('1 $ = 0,859 €');
    expect(() => parseEcbRates('<html>Maintenance</html>')).toThrow();
    expect(() => parseEcbRates("<Cube time='2026-12-03'><Cube currency='USD' rate='1.16'/></Cube>")).toThrow(
      /GBP/,
    );
  });
});

describe('taux de change de la BCE', () => {
  const HOUR = 3_600_000;
  /** 4 décembre 2026, 10 h, heure locale. */
  const START = new Date(2026, 11, 4, 10).getTime();

  function setup(currency: Currency, cached?: CachedExchangeRates) {
    let general: GeneralSettings = { ...DEFAULT_SETTINGS.general, currency };
    let stored = cached;
    let clock = START;
    const changes: Money[] = [];
    const fetch = vi.fn<RatesFetch>(async () => new Response(FAKE_ECB_XML, { status: 200 }));
    const log = vi.fn();
    const service = createMoneyService({
      settings: {
        get: (() => general) as never,
        getExchangeRates: () => stored,
        setExchangeRates: (rates) => {
          stored = rates;
        },
      },
      fetch,
      onChange: (money) => changes.push(money),
      log,
      now: () => clock,
    });
    return {
      service,
      fetch,
      log,
      changes,
      stored: () => stored,
      setCurrency: (next: Currency) => {
        general = { ...general, currency: next };
      },
      advance: (ms: number) => {
        clock += ms;
      },
    };
  }

  it('ne télécharge rien tant que la monnaie est le dollar', async () => {
    const t = setup('USD');
    await t.service.refresh();
    expect(t.fetch).not.toHaveBeenCalled();
    expect(t.service.current()).toEqual(DOLLARS);
  });

  it('prend le taux intégré, puis celui de la BCE une fois téléchargé', async () => {
    const t = setup('EUR');
    expect(t.service.current()).toMatchObject({
      currency: 'EUR',
      rate: BUILTIN_RATES.EUR,
      source: 'builtin',
    });
    await t.service.refresh();
    expect(t.fetch).toHaveBeenCalledWith(ECB_DAILY_URL, expect.anything());
    expect(t.stored()).toMatchObject({ date: '2026-12-03', source: 'ecb', fetchedAt: START });
    expect(t.service.current()).toMatchObject({ currency: 'EUR', date: '2026-12-03', source: 'ecb' });
    expect(t.changes).toHaveLength(1);
  });

  it('télécharge au plus une fois par jour, une seule fois même si on le demande deux fois', async () => {
    const t = setup('GBP');
    await Promise.all([t.service.refresh(), t.service.refresh()]);
    t.advance(6 * HOUR);
    await t.service.refresh();
    expect(t.fetch).toHaveBeenCalledTimes(1);
    t.advance(20 * HOUR); // lendemain
    await t.service.refresh();
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  it('garde le dernier taux connu sans connexion, et ne réessaie qu’au bout d’une heure', async () => {
    const yesterday: CachedExchangeRates = { ...ECB, date: '2026-12-02', fetchedAt: START - 24 * HOUR };
    const t = setup('EUR', yesterday);
    t.fetch.mockRejectedValue(new Error('hors ligne'));
    await t.service.refresh();
    expect(t.log).toHaveBeenCalledTimes(1);
    expect(t.service.current()).toMatchObject({ rate: 0.5, date: '2026-12-02', source: 'ecb' });
    t.advance(30 * 60_000);
    await t.service.refresh();
    expect(t.fetch).toHaveBeenCalledTimes(1);
    t.advance(31 * 60_000);
    await t.service.refresh();
    expect(t.fetch).toHaveBeenCalledTimes(2);
    expect(t.changes).toHaveLength(0);
  });

  it('prévient l’interface quand la monnaie change, puis quand le taux du jour arrive', async () => {
    const t = setup('USD');
    t.service.settingsChanged();
    expect(t.changes).toHaveLength(0);
    t.setCurrency('EUR');
    t.service.settingsChanged();
    expect(t.changes[0]).toMatchObject({ currency: 'EUR', source: 'builtin' });
    await vi.waitFor(() => expect(t.changes).toHaveLength(2));
    expect(t.changes[1]).toMatchObject({ currency: 'EUR', source: 'ecb' });
    t.setCurrency('USD');
    t.service.settingsChanged();
    expect(t.changes[2]).toEqual(DOLLARS);
  });
});
