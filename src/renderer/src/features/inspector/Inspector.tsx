import { useConversations } from '../../stores/conversations';
import { useDialogs } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { swatch } from '../../lib/colors';
import { Button } from '../../ui/controls';
import { NucleusMark } from '../../ui/NucleusMark';
import { askRemoveProject } from '../dialogs/actions';
import { CORE_ID, buildTree, descendantsOf, type TreeIndex } from '../space/tree';
import { AgentInspector } from './AgentInspector';
import styles from './Inspector.module.css';
import { Actions, Row, Section, Stat, plural } from './parts';
import { ProjectInspector } from './ProjectInspector';

/** Panneau d'informations contextuel : vue d'ensemble, fiche projet ou fiche agent, modifiables. */
export function Inspector() {
  const data = useSpace((s) => s.data);
  const selectedId = useSpace((s) => s.selectedId);
  if (!data) return null;
  const tree = buildTree(data);
  const node = tree.nodes.get(selectedId);

  return (
    <div className={styles.inspector} data-testid="inspector">
      {/* La clé remet chaque fiche à zéro (onglet, saisies) quand la sélection change. */}
      {!node || selectedId === CORE_ID ? (
        <CoreView tree={tree} />
      ) : node.kind === 'project' ? (
        <ProjectInspector key={node.id} tree={tree} project={node.project} />
      ) : (
        <AgentInspector key={node.id} tree={tree} agent={node.agent} />
      )}
    </div>
  );
}

function CoreView({ tree }: { tree: TreeIndex }) {
  const data = useSpace((s) => s.data)!;
  const select = useSpace((s) => s.select);
  const restoreProject = useSpace((s) => s.restoreProject);
  const openDialog = useDialogs((s) => s.open);
  const theme = useTheme((s) => s.theme);
  const active = data.projects.filter((p) => p.status === 'active');
  const archived = data.projects.filter((p) => p.status === 'archived');
  const agentCount = data.agents.filter((a) => active.some((p) => p.id === a.projectId)).length;
  const conversations = useConversations((s) => (s.scope.kind === 'all' ? s.stats.active : 0));

  return (
    <>
      <header className={styles.head}>
        <NucleusMark size={54} />
        <div className={styles.headText}>
          <div className={styles.kicker}>Vue d’ensemble</div>
          <h2 className={styles.name}>Espace Nucléus</h2>
        </div>
      </header>
      <Section>
        <div className={styles.stats}>
          <Stat value={active.length} label={active.length > 1 ? 'projets' : 'projet'} />
          <Stat value={agentCount} label={agentCount > 1 ? 'agents' : 'agent'} />
          <Stat value={conversations} label={conversations > 1 ? 'conversations' : 'conversation'} />
        </div>
      </Section>
      <Section title="Projets actifs">
        {active.length === 0 && (
          <p className={styles.note}>
            Aucun projet pour l’instant. Créez-en un pour le voir apparaître en orbite.
          </p>
        )}
        {active.map((p) => (
          <Row
            key={p.id}
            dot={<span className={styles.solidDot} style={{ background: swatch(p.color, theme).fill }} />}
            title={p.name}
            meta={plural(descendantsOf(tree, p.id).length, 'agent', 'agents')}
            onClick={() => select(p.id)}
          />
        ))}
      </Section>
      {archived.length > 0 && (
        <Section title="Projets archivés">
          {archived.map((p) => (
            <div key={p.id} className={styles.archivedRow} data-testid="archived-project">
              <span className={styles.solidDot} style={{ background: swatch(p.color, theme).fill }} />
              <span className={styles.rowMain}>
                <span className={styles.rowTitle}>{p.name}</span>
                <span className={styles.rowMeta}>
                  {plural(descendantsOf(tree, p.id).length, 'agent', 'agents')}
                </span>
              </span>
              <Button onClick={() => void restoreProject(p.id)} aria-label={`Restaurer ${p.name}`}>
                Restaurer
              </Button>
              <Button
                variant="quietDanger"
                icon="trash"
                onClick={() => void askRemoveProject(p.id, p.name)}
                aria-label={`Supprimer ${p.name}`}
                title="Supprimer définitivement"
              />
            </div>
          ))}
          <p className={styles.note}>
            Un projet archivé quitte l’espace ; ses agents et ses conversations sont conservés.
          </p>
        </Section>
      )}
      <Actions>
        <Button variant="primary" icon="plus" onClick={() => openDialog({ kind: 'project' })}>
          Nouveau projet
        </Button>
      </Actions>
    </>
  );
}
