// Monnaie des montants : réglage de l'utilisateur et taux de référence de la BCE.
// Le fichier public de la BCE (sans compte ni clé, aucune donnée envoyée) n'est téléchargé que si la monnaie
// choisie n'est pas le dollar, au plus une fois par jour ; il est gardé dans les réglages. Sans connexion,
// le dernier taux connu reste en vigueur, ou à défaut un taux approximatif intégré.
import { BUILTIN_RATES, moneyFor, parseEcbRates, type ExchangeRates, type Money } from '../shared/money';
import type { SettingsStore } from './settings';

export const ECB_DAILY_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
/** Après un échec, pas de nouvel essai avant ce délai (le taux connu reste affiché). */
const RETRY_MS = 60 * 60_000;
const TIMEOUT_MS = 10_000;

export type RatesFetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

export interface MoneyService {
  /** Monnaie choisie et taux appliqué, sans attendre le réseau. */
  current(): Money;
  /** Télécharge les taux du jour si la monnaie n'est pas le dollar et qu'ils n'ont pas encore été pris aujourd'hui. */
  refresh(): Promise<void>;
  /** À appeler quand le réglage de la monnaie a pu changer : prévient l'interface et met les taux à jour. */
  settingsChanged(): void;
}

export interface MoneyServiceDeps {
  settings: Pick<SettingsStore, 'get' | 'getExchangeRates' | 'setExchangeRates'>;
  fetch: RatesFetch;
  /** Monnaie ou taux modifiés : l'interface se met à jour. */
  onChange: (money: Money) => void;
  log?: (message: string, error: unknown) => void;
  now?: () => number;
}

const localDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

export function createMoneyService({
  settings,
  fetch,
  onChange,
  log = () => undefined,
  now = Date.now,
}: MoneyServiceDeps): MoneyService {
  let failedAt = 0;
  let inFlight: Promise<void> | null = null;
  let last = '';

  const rates = (): ExchangeRates => {
    const cached = settings.getExchangeRates();
    return cached ? { EUR: cached.EUR, GBP: cached.GBP, date: cached.date, source: 'ecb' } : BUILTIN_RATES;
  };
  const current = () => moneyFor(settings.get('general').currency, rates());
  /** Prévient l'interface seulement si la monnaie ou le taux ont vraiment changé. */
  const notify = () => {
    const money = current();
    const key = JSON.stringify(money);
    if (key === last) return;
    last = key;
    onChange(money);
  };
  last = JSON.stringify(current());

  const download = async () => {
    try {
      const response = await fetch(ECB_DAILY_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed = parseEcbRates(await response.text());
      settings.setExchangeRates({
        EUR: parsed.EUR,
        GBP: parsed.GBP,
        date: parsed.date!,
        source: 'ecb',
        fetchedAt: now(),
      });
      failedAt = 0;
      notify();
    } catch (error) {
      failedAt = now();
      log('Taux de change de la BCE indisponibles', error);
    }
  };

  const refresh = () => {
    if (settings.get('general').currency === 'USD') return Promise.resolve();
    const cached = settings.getExchangeRates();
    if (cached && localDay(cached.fetchedAt) === localDay(now())) return Promise.resolve();
    if (failedAt && now() - failedAt < RETRY_MS) return Promise.resolve();
    inFlight ??= download().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  return {
    current,
    refresh,
    settingsChanged() {
      notify();
      void refresh();
    },
  };
}

/** Taux simulés (développement et tests) : fichier de la BCE du 3 décembre 2026, sans réseau. */
export const FAKE_ECB_XML = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <gesmes:subject>Reference rates</gesmes:subject>
  <Cube>
    <Cube time='2026-12-03'>
      <Cube currency='USD' rate='1.1642'/>
      <Cube currency='JPY' rate='181.12'/>
      <Cube currency='GBP' rate='0.8743'/>
    </Cube>
  </Cube>
</gesmes:Envelope>`;

export const fakeRatesFetch: RatesFetch = async () => new Response(FAKE_ECB_XML, { status: 200 });
