// Export d'une conversation en Markdown : le fil affiché (versions choisies), lisible hors de Nucléus.
import type { Db } from '../db/connection';
import { findAgent } from '../db/repositories/agents';
import { threadRows } from '../db/repositories/messages';
import { getConversation } from './conversations';
import { getProject } from './projects';

const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(iso));

/** Nom de fichier sûr sous Windows, tiré du titre. */
export function markdownFileName(title: string): string {
  const safe = [...title]
    // Caractères interdits dans un nom de fichier Windows, et caractères de contrôle.
    .map((ch) => ('<>:"/\\|?*'.includes(ch) || ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${safe || 'Conversation'}.md`;
}

export function conversationMarkdown(db: Db, conversationId: string, now = new Date()): string {
  const conversation = getConversation(db, conversationId);
  const project = getProject(db, conversation.projectId);
  const agentName = conversation.agentId
    ? (findAgent(db, conversation.agentId)?.name ?? 'Agent')
    : (conversation.agentNameSnapshot ?? null);
  const speaker = agentName ?? project.name;

  const lines = [
    `# ${conversation.title}`,
    '',
    `_${[project.name, agentName].filter(Boolean).join(' › ')} · exporté de Nucléus le ${dateTime(now.toISOString())}_`,
  ];
  for (const row of threadRows(db, conversationId)) {
    if (row.role !== 'user' && row.role !== 'assistant') continue;
    const failed = row.role === 'assistant' && row.status !== 'complete';
    if (failed && !row.content.trim()) continue;
    const who = row.role === 'user' ? 'Vous' : speaker;
    const model = row.role === 'assistant' && row.model ? ` · ${row.model}` : '';
    lines.push('', '---', '', `## ${who} — ${dateTime(row.created_at)}${model}`, '', row.content.trim());
    if (failed) lines.push('', '_(réponse interrompue)_');
  }
  return `${lines.join('\n')}\n`;
}
