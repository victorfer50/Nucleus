// Dates lisibles en français. Fonctions pures : testées unitairement.

const timeFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const weekdayFormat = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const dayMonthFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const fullFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const DAY_MS = 86_400_000;

/** Écart en jours calendaires (0 = aujourd'hui, 1 = hier…). */
function daysBetween(date: Date, now: Date): number {
  return Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS);
}

/** Ancienneté courte pour les listes : « à l’instant », « il y a 5 min », « hier », « lun. », « 18 nov. ». */
export function relativeTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const seconds = (now.getTime() - date.getTime()) / 1000;
  const days = daysBetween(date, now);
  if (seconds < 60) return 'à l’instant';
  if (seconds < 3600) return `il y a ${Math.floor(seconds / 60)} min`;
  if (days === 0) return `il y a ${Math.floor(seconds / 3600)} h`;
  if (days === 1) return 'hier';
  if (days < 7) return weekdayFormat.format(date);
  if (date.getFullYear() === now.getFullYear()) return dayMonthFormat.format(date);
  return fullFormat.format(date);
}

/** Horodatage d'un message : « 14:32 », « hier, 14:32 », « 18 nov., 14:32 ». */
export function messageTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const time = timeFormat.format(date);
  const days = daysBetween(date, now);
  if (days === 0) return time;
  if (days === 1) return `hier, ${time}`;
  const day =
    date.getFullYear() === now.getFullYear() ? dayMonthFormat.format(date) : fullFormat.format(date);
  return `${day}, ${time}`;
}
