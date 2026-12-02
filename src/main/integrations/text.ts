// Conversion des descriptions en texte brut et classement des statuts.
import { foldText } from '../../shared/text';
import type { TicketStatusCategory } from '../../shared/types';

/** Longueur maximale gardée d'une description dans la copie locale. */
export const DESCRIPTION_MAX = 12_000;

export function clip(text: string, max = DESCRIPTION_MAX): string {
  const clean = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
}

const ADF_BLOCKS = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'rule',
  'panel',
  'mediaSingle',
]);

/** Document Atlassian (ADF, descriptions Jira v3) → texte brut lisible. */
export function adfToText(doc: unknown): string {
  if (typeof doc === 'string') return clip(doc);
  const out: string[] = [];
  const walk = (node: AdfNode, prefix: string) => {
    switch (node.type) {
      case 'text':
        out.push(node.text ?? '');
        return;
      case 'hardBreak':
        out.push('\n');
        return;
      case 'mention':
      case 'emoji':
      case 'status':
      case 'date':
        out.push(String(node.attrs?.text ?? node.attrs?.shortName ?? node.attrs?.timestamp ?? ''));
        return;
      case 'inlineCard':
      case 'blockCard':
        out.push(String(node.attrs?.url ?? ''));
        return;
      case 'rule':
        out.push('\n---\n');
        return;
      case 'listItem':
        out.push(`\n${prefix}`);
        break;
      case 'tableRow':
        out.push('\n');
        break;
      case 'tableCell':
      case 'tableHeader':
        out.push(' | ');
        break;
    }
    const childPrefix = node.type === 'bulletList' ? '- ' : node.type === 'orderedList' ? '1. ' : prefix;
    for (const child of node.content ?? []) walk(child, childPrefix);
    if (node.type && ADF_BLOCKS.has(node.type)) out.push('\n\n');
    if (node.type === 'bulletList' || node.type === 'orderedList') out.push('\n');
  };
  if (doc && typeof doc === 'object') walk(doc as AdfNode, '');
  return clip(out.join(''));
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  eacute: 'é',
  egrave: 'è',
  agrave: 'à',
  ccedil: 'ç',
  rsquo: '’',
  lsquo: '‘',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  ndash: '–',
  mdash: '—',
};

/** HTML (descriptions Azure DevOps, Gemini) → texte brut lisible. */
export function htmlToText(html: unknown): string {
  if (typeof html !== 'string' || !html) return '';
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|h[1-6]|tr|blockquote|pre|ul|ol|table)>/gi, '\n')
    .replace(/<(td|th)[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
      if (entity[0] === '#') {
        const code =
          entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
      }
      return ENTITIES[entity.toLowerCase()] ?? match;
    });
  return clip(text);
}

const DONE_WORDS = [
  'done',
  'closed',
  'close',
  'complete',
  'resolved',
  'removed',
  'cancel',
  'rejected',
  'released',
  'archived',
  'termine',
  'fini',
  'fait',
  'ferme',
  'clos',
  'livre',
  'resolu',
  'abandonne',
  'annule',
  'rejete',
  'supprime',
];
const PROGRESS_WORDS = [
  'progress',
  'doing',
  'active',
  'review',
  'testing',
  'test',
  'qa',
  'blocked',
  'development',
  'dev',
  'wip',
  'committed',
  'en cours',
  'revue',
  'recette',
  'validation',
  'bloque',
  'developpement',
  'traitement',
];

/** Catégorie d'un statut d'après son nom (Azure DevOps, Trello, Gemini) : « À faire » par défaut. */
export function categoryFromName(name: string): TicketStatusCategory {
  const folded = ` ${foldText(name).replace(/[^a-z0-9]+/g, ' ')} `;
  const has = (words: string[]) => words.some((w) => folded.includes(` ${w} `) || folded.includes(` ${w}`));
  if (has(DONE_WORDS)) return 'done';
  if (has(PROGRESS_WORDS)) return 'in_progress';
  return 'todo';
}
