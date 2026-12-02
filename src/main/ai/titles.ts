// Titre rédigé par l'IA (Réglages › Conversations › Titre automatique) : après la première réponse, si
// la conversation porte encore le titre tiré de son premier message, une courte requête en propose un meilleur.
import { titleFromMessage } from '../../shared/text';
import type { Conversation } from '../../shared/types';
import type { Db } from '../db/connection';
import { threadRows } from '../db/repositories/messages';
import { getConversation, renameConversation } from '../domain/conversations';
import { metered } from './metered';
import type { ChatProvider } from './provider';

/** Modèle rapide et économique pour une tâche aussi courte. */
export const TITLE_MODEL = 'claude-haiku-5-5';

/** Nettoie la proposition du modèle : une ligne, sans guillemets ni ponctuation finale. */
export function cleanTitle(text: string): string | null {
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return null;
  const title = line
    .replace(/^(titre\s*:\s*)/i, '')
    .replace(/^[«"'“*#\s]+|[»"'”*.!\s]+$/g, '')
    .trim()
    .slice(0, 120);
  return title || null;
}

/** Renvoie la conversation renommée, ou null si rien n'a été fait. */
export async function generateTitle(
  db: Db,
  provider: ChatProvider,
  conversationId: string,
): Promise<Conversation | null> {
  const rows = threadRows(db, conversationId);
  const [question, answer] = rows;
  if (rows.length !== 2 || question?.role !== 'user' || answer?.role !== 'assistant') return null;
  if (answer.status !== 'complete') return null;
  // Renommée à la main entre-temps : on n'y touche pas.
  if (getConversation(db, conversationId).title !== titleFromMessage(question.content)) return null;

  const result = await metered(db, provider, { kind: 'title', conversationId, messageId: null }).stream(
    {
      model: TITLE_MODEL,
      system: 'Tu donnes des titres courts et précis à des conversations, en français.',
      messages: [
        {
          role: 'user',
          content: [
            'Propose un titre de 6 mots au plus pour cette conversation. Réponds uniquement par le titre.',
            '',
            `Question : ${question.content.slice(0, 2000)}`,
            '',
            `Réponse : ${answer.content.slice(0, 2000)}`,
          ].join('\n'),
        },
      ],
      effort: 'low',
      maxTokens: 64,
    },
    { onText: () => undefined, onReasoning: () => undefined },
    new AbortController().signal,
  );
  const title = cleanTitle(result.text);
  if (!title) return null;
  // Vérifié à nouveau : l'utilisateur a pu renommer pendant la requête.
  if (getConversation(db, conversationId).title !== titleFromMessage(question.content)) return null;
  return renameConversation(db, conversationId, title);
}
