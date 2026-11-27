// Découpage Markdown minimal en blocs (paragraphes, titres, listes, code). Fonction pure, testée unitairement.

export type Block =
  | { kind: 'p'; lines: string[] }
  | { kind: 'h'; text: string }
  | { kind: 'ol' | 'ul'; items: string[] }
  | { kind: 'code'; lang: string; text: string };

const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const UNORDERED = /^\s*[-*•]\s+(.*)$/;
const HEADING = /^#{1,4}\s+(.*)$/;
const FENCE = /^\s*```\s*([\w+-]*)\s*$/;

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i]!)) body.push(lines[i++]!);
      blocks.push({ kind: 'code', lang: fence[1] ?? '', text: body.join('\n') });
      continue;
    }
    if (!line.trim()) continue;
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: 'h', text: heading[1]! });
      continue;
    }
    for (const [kind, re] of [
      ['ol', ORDERED],
      ['ul', UNORDERED],
    ] as const) {
      if (re.test(line)) {
        const items: string[] = [];
        while (i < lines.length && re.test(lines[i]!)) items.push(re.exec(lines[i++]!)![1]!);
        i--;
        blocks.push({ kind, items });
        break;
      }
    }
    if (ORDERED.test(line) || UNORDERED.test(line)) continue;
    const last = blocks[blocks.length - 1];
    const previous = lines[i - 1];
    if (last?.kind === 'p' && previous !== undefined && previous.trim()) last.lines.push(line);
    else blocks.push({ kind: 'p', lines: [line] });
  }
  return blocks;
}
