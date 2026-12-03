import { useEffect, useMemo } from 'react';
import type { ConversationScope } from '../../../../shared/types';
import { useConversations } from '../../stores/conversations';
import { useSpace } from '../../stores/space';
import { buildTree } from '../space/tree';

/**
 * Relie les conversations à l'espace :
 * - la portée des listes suit la sélection (projet, agent et ses sous-agents, ou tout) ;
 * - quand la structure change (projet archivé ou supprimé, agent supprimé), les listes sont rechargées
 *   et la conversation ouverte est fermée si son projet a quitté l'espace.
 */
export function useConversationSync(): void {
  const data = useSpace((s) => s.data);
  const selectedId = useSpace((s) => s.selectedId);

  const scope = useMemo<ConversationScope>(() => {
    const node = data ? buildTree(data).nodes.get(selectedId) : undefined;
    if (!node) return { kind: 'all' };
    return node.kind === 'project' ? { kind: 'project', id: node.id } : { kind: 'agent', id: node.id };
  }, [data, selectedId]);

  useEffect(() => {
    useConversations.getState().setScope(scope);
  }, [scope]);

  // Empreinte de la structure : les renommages n'en font pas partie.
  const structure = useMemo(
    () =>
      data
        ? [...data.projects.map((p) => `${p.id}:${p.status}`), ...data.agents.map((a) => a.id)].join('|')
        : '',
    [data],
  );

  useEffect(() => {
    if (!structure) return;
    const conversations = useConversations.getState();
    void conversations.refresh();

    const { open, current } = conversations;
    const space = useSpace.getState().data;
    if (!open || !space) return;
    const activeProject = (id: string | undefined) =>
      space.projects.some((p) => p.id === id && p.status === 'active');
    if (open.kind === 'draft') {
      const agentGone = open.agentId !== null && !space.agents.some((a) => a.id === open.agentId);
      if (!activeProject(open.projectId) || agentGone) conversations.close();
      return;
    }
    if (current && !activeProject(current.projectId)) {
      conversations.close();
      return;
    }
    // L'agent a pu être supprimé : on relit la conversation (nom conservé).
    if (current && current.agentId && !space.agents.some((a) => a.id === current.agentId)) {
      void conversations.openConversation(current.id, { keepPage: true });
    }
  }, [structure]);
}
