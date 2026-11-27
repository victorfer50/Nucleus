import { describe, expect, it } from 'vitest';
import { parseBlocks } from '../../src/renderer/src/features/chat/parseMarkdown';
import { messageTime, relativeTime } from '../../src/renderer/src/lib/format';

// Dates locales : les tests ne dépendent pas du fuseau de la machine.
const now = new Date(2026, 10, 26, 15, 30); // jeudi 26 novembre 2026, 15:30
const at = (d: number, h: number, m = 0, y = 2026, month = 10) => new Date(y, month, d, h, m).toISOString();

describe('dates relatives', () => {
  it('va de « à l’instant » à la date complète', () => {
    expect(relativeTime(new Date(2026, 10, 26, 15, 29, 30).toISOString(), now)).toBe('à l’instant');
    expect(relativeTime(at(26, 15, 29), now)).toBe('il y a 1 min');
    expect(relativeTime(at(26, 15, 18), now)).toBe('il y a 12 min');
    expect(relativeTime(at(26, 9, 0), now)).toBe('il y a 6 h');
    expect(relativeTime(at(25, 23, 50), now)).toBe('hier');
    expect(relativeTime(at(23, 10), now)).toBe('lun.');
    expect(relativeTime(at(18, 10), now)).toBe('18 nov.');
    expect(relativeTime(at(2, 10, 0, 2025, 11), now)).toBe('2 déc. 2025');
  });

  it('horodate les messages', () => {
    expect(messageTime(at(26, 9, 5), now)).toBe('09:05');
    expect(messageTime(at(25, 16, 42), now)).toBe('hier, 16:42');
    expect(messageTime(at(18, 8, 0), now)).toBe('18 nov., 08:00');
  });
});

describe('Markdown minimal', () => {
  it('reconnaît paragraphes, listes, titres et blocs de code', () => {
    const blocks = parseBlocks(
      [
        '# Plan',
        'Première ligne',
        'suite du paragraphe',
        '',
        '1. un',
        '2. deux',
        '- puce',
        '```ts',
        'const a = 1;',
        '',
        'const b = 2;',
        '```',
        'Fin',
      ].join('\n'),
    );
    expect(blocks).toEqual([
      { kind: 'h', text: 'Plan' },
      { kind: 'p', lines: ['Première ligne', 'suite du paragraphe'] },
      { kind: 'ol', items: ['un', 'deux'] },
      { kind: 'ul', items: ['puce'] },
      { kind: 'code', lang: 'ts', text: 'const a = 1;\n\nconst b = 2;' },
      { kind: 'p', lines: ['Fin'] },
    ]);
  });

  it('garde le HTML comme du texte', () => {
    expect(parseBlocks('<img src=x onerror=alert(1)>')).toEqual([
      { kind: 'p', lines: ['<img src=x onerror=alert(1)>'] },
    ]);
  });

  it('ferme un bloc de code resté ouvert à la fin du texte', () => {
    expect(parseBlocks('```\nx = 1')).toEqual([{ kind: 'code', lang: '', text: 'x = 1' }]);
  });
});
