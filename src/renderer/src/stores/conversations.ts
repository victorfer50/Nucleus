import { create } from 'zustand';
import type {
  AiEvent,
  Conversation,
  ConversationScope,
  ConversationSearchResult,
  ConversationStats,
  ConversationTicket,
  Folder,
  Message,
  ReplyStart,
  SidebarSettings,
} from '../../../shared/types';
import { DEFAULT_SETTINGS } from '../../../shared/types';
import { errorMessage } from '../lib/errors';
import { useDialogs } from './dialogs';
import { usePage } from './page';
import { useSettings } from './settings';
import { useToast } from './toast';

/** Nombre de conversations récentes affichées avant « Afficher toutes ». */
export const RECENT_COUNT = 5;
const PAGE_SIZE = 100;

export type OpenTarget =
  | { kind: 'conversation'; id: string }
  /**
   * Nouvelle conversation : elle n'existe en base qu'à l'envoi du premier message.
   * `text` pré-remplit la saisie (jamais envoyée d'office) ; `ticket` : ticket dont on veut discuter.
   */
  | {
      kind: 'draft';
      projectId: string;
      agentId: string | null;
      text?: string;
      ticket?: ConversationTicket;
    };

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
  /** Dossiers de tous les projets, par ordre alphabétique (le panneau ne montre que ceux de la portée). */
  folders: Folder[];
  /** Conversations rangées dans un dossier, dans la portée choisie (vue active). */
  filed: Conversation[];
  /** Volets « Épinglées » et « Récentes » repliés. */
  sidebar: SidebarSettings;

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

  /**
   * Ouvre une conversation ; la page Réglages ou Consommation se ferme pour la montrer, sauf avec `keepPage`
   * (ouverture au démarrage, relecture après un changement de structure).
   */
  openConversation: (id: string, options?: { keepPage?: boolean }) => Promise<void>;
  /** Recharge la conversation ouverte (titre changé hors de l'interface…). */
  reloadCurrent: () => Promise<void>;
  openDraft: (
    projectId: string,
    agentId: string | null,
    seed?: { text: string; ticket: ConversationTicket },
  ) => void;
  close: () => void;
  loadOlder: () => Promise<void>;
  send: (text: string) => Promise<boolean>;
  /** Demande la réponse de l'agent au dernier message de la conversation (ou réessaie une réponse en échec). */
  reply: (conversationId: string) => Promise<void>;
  /** Recommence une réponse : nouvelle version, l'ancienne reste consultable. */
  regenerate: (messageId: string) => Promise<void>;
  /** Modifie un message (nouvelle version) et relance la réponse ; renvoie un message d'erreur, ou null. */
  edit: (messageId: string, text: string) => Promise<string | null>;
  /** Affiche la version précédente (-1) ou suivante (+1) d'un message. */
  showVersion: (messageId: string, offset: -1 | 1) => Promise<void>;
  stop: (conversationId: string) => Promise<void>;
  handleEvent: (event: AiEvent) => void;

  rename: (id: string, title: string) => Promise<void>;
  toggleSection: (section: 'pinned' | 'recent') => void;
  /** Crée un dossier dans un projet ; un sous-dossier prend le projet de son parent. */
  createFolder: (name: string, parentId: string | null, projectId: string | null) => Promise<Folder | null>;
  renameFolder: (id: string, name: string) => Promise<void>;
  /** Range un dossier dans un autre (null : à la racine). */
  moveFolder: (id: string, parentId: string | null) => Promise<void>;
  toggleFolder: (id: string) => Promise<void>;
  removeFolder: (id: string) => Promise<void>;
  /** Range une conversation dans un dossier (null : la sort de son dossier), avec « Annuler ». */
  moveConversation: (id: string, folderId: string | null) => Promise<void>;
  setPinned: (id: string, pinned: boolean) => Promise<void>;
  setArchived: (id: string, archived: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const api = () => window.nucleus;
const toast = () => useToast.getState();
const sameScope = (a: ConversationScope, b: ConversationScope) =>
  a.kind === b.kind && (a.kind === 'all' || a.id === (b as { id: string }).id);

let request = 0;
let sidebarLoaded = false;
/** Archivages déjà confirmés dans la fenêtre de dialogue. */
const confirmedArchive = new Set<string>();
let searchTimer: number | undefined;
/** Réponses déjà terminées (fin reçue avant le retour de la demande de lancement, en théorie). */
const finished = new Map<string, Message>();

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

  /** Réponse lancée : le fil renvoyé par le processus principal remplace celui affiché. */
  function applyStart(conversationId: string, { reply, thread }: ReplyStart): void {
    set((s) => {
      const done = finished.get(reply.id);
      const generating = done ? s.generating : { ...s.generating, [conversationId]: reply.id };
      // Les morceaux déjà arrivés (événements plus rapides que la réponse IPC) sont conservés.
      const streams = done
        ? s.streams
        : { ...s.streams, [reply.id]: s.streams[reply.id] ?? { text: '', reasoning: '' } };
      if (s.current?.id !== conversationId) return { generating, streams };
      return {
        generating,
        streams,
        messages: thread.items.map((m) => finished.get(m.id) ?? m),
        olderCursor: thread.olderCursor,
      };
    });
    finished.delete(reply.id);
  }

  /**
   * Lance une réponse. Une erreur s'affiche dans la conversation ouverte (ou en notification) ;
   * avec `show = false`, elle est seulement renvoyée (modification : affichée sous la zone de saisie).
   */
  async function launch(
    conversationId: string,
    run: () => Promise<ReplyStart>,
    show = true,
  ): Promise<string | null> {
    set({ replyError: null });
    try {
      applyStart(conversationId, await run());
      return null;
    } catch (e) {
      const message = errorMessage(e);
      if (!show) return message;
      if (get().current?.id === conversationId) set({ replyError: message });
      else toast().error(message);
      return message;
    }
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
    folders: [],
    filed: [],
    sidebar: DEFAULT_SETTINGS.sidebar,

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
      if (!sidebarLoaded) {
        sidebarLoaded = true;
        void api()
          .settings.get('sidebar')
          .then((sidebar) => set({ sidebar }))
          .catch(() => undefined);
      }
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
        const [pinned, page, stats, folders, filed] = await Promise.all([
          active
            ? api().conversations.list({ scope, status: 'active', pinned: true, limit: 500 })
            : Promise.resolve(null),
          api().conversations.list({
            scope,
            status: view,
            pinned: active ? false : undefined,
            filed: active ? false : undefined,
            limit: showAll ? PAGE_SIZE : useSettings.getState().conversations.recentCount,
          }),
          api().conversations.stats(scope),
          active ? api().folders.list() : Promise.resolve(get().folders),
          active
            ? api().conversations.list({ scope, status: 'active', filed: true, limit: 1000 })
            : Promise.resolve(null),
        ]);
        if (id !== request) return;
        set({
          results: null,
          folders,
          filed: filed?.items ?? [],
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
          filed: view === 'active' ? false : undefined,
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

    openConversation: async (id, options) => {
      if (!options?.keepPage) usePage.getState().closePages();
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
      // Retenue pour Réglages › Général › « Dernière conversation » à l'ouverture.
      void api()
        .settings.set('session', { lastConversationId: id })
        .catch(() => undefined);
    },

    reloadCurrent: async () => {
      const current = get().current;
      if (!current) return;
      const conversation = await api()
        .conversations.get(current.id)
        .catch(() => null);
      if (conversation && get().current?.id === conversation.id) patch(conversation);
    },

    openDraft: (projectId, agentId, seed) => {
      // Le brouillon s'affiche au centre : la page ouverte (Réglages, Consommation) se ferme.
      usePage.getState().closePages();
      set({
        open: {
          kind: 'draft',
          projectId,
          agentId,
          ...(seed ? { text: seed.text, ticket: seed.ticket } : {}),
        },
        current: null,
        messages: [],
        olderCursor: null,
        replyError: null,
      });
    },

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
            ...(open.ticket ? { ticket: open.ticket } : {}),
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
      await launch(conversationId, () => api().ai.reply(conversationId));
    },

    regenerate: async (messageId) => {
      const conversationId = get().current?.id;
      if (conversationId) await launch(conversationId, () => api().ai.regenerate(messageId));
    },

    edit: async (messageId, text) => {
      const conversationId = get().current?.id;
      if (!conversationId) return null;
      const error = await launch(conversationId, () => api().ai.edit(messageId, text), false);
      if (!error) void get().refresh();
      return error;
    },

    showVersion: async (messageId, offset) => {
      const conversationId = get().current?.id;
      const page = await attempt(() => api().messages.showVersion(messageId, offset));
      if (!page || get().current?.id !== conversationId) return;
      set({ messages: page.items, olderCursor: page.olderCursor });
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
      if (get().generating[conversationId] !== message.id) {
        finished.set(message.id, message);
        // Garde-fou : seules les dernières sont utiles.
        if (finished.size > 20) finished.delete(finished.keys().next().value!);
      }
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

    toggleSection: (section) => {
      const key = section === 'pinned' ? 'pinnedCollapsed' : 'recentCollapsed';
      const sidebar = { ...get().sidebar, [key]: !get().sidebar[key] };
      set({ sidebar });
      void api()
        .settings.set('sidebar', sidebar)
        .catch(() => undefined);
    },

    createFolder: async (name, parentId, projectId) => {
      const folder = await attempt(() => api().folders.create(name, parentId, projectId));
      if (!folder) return null;
      // Le dossier parent s'ouvre pour montrer le nouveau sous-dossier.
      if (parentId && get().folders.find((f) => f.id === parentId)?.collapsed) {
        await attempt(() => api().folders.setCollapsed(parentId, false));
      }
      await get().refresh();
      return folder;
    },

    renameFolder: async (id, name) => {
      if (await attempt(() => api().folders.rename(id, name))) await get().refresh();
    },

    moveFolder: async (id, parentId) => {
      if (await attempt(() => api().folders.move(id, parentId))) await get().refresh();
    },

    toggleFolder: async (id) => {
      const folder = get().folders.find((f) => f.id === id);
      if (!folder) return;
      const collapsed = !folder.collapsed;
      set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, collapsed } : f)) }));
      await attempt(() => api().folders.setCollapsed(id, collapsed));
    },

    removeFolder: async (id) => {
      const removed = await attempt(() => api().folders.remove(id));
      if (!removed) return;
      await get().refresh();
      toast().show('Dossier supprimé');
    },

    moveConversation: async (id, folderId) => {
      const before = [...get().filed, ...get().recent, ...get().pinned].find((c) => c.id === id);
      const previous = before?.folderId ?? null;
      if (previous === folderId) return;
      const moved = await attempt(() => api().conversations.setFolder(id, folderId));
      if (!moved) return;
      patch(moved);
      await get().refresh();
      const name = folderId ? get().folders.find((f) => f.id === folderId)?.name : null;
      toast().show(name ? `Rangée dans « ${name} »` : 'Retirée du dossier', {
        label: 'Annuler',
        run: () => void get().moveConversation(id, previous),
      });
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
      // Réglages › Général : confirmation demandée avant d'archiver.
      if (archived && useSettings.getState().general.confirmArchive && !confirmedArchive.delete(id)) {
        const title =
          [...get().pinned, ...get().recent, ...get().filed].find((c) => c.id === id)?.title ??
          get().current?.title;
        useDialogs.getState().open({
          kind: 'confirm',
          title: 'Archiver la conversation ?',
          body: `« ${title ?? 'Cette conversation'} » quittera la liste ; vous la retrouverez dans « Conversations archivées ».`,
          confirmLabel: 'Archiver',
          onConfirm: () => {
            confirmedArchive.add(id);
            return get().setArchived(id, true);
          },
        });
        return;
      }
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
