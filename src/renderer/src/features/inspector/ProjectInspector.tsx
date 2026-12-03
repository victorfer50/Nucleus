import { useState, type CSSProperties } from 'react';
import { LIMITS } from '../../../../shared/catalog';
import type { Project } from '../../../../shared/types';
import { swatch } from '../../lib/colors';
import { useConversations } from '../../stores/conversations';
import { useDialogs } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { AutoField, Button, Field, IconPicker, Swatches, Tabs } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { askRemoveProject } from '../dialogs/actions';
import { childrenOf, descendantsOf, type TreeIndex } from '../space/tree';
import { TicketsTab } from '../tickets/TicketsTab';
import styles from './Inspector.module.css';
import { ProjectFolder } from './ProjectFolder';
import { Actions, AgentAdds, AgentRow, Section, dateFormat, plural, requiredName } from './parts';

type Tab = 'project' | 'tickets';
const TABS: { value: Tab; label: string }[] = [
  { value: 'project', label: 'Projet' },
  { value: 'tickets', label: 'Tickets' },
];

export function ProjectInspector({ tree, project }: { tree: TreeIndex; project: Project }) {
  const [tab, setTab] = useState<Tab>('project');
  const theme = useTheme((s) => s.theme);
  const colors = swatch(project.color, theme);
  const total = descendantsOf(tree, project.id).length;

  return (
    <>
      <header className={styles.head}>
        <span
          className={`${styles.disc} ${styles.solid}`}
          style={{ '--c': colors.fill, '--on': colors.on } as CSSProperties}
        >
          <Icon name={project.icon} size={24} strokeWidth={2} />
        </span>
        <div className={styles.headText}>
          <div className={styles.kicker}>Projet</div>
          <h2 className={styles.name}>{project.name}</h2>
          <div className={styles.path}>{plural(total, 'agent', 'agents')} au total</div>
        </div>
      </header>

      <Tabs label="Fiche du projet" tabs={TABS} value={tab} onChange={setTab} color={colors.ink} />
      {tab === 'tickets' ? (
        <TicketsTab tree={tree} project={project} />
      ) : (
        <ProjectTab tree={tree} project={project} />
      )}
    </>
  );
}

function ProjectTab({ tree, project }: { tree: TreeIndex; project: Project }) {
  const select = useSpace((s) => s.select);
  const updateProject = useSpace((s) => s.updateProject);
  const archiveProject = useSpace((s) => s.archiveProject);
  const openDialog = useDialogs((s) => s.open);
  const openDraft = useConversations((s) => s.openDraft);
  // Statistiques de la portée courante : celle du projet sélectionné.
  const conversations = useConversations((s) =>
    s.scope.kind === 'project' && s.scope.id === project.id ? s.stats.active : null,
  );
  const agents = childrenOf(tree, project.id);
  const addAgent = () => openDialog({ kind: 'agent', projectId: project.id, parentId: null });
  const designAgents = () => openDialog({ kind: 'agent-design', projectId: project.id, parentId: null });

  return (
    <>
      <Section flush>
        <AutoField
          id="project-name"
          label="Nom"
          value={project.name}
          maxLength={LIMITS.name}
          validate={requiredName}
          onSave={(name) => void updateProject(project.id, { name: name.trim() })}
        />
        <AutoField
          id="project-description"
          label="Description"
          value={project.description}
          maxLength={LIMITS.description}
          multiline
          onSave={(description) => void updateProject(project.id, { description: description.trim() })}
        />
      </Section>

      <Section title="Apparence">
        <Field label="Couleur">
          <Swatches value={project.color} onChange={(color) => void updateProject(project.id, { color })} />
        </Field>
        <Field label="Icône">
          <IconPicker value={project.icon} onChange={(icon) => void updateProject(project.id, { icon })} />
        </Field>
      </Section>

      <Section
        title="Agents"
        action={
          <AgentAdds
            aiLabel="Créer des agents avec l’IA"
            addLabel="Ajouter un agent"
            onAi={designAgents}
            onAdd={addAgent}
          />
        }
      >
        {agents.length === 0 && (
          <p className={styles.note}>
            Aucun agent pour l’instant. Ajoutez-en un pour faire apparaître une branche.
          </p>
        )}
        {agents.map((id) => (
          <AgentRow key={id} tree={tree} id={id} onClick={() => select(id, { toggle: false })} />
        ))}
      </Section>

      <ProjectFolder project={project} />

      <Section>
        <dl className={styles.facts}>
          <dt>Créé le</dt>
          <dd>{dateFormat.format(new Date(project.createdAt))}</dd>
          <dt>Conversations</dt>
          <dd>{conversations ?? '…'}</dd>
          <dt>Statut</dt>
          <dd>Actif</dd>
        </dl>
      </Section>

      <Actions>
        <Button variant="primary" icon="chat" onClick={() => openDraft(project.id, null)}>
          Conversation
        </Button>
        <Button onClick={() => void archiveProject(project.id)}>Archiver</Button>
        <Button variant="quietDanger" onClick={() => void askRemoveProject(project)}>
          Supprimer…
        </Button>
      </Actions>
    </>
  );
}
