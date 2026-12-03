// Demandes de confirmation avant les suppressions (décision D5).
import type { Project } from '../../../../shared/types';
import { errorMessage } from '../../lib/errors';
import { useDialogs } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useToast } from '../../stores/toast';

const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export async function askRemoveProject({
  id,
  name,
  folderPath,
}: Pick<Project, 'id' | 'name' | 'folderPath'>): Promise<void> {
  try {
    const impact = await window.nucleus.projects.removalImpact(id);
    const parts = [
      `« ${name} »`,
      ...(impact.agents ? [`ses ${count(impact.agents, 'agent', 'agents')}`] : []),
      ...(impact.conversations
        ? [`ses ${count(impact.conversations, 'conversation', 'conversations')}`]
        : []),
    ];
    const subject = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} et ${parts.at(-1)}` : parts[0];
    useDialogs.getState().open({
      kind: 'confirm',
      title: 'Supprimer le projet ?',
      body:
        `${subject} ${parts.length > 1 ? 'seront supprimés' : 'sera supprimé'} définitivement. ` +
        'Une copie de la base est enregistrée juste avant. Pour tout conserver, préférez l’archivage.' +
        (folderPath ? ` Son dossier reste sur le disque, intact : ${folderPath}` : ''),
      confirmLabel: 'Supprimer le projet',
      onConfirm: () => useSpace.getState().removeProject(id),
    });
  } catch (e) {
    useToast.getState().error(errorMessage(e));
  }
}

export async function askRemoveAgent(id: string, name: string): Promise<void> {
  try {
    const impact = await window.nucleus.agents.removalImpact(id);
    const sub = impact.agents - 1;
    useDialogs.getState().open({
      kind: 'confirm',
      title: sub ? 'Supprimer cette branche ?' : 'Supprimer l’agent ?',
      body:
        (sub
          ? `« ${name} » et ses ${count(sub, 'sous-agent', 'sous-agents')} seront supprimés.`
          : `« ${name} » sera supprimé.`) +
        (impact.conversations
          ? impact.conversations > 1
            ? ` Ses ${impact.conversations} conversations seront conservées et rattachées au projet.`
            : ' Sa conversation sera conservée et rattachée au projet.'
          : ''),
      confirmLabel: 'Supprimer',
      onConfirm: () => useSpace.getState().removeAgent(id),
    });
  } catch (e) {
    useToast.getState().error(errorMessage(e));
  }
}
