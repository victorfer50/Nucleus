import { create } from 'zustand';
import type { NewTicketSource, Ticket, TicketSource, TicketSync } from '../../../shared/types';
import { errorMessage } from '../lib/errors';
import { useToast } from './toast';

/** Une actualisation automatique à l'ouverture de l'onglet, au plus toutes les 5 minutes. */
export const AUTO_SYNC_AFTER_MS = 5 * 60_000;

interface ProjectTickets {
  sources: TicketSource[];
  tickets: Ticket[];
}

interface TicketsState {
  /** Copie locale par projet (chargée à l'ouverture de l'onglet « Tickets »). */
  byProject: Record<string, ProjectTickets>;
  /** Projets en cours d'actualisation. */
  syncing: Record<string, boolean>;
  load: (projectId: string) => Promise<void>;
  /** Actualise toutes les sources du projet ; `auto` : seulement si la dernière actualisation est ancienne. */
  sync: (projectId: string, auto?: boolean) => Promise<void>;
  /** Relie une source ; renvoie un message d'erreur, ou null. */
  link: (input: NewTicketSource) => Promise<string | null>;
  unlink: (projectId: string, sourceId: string) => Promise<void>;
}

const api = () => window.nucleus.tickets;

function isStale(sources: TicketSource[]): boolean {
  return sources.some(
    (s) => !s.lastSyncAt || Date.now() - new Date(s.lastSyncAt).getTime() > AUTO_SYNC_AFTER_MS,
  );
}

export const useTickets = create<TicketsState>()((set, get) => {
  const apply = (projectId: string, result: TicketSync) =>
    set((s) => ({ byProject: { ...s.byProject, [projectId]: result } }));

  return {
    byProject: {},
    syncing: {},

    load: async (projectId) => {
      try {
        const [sources, tickets] = await Promise.all([api().sources(projectId), api().list(projectId)]);
        apply(projectId, { sources, tickets });
      } catch (error) {
        useToast.getState().error(`Tickets illisibles : ${errorMessage(error)}`);
      }
    },

    sync: async (projectId, auto = false) => {
      const current = get().byProject[projectId];
      if (get().syncing[projectId]) return;
      if (auto && (!current || current.sources.length === 0 || !isStale(current.sources))) return;
      set((s) => ({ syncing: { ...s.syncing, [projectId]: true } }));
      try {
        apply(projectId, await api().sync(projectId));
      } catch (error) {
        if (!auto) useToast.getState().error(`Actualisation impossible : ${errorMessage(error)}`);
      } finally {
        set((s) => ({ syncing: { ...s.syncing, [projectId]: false } }));
      }
    },

    link: async (input) => {
      set((s) => ({ syncing: { ...s.syncing, [input.projectId]: true } }));
      try {
        apply(input.projectId, await api().link(input));
        return null;
      } catch (error) {
        return errorMessage(error);
      } finally {
        set((s) => ({ syncing: { ...s.syncing, [input.projectId]: false } }));
      }
    },

    unlink: async (projectId, sourceId) => {
      try {
        apply(projectId, await api().unlink(sourceId));
      } catch (error) {
        useToast.getState().error(errorMessage(error));
      }
    },
  };
});
