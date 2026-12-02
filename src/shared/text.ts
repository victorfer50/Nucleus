// Outils de texte partagés : recherche sans accents ni casse, titres de conversation.

/** Forme « repliée » d'un texte : minuscules, sans accents ni ligatures (« Équipe Œuvre » → « equipe oeuvre »). */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .replace(/ß/g, 'ss')
    .toLowerCase();
}

export const DEFAULT_CONVERSATION_TITLE = 'Nouvelle conversation';
const TITLE_MAX = 60;

/** Titre tiré du premier message : sa première ligne, raccourcie au mot près. */
export function titleFromMessage(text: string): string {
  const line = text.trim().split(/\r?\n/, 1)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  if (!line) return DEFAULT_CONVERSATION_TITLE;
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.–-]+$/, '')}…`;
}

/** Titre d'une conversation née d'un ticket : « PROJ-12 · Titre du ticket », raccourci au mot près. */
export function ticketTitle(ticket: { key: string; title: string }): string {
  return titleFromMessage(ticket.key + ' · ' + ticket.title);
}
