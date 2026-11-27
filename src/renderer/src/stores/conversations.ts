import { create } from 'zustand';
import type {
  AiEvent,
  Conversation,
  ConversationScope,
  ConversationSearchResult,
  ConversationStats,
  Message,
} from '../../../shared/types';
import { errorMessage } from '../lib/errors';
import { useToast } from './toast';

/** Nombre de conversations récentes affichées avant « Afficher toutes ». */
export const RECENT_COUNT = 5;
const PAGE_SIZE = 100;

export type OpenTarget =
  | { kind: 'conversation'; id: string }
  /** Nouvelle conversation : elle n'existe en base qu'à l'envoi du premier message. */
  | { kind: 'draft'; projectId: string; agentId: string | null };

interface ConversationsState {
  scope: ConversationScope;
  view: 'active' | 'archived';
  query: string;
  showAll: boolean;
  pinned: Conversation[];
  /** Hors épinglées (vue active) ou toutes (vue archivée), de la plus récente à la plus ancienne. */
  recent: Conversation[];
  recentTotal: number;
  nextCursor: string | null;
  results: ConversationSearchResult | null;
  stats: ConversationStats;
  loading: boolean;

  /** Conversation affichée au centre (décision D6). */
  open: OpenTarget | null;
  current: Conversation | null;
  messages: Message[];
  olderCursor: string | null;
  sending: boolean;
  /** Texte et raisonnement reçus en continu, par message en cours de rédaction. */
  streams: Record<string, { text: string; reasoning: string }>;
  /** Réponse en cours, par conversation (identifiant du message). */
  generating: Record<string, string>;
  /** Impossible de lancer la réponse (pas de clé, agent en pause…) : affiché dans la conversation ouverte. */
  replyError: string | null;

  setScope: (scope: ConversationScope) => void;
  setView: (view: 'active' | 'archived') => void;
  setQuery: (query: string) => void;
  setShowAll: (showAll: boolean) => void;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;

  openConversation: (id: string) => Promise<void>;
  openDraft: (projectId: string, agentId: string | null) => void;
  close: () => void;
  loadOlder: () => Promise<void>;
  send: (text: string) => Promise<boolean>;
  /** Demande la réponse de l'agent au dernier message de la conversation. */
  reply: (conversationId: string) => Promise<void>;
  stop: (conversationId: string) => Promise<void>;
  handleEvent: (event: AiEvent) => void;

  rename: (id: string, title: string) => Promise<void>;
  setPinned: (id: string, pinned: boolean) => Promise<void>;
  setArchived: (id: string, archived: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const api = () => window.nucleus;
const toast = () => useToast.getState();
const sameScope = (a: ConversationScope, b: ConversationScope) =>
  a.kind === b.kind && (a.kind === 'all' || a.id === (b as { id: string }).id);

let request = 0;
let searchTimer: number | undefined;

export const useConversations = create<ConversationsState>()((set, get) => {
  async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch (e) {
      toast().error(errorMessage(e));
      return null;
    }
  }

  /** Met à jour une conversation partout où elle apparaît. */
  function patch(conversation: Conversation): void {
    const replace = (list: Conversation[]) => list.map((c) => (c.id === conversation.id ? conversation : c));
    set((s) => ({
      pinned: replace(s.pinned),
      recent: replace(s.recent),
      current: s.current?.id === conversation.id ? conversation : s.current,
      results: s.results && {
        ...s.results,
        hits: s.results.hits.map((h) => (h.conversation.id === conversation.id ? { ...h, conversation } : h)),
      },
    }));
  }

  return {
    scope: { kind: 'all' },
    view: 'active',
    query: '',
    showAll: false,
    pinned: [],
    recent: [],
    recentTotal: 0,
    nextCursor: null,
    results: null,
    stats: { active: 0, archived: 0 },
    loading: false,

    open: null,
    current: null,
    messages: [],
    olderCursor: null,
    sending: false,
    streams: {},
    generating: {},
    replyError: null,

    setScope: (scope) => {
      if (sameScope(scope, get().scope)) return;
      set({ scope, showAll: false });
      void get().refresh();
    },

    setView: (view) => {
      set({ view, showAll: false });
      void get().refresh();
    },

    setQuery: (query) => {
      set({ query });
      // Recherche lancée après une courte pause dans la frappe.
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => void get().refresh(), query.trim() ? 180 : 0);
    },

    setShowAll: (showAll) => {
      set({ showAll });
      void get().refresh();
    },

    refresh: async () => {
      const { scope, view, query, showAll } = get();
      const id = ++request;
      set({ loading: true });
      try {
        if (query.trim()) {
          const [results, stats] = await Promise.all([
            api().conversations.search(query.trim(), scope, view),
            api().conversations.stats(scope),
          ]);
          if (id === request) set({ results, stats, loading: false });
          return;
        }
        const active = view === 'active';
        const [pinned, page, stats] = await Promise.all([
          active
            ? api().conversations.list({ scope, status: 'active', pinned: true, limit: 500 })
            : Promise.resolve(null),
          api().conversations.list({
            scope,
            status: view,
            pinned: active ? false : undefined,
            limit: showAll ? PAGE_SIZE : RECENT_COUNT,
          }),
          api().conversations.stats(scope),
        ]);
        if (id !== request) return;
        set({
          results: null,
          pinned: pinned?.items ?? [],
          recent: page.items,
          recentTotal: page.total,
          nextCursor: showAll ? page.nextCursor : null,
          stats,
          loading: false,
        });
      } catch (e) {
        if (id === request) set({ loading: false });
        toast().error(errorMessage(e));
      }
    },

    loadMore: async () => {
      const { scope, view, nextCursor, showAll, query } = get();
      if (!nextCursor || !showAll || query.trim()) return;
      const id = request;
      const page = await attempt(() =>
        api().conversations.list({
          scope,
          status: view,
          pinned: view === 'active' ? false : undefined,
          cursor: nextCursor,
          limit: PAGE_SIZE,
        }),
      );
      // Ignorée si la liste a été rechargée entre-temps.
      if (!page || id !== request || get().nextCursor !== nextCursor) return;
      set((s) => ({
        recent: [...s.recent, ...page.items],
        nextCursor: page.nextCursor,
        recentTotal: page.total,
      }));
    },

    openConversation: async (id) => {
      set({
        open: { kind: 'conversation', id },
        current: null,
        messages: [],
        olderCursor: null,
        replyError: null,
      });
      const loaded = await attempt(() =>
        Promise.all([api().conversations.get(id), api().messages.list(id, null)]),
      );
      if (!loaded) {
        set({ open: null });
        return;
      }
      const [conversation, page] = loaded;
      const open = get().open;
      if (open?.kind !== 'conversation' || open.id !== id) return;
      set({ current: conversation, messages: page.items, olderCursor: page.olderCursor });
    },

    openDraft: (projectId, agentId) =>
      set({
        open: { kind: 'draft', projectId, agentId },
        current: null,
        messages: [],
        olderCursor: null,
        replyError: null,
      }),

    close: () => set({ open: null, current: null, messages: [], olderCursor: null, replyError: null }),

    loadOlder: async () => {
      const { current, olderCursor } = get();
      if (!current || !olderCursor) return;
      const page = await attempt(() => api().messages.list(current.id, olderCursor));
      if (!page || get().current?.id !== current.id) return;
      set((s) => ({ messages: [...page.items, ...s.messages], olderCursor: page.olderCursor }));
    },

    send: async (text) => {
      const { open, current, sending } = get();
      if (!open || sending || !text.trim()) return false;
      set({ sending: true });
      try {
        if (open.kind === 'draft') {
          const conversation = await api().conversations.create({
            projectId: open.projectId,
            agentId: open.agentId,
            text,
          });
          const page = await api().messages.list(conversation.id, null);
          set({
            open: { kind: 'conversation', id: conversation.id },
            current: conversation,
            messages: page.items,
            olderCursor: page.olderCursor,
          });
          void get().reply(conversation.id);
        } else if (current) {
          const message = await api().messages.send(current.id, text);
          const conversation = await api().conversations.get(current.id);
          set((s) => ({ messages: [...s.messages, message] }));
          patch(conversation);
          void get().reply(current.id);
        }
        void get().refresh();
        return true;
      } catch (e) {
        toast().error(errorMessage(e));
        return false;
      } finally {
        set({ sending: false });
      }
    },

    reply: async (conversationId) => {
      set({ replyError: null });
      try {
        const pending = await api().ai.reply(conversationId);
        set((s) => {
          if (s.current?.id !== conversationId) {
            return {
              generating: { ...s.generating, [conversationId]: pending.id },
              streams: { ...s.streams, [pending.id]: s.streams[pending.id] ?? { text: '', reasoning: '' } },
            };
          }
          // Comme en base : les réponses vides en échec à la fin de la conversation sont retirées avant la nouvelle.
          const messages = s.messages.filter((m) => m.id !== pending.id);
          while (messages.length) {
            const last = messages[messages.length - 1]!;
            if (last.role !== 'assistant' || last.status !== 'error' || last.content.trim()) break;
            messages.pop();
          }
          return {
            generating: { ...s.generating, [conversationId]: pending.id },
            // Les morceaux déjà arrivés (événements plus rapides que la réponse IPC) sont conservés.
            streams: { ...s.streams, [pending.id]: s.streams[pending.id] ?? { text: '', reasoning: '' } },
            messages: [...messages, pending],
          };
        });
      } catch (e) {
        if (get().current?.id === conversationId) set({ replyError: errorMessage(e) });
        else toast().error(errorMessage(e));
      }
    },

    stop: async (conversationId) => {
      await attempt(() => api().ai.cancel(conversationId));
    },

    handleEvent: (event) => {
      if (event.type !== 'done') {
        set((s) => {
          const previous = s.streams[event.messageId] ?? { text: '', reasoning: '' };
          const next =
            event.type === 'text'
              ? { ...previous, text: previous.text + event.delta }
              : { ...previous, reasoning: previous.reasoning + event.delta };
          return { streams: { ...s.streams, [event.messageId]: next } };
        });
        return;
      }
      const { message, conversationId } = event;
      set((s) => {
        const streams = { ...s.streams };
        delete streams[message.id];
        const generating = { ...s.generating };
        if (generating[conversationId] === message.id) delete generating[conversationId];
        const open = s.current?.id === conversationId;
        const known = s.messages.some((m) => m.id === message.id);
        return {
          streams,
          generating,
          messages: !open
            ? s.messages
            : known
              ? s.messages.map((m) => (m.id === message.id ? message : m))
              : [...s.messages, message],
        };
      });
      void get().refresh();
    },

    rename: async (id, title) => {
      const conversation = await attempt(() => api().conversations.rename(id, title));
      if (conversation) patch(conversation);
    },

    setPinned: async (id, pinned) => {
      const conversation = await attempt(() => api().conversations.setPinned(id, pinned));
      if (!conversation) return;
      patch(conversation);
      await get().refresh();
    },

    setArchived: async (id, archived) => {
      const conversation = await attempt(() => api().conversations.setArchived(id, archived));
      if (!conversation) return;
      patch(conversation);
      await get().refresh();
      toast().show(archived ? 'Conversation archivée' : 'Conversation désarchivée', {
        label: 'Annuler',
        run: () => void get().setArchived(id, !archived),
      });
    },

    remove: async (id) => {
      const removed = await attempt(() => api().conversations.remove(id));
      if (!removed) return;
      if (get().current?.id === id) get().close();
      await get().refresh();
      toast().show('Conversation supprimée');
    },
  };
});
