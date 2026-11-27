// Rendu Markdown minimal et sûr : paragraphes, listes, blocs de code, `code` et **gras**.
// Aucun HTML n'est interprété : le texte devient des éléments React.
import type { ReactNode } from 'react';
import { parseBlocks } from './parseMarkdown';

/** `code` et **gras** dans une ligne. */
function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`)/g).flatMap((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
      return [<code key={i}>{part.slice(1, -1)}</code>];
    }
    return part
      .split(/(\*\*[^*]+\*\*)/g)
      .map((seg, j) =>
        seg.startsWith('**') && seg.endsWith('**') && seg.length > 4 ? (
          <strong key={`${i}-${j}`}>{seg.slice(2, -2)}</strong>
        ) : (
          seg
        ),
      );
  });
}

export function Markdown({ text }: { text: string }) {
  return (
    <>
      {parseBlocks(text).map((block, i) => {
        switch (block.kind) {
          case 'code':
            return (
              <pre key={i}>
                <code data-lang={block.lang || undefined}>{block.text}</code>
              </pre>
            );
          case 'h':
            return (
              <p key={i}>
                <strong>{inline(block.text)}</strong>
              </p>
            );
          case 'ol':
          case 'ul': {
            const List = block.kind;
            return (
              <List key={i}>
                {block.items.map((item, j) => (
                  <li key={j}>{inline(item)}</li>
                ))}
              </List>
            );
          }
          case 'p':
            return (
              <p key={i}>
                {block.lines.map((line, j) => (
                  <span key={j}>
                    {j > 0 && <br />}
                    {inline(line)}
                  </span>
                ))}
              </p>
            );
        }
      })}
    </>
  );
}
