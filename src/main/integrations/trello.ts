// Trello : clé d'API (Power-Up) et jeton en lecture seule, envoyés dans l'en-tête OAuth (jamais dans l'adresse).
// Une carte = un ticket ; sa liste en donne le statut.
import type { TicketRecord } from '../db/repositories/integrations';
import { type ConnectorFactory } from './connector';
import { isoDate, requestJson, str } from './http';
import { categoryFromName, clip } from './text';

const SERVICE = 'Trello';
const API = 'https://api.trello.com/1';

interface Card {
  id: string;
  idShort?: number;
  name?: string;
  desc?: string;
  idList?: string;
  idMembers?: string[];
  url?: string;
  dateLastActivity?: string;
  closed?: boolean;
  labels?: { name?: string }[];
}

/** Date de création d'une carte : les 8 premiers caractères de son identifiant sont un horodatage. */
function createdFromId(id: string): string | null {
  const seconds = parseInt(id.slice(0, 8), 16);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
}

const quote = (value: string) => value.replace(/[\\"]/g, '');

export const trelloConnector: ConnectorFactory = (credentials, fetch) => {
  const headers = {
    Authorization: `OAuth oauth_consumer_key="${quote(credentials.key ?? '')}", oauth_token="${quote(credentials.token)}"`,
  };
  const get = <T>(path: string) => requestJson<T>(fetch, `${API}${path}`, { service: SERVICE, headers });

  return {
    async test() {
      const me = await get<{ id?: string; fullName?: string; username?: string }>(
        '/members/me?fields=id,fullName,username',
      );
      if (!me?.id) throw new Error('Réponse de Trello sans identifiant de membre.');
      return { id: me.id, label: me.fullName || me.username || 'Compte Trello' };
    },

    async projects() {
      const boards = await get<{ id: string; name: string }[]>(
        '/members/me/boards?filter=open&fields=id,name',
      );
      return (boards ?? [])
        .map((b) => ({ id: b.id, key: '', name: b.name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    },

    async tickets(source) {
      const board = encodeURIComponent(source.remoteId);
      const [lists, members, cards] = await Promise.all([
        get<{ id: string; name: string; closed?: boolean }[]>(
          `/boards/${board}/lists?filter=all&fields=id,name,closed`,
        ),
        get<{ id: string; fullName?: string; username?: string }[]>(
          `/boards/${board}/members?fields=id,fullName,username`,
        ),
        get<Card[]>(
          `/boards/${board}/cards?filter=open&fields=id,idShort,name,desc,idList,idMembers,url,dateLastActivity,closed,labels`,
        ),
      ]);
      const listById = new Map((lists ?? []).map((l) => [l.id, l]));
      const memberName = new Map((members ?? []).map((m) => [m.id, m.fullName || m.username || '']));

      return (cards ?? []).map((card): TicketRecord => {
        const list = card.idList ? listById.get(card.idList) : undefined;
        const status = list?.name ?? '';
        const names = (card.idMembers ?? []).map((id) => memberName.get(id)).filter(Boolean);
        const url = str(card.url);
        return {
          remoteId: card.id,
          key: card.idShort ? `#${card.idShort}` : card.id.slice(-6),
          title: str(card.name) || 'Carte sans titre',
          status,
          statusCategory: card.closed || list?.closed ? 'done' : categoryFromName(status),
          type: (card.labels ?? [])
            .map((l) => str(l.name))
            .filter(Boolean)
            .join(', '),
          priority: '',
          assignee: names.length ? names.join(', ') : null,
          assignedToMe: !!credentials.accountId && (card.idMembers ?? []).includes(credentials.accountId),
          description: clip(str(card.desc)),
          // Seul un lien vers trello.com est gardé.
          url: /^https:\/\/trello\.com\//.test(url)
            ? url
            : `https://trello.com/c/${encodeURIComponent(card.id)}`,
          createdAt: createdFromId(card.id),
          updatedAt: isoDate(card.dateLastActivity),
        };
      });
    },
  };
};
