// Nombres, montants et dates de la page Consommation, en français. Fonctions pures : testées unitairement.
import type { UsagePeriod, UsageReport } from '../../../../shared/types';

const integer = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const dollars = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'USD',
  currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Entier complet : « 12 345 ». */
export function formatInteger(n: number): string {
  return integer.format(n);
}

/** Nombre abrégé : « 950 », « 12,3 k », « 4,2 M », « 1,1 Md ». */
export function formatCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs < 1000) return integer.format(n);
  if (abs < 1_000_000) return `${oneDecimal.format(n / 1000)} k`;
  if (abs < 1_000_000_000) return `${oneDecimal.format(n / 1_000_000)} M`;
  return `${oneDecimal.format(n / 1_000_000_000)} Md`;
}

/** Équivalent API : « 12,34 $ », « < 0,01 $ » pour une somme non nulle mais infime. */
export function formatCost(n: number): string {
  if (n > 0 && n < 0.005) return `< ${dollars.format(0.01)}`;
  return dollars.format(n);
}

/** Durée courte : « 850 ms », « 4,2 s », « 2 min 05 s ». */
export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${integer.format(ms)} ms`;
  if (ms < 60_000) return `${oneDecimal.format(ms / 1000)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} min ${String(seconds).padStart(2, '0')} s`;
}

/** Part en pourcentage : « 42 % », « < 1 % ». */
export function formatShare(part: number, total: number): string {
  if (total <= 0 || part <= 0) return '0 %';
  const share = (part / total) * 100;
  return share < 1 ? '< 1 %' : `${integer.format(share)} %`;
}

/** Évolution par rapport à la période précédente ; null quand elle n'a pas de sens (rien avant). */
export function formatDelta(current: number, previous: number | null | undefined): string | null {
  if (previous === null || previous === undefined) return null;
  if (previous === 0) return current === 0 ? '=' : 'nouveau';
  const change = ((current - previous) / previous) * 100;
  if (Math.abs(change) < 0.5) return '=';
  const sign = change > 0 ? '+' : '−';
  return `${sign}${integer.format(Math.abs(change))} %`;
}

export const PERIOD_OPTIONS: { value: UsagePeriod; label: string; long: string }[] = [
  { value: '7d', label: '7 j', long: '7 jours' },
  { value: '30d', label: '30 j', long: '30 jours' },
  { value: '90d', label: '90 j', long: '90 jours' },
  { value: '365d', label: '12 mois', long: '12 mois' },
  { value: 'all', label: 'Tout', long: 'tout l’historique' },
];

const dayFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const dayYearFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const monthFormat = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' });
const weekdayFormat = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const dateTimeFormat = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const timeFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Date locale AAAA-MM-JJ → Date à minuit, heure locale. */
export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
}

/** « Du 3 nov. au 2 déc. 2026 », ou « Depuis le 3 nov. 2025 » pour tout l'historique. */
export function periodRange(report: Pick<UsageReport, 'from' | 'to' | 'firstEventAt'>): string {
  const to = new Date(report.to);
  const from = report.from
    ? new Date(report.from)
    : report.firstEventAt
      ? new Date(report.firstEventAt)
      : null;
  if (!from) return 'Aucune requête enregistrée';
  const sameYear = from.getFullYear() === to.getFullYear();
  if (!report.from) return `Depuis le ${dayYearFormat.format(from)}`;
  return `Du ${(sameYear ? dayFormat : dayYearFormat).format(from)} au ${dayYearFormat.format(to)}`;
}

/** Libellé d'un intervalle de la courbe : axe (court) et info-bulle (long). */
export function bucketLabel(
  start: string,
  granularity: UsageReport['granularity'],
): { short: string; long: string } {
  const date = parseDay(start);
  if (granularity === 'month') {
    const label = monthFormat.format(date);
    return { short: label, long: label.charAt(0).toUpperCase() + label.slice(1) };
  }
  if (granularity === 'week') {
    return { short: dayFormat.format(date), long: `Semaine du ${dayYearFormat.format(date)}` };
  }
  const long = weekdayFormat.format(date);
  return { short: dayFormat.format(date), long: long.charAt(0).toUpperCase() + long.slice(1) };
}

/** Horodatage d'une requête : « 2 déc., 14:32 ». */
export function formatDateTime(iso: string): string {
  return dateTimeFormat.format(new Date(iso));
}

export function formatTime(iso: string): string {
  return timeFormat.format(new Date(iso));
}

export const WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

/** Graduations « rondes » de 0 à au moins `max` : 1, 2 ou 5 × 10ⁿ. */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? 10 * power;
  const ticks: number[] = [];
  for (let v = 0; v < max + step * 0.999; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}
