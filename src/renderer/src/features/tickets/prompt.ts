// Premier message proposé par « Discuter de ce ticket » : modifiable, jamais envoyé d'office.
import type { ConversationTicket, TicketDetail } from '../../../../shared/types';
import { SERVICES } from '../integrations/services';

/** Longueur maximale de la description reprise dans le message. */
export const PROMPT_DESCRIPTION_MAX = 6000;

export function ticketSnapshot(ticket: TicketDetail): ConversationTicket {
  return { kind: ticket.kind, key: ticket.key, title: ticket.title, url: ticket.url };
}

export function ticketPrompt(ticket: TicketDetail): string {
  const service = SERVICES[ticket.kind].name;
  const facts = [
    ticket.type && `- Type : ${ticket.type}`,
    ticket.status && `- Statut : ${ticket.status}`,
    ticket.priority && `- Priorité : ${ticket.priority}`,
    `- Assigné à : ${ticket.assignee ?? 'personne'}`,
    `- Lien : ${ticket.url}`,
  ].filter(Boolean);
  const description = ticket.description.trim();
  const clipped =
    description.length > PROMPT_DESCRIPTION_MAX
      ? `${description.slice(0, PROMPT_DESCRIPTION_MAX).trimEnd()}…\n(description raccourcie)`
      : description;
  return [
    `Je voudrais travailler sur ce ticket ${service} :`,
    '',
    `**${ticket.key} — ${ticket.title}**`,
    ...facts,
    '',
    'Description :',
    clipped || '(aucune description)',
    '',
    'Peux-tu l’analyser et me proposer un plan d’action ?',
  ].join('\n');
}
