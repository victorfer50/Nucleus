// Monnaie des montants (Réglages › Général). Les tarifs publics d'Anthropic sont en dollars US : tous les
// montants sont calculés en dollars, puis convertis au taux de référence de la BCE pour l'affichage et
// l'export. Fonctions pures, partagées par le processus principal et l'interface.

export const CURRENCIES = ['USD', 'EUR', 'GBP'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CURRENCY_NAMES: Record<Currency, { name: string; symbol: string; inWords: string }> = {
  USD: { name: 'Dollar US', symbol: '$', inWords: 'dollars US' },
  EUR: { name: 'Euro', symbol: '€', inWords: 'euros' },
  GBP: { name: 'Livre sterling', symbol: '£', inWords: 'livres sterling' },
};

/** Taux de change : unités de chaque monnaie pour 1 dollar US. */
export interface ExchangeRates {
  EUR: number;
  GBP: number;
  /** Jour de publication des taux par la BCE (AAAA-MM-JJ) ; null pour les taux intégrés. */
  date: string | null;
  source: 'ecb' | 'builtin';
}

/** Taux approximatifs intégrés : utilisés tant que ceux de la BCE n'ont jamais pu être téléchargés. */
export const BUILTIN_RATES: ExchangeRates = { EUR: 0.92, GBP: 0.77, date: null, source: 'builtin' };

/** Monnaie d'affichage et taux appliqué aux montants calculés en dollars. */
export interface Money {
  currency: Currency;
  /** Unités de la monnaie pour 1 dollar (1 pour le dollar). */
  rate: number;
  /** Jour des taux de la BCE ; null pour le dollar (pas de conversion) ou les taux intégrés. */
  date: string | null;
  /** Origine du taux ; null pour le dollar. */
  source: 'ecb' | 'builtin' | null;
}

export const DOLLARS: Money = { currency: 'USD', rate: 1, date: null, source: null };

export function moneyFor(currency: Currency, rates: ExchangeRates): Money {
  if (currency === 'USD') return DOLLARS;
  return { currency, rate: rates[currency], date: rates.date, source: rates.source };
}

/** Montant en dollars converti dans la monnaie choisie. */
export function convertUsd(usd: number, money: Money): number {
  return usd * money.rate;
}

const formatters = new Map<Currency, Intl.NumberFormat>();
function formatter(currency: Currency): Intl.NumberFormat {
  let f = formatters.get(currency);
  if (!f) {
    f = new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    formatters.set(currency, f);
  }
  return f;
}

/** Montant calculé en dollars, écrit dans la monnaie choisie : « 12,34 € », « < 0,01 £ » si infime. */
export function formatMoney(usd: number, money: Money): string {
  const n = convertUsd(usd, money);
  if (n > 0 && n < 0.005) return `< ${formatter(money.currency).format(0.01)}`;
  return formatter(money.currency).format(n);
}

const rateNumber = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 4 });
const dayFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** Taux lisible : « 1 $ = 0,859 € » ; null pour le dollar. */
export function formatRate(money: Money): string | null {
  if (money.currency === 'USD') return null;
  return `1 $ = ${rateNumber.format(money.rate)} ${CURRENCY_NAMES[money.currency].symbol}`;
}

/** Jour des taux de la BCE en toutes lettres : « 3 décembre 2026 ». */
export function formatRateDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayFormat.format(new Date(y!, m! - 1, d!));
}

/** Origine du taux, en une phrase courte : « taux de la BCE du 3 décembre 2026 (1 $ = 0,859 €) ». */
export function describeRate(money: Money): string | null {
  const rate = formatRate(money);
  if (!rate) return null;
  return money.source === 'ecb' && money.date
    ? `taux de référence de la BCE du ${formatRateDay(money.date)} (${rate})`
    : `taux approximatif intégré à Nucléus (${rate}), en attendant celui de la BCE`;
}

/**
 * Taux du fichier quotidien de la BCE (eurofxref-daily.xml), exprimés pour 1 euro, ramenés à 1 dollar.
 * Lève une erreur si le fichier ne contient pas le jour, le dollar et la livre.
 */
export function parseEcbRates(xml: string): ExchangeRates {
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  const rate = (code: string) => {
    const match = new RegExp(`currency=['"]${code}['"]\\s+rate=['"]([0-9.]+)['"]`).exec(xml);
    const value = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(value) || value <= 0) throw new Error(`Taux ${code} absent du fichier de la BCE`);
    return value;
  };
  if (!date) throw new Error('Date absente du fichier de la BCE');
  const usd = rate('USD');
  return { EUR: 1 / usd, GBP: rate('GBP') / usd, date, source: 'ecb' };
}
