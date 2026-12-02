import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { foldText } from '../../../../shared/text';
import type {
  Project,
  RemoteProject,
  Ticket,
  TicketDetail,
  TicketSource,
  TicketStatusCategory,
} from '../../../../shared/types';
import { errorMessage } from '../../lib/errors';
import { useConversations } from '../../stores/conversations';
import { useDialogs } from '../../stores/dialogs';
import { useIntegrations } from '../../stores/integrations';
import { usePage } from '../../stores/page';
import { useTickets } from '../../stores/tickets';
import { useToast } from '../../stores/toast';
import { Button, Field, Segmented, controlStyles } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { ServiceMark } from '../integrations/ServiceMark';
import { CATEGORY_LABELS, SERVICES } from '../integrations/services';
import { Section } from '../inspector/parts';
import { ancestorsOf, descendantsOf, nameOf, type TreeIndex } from '../space/tree';
import { ticketPrompt, ticketSnapshot } from './prompt';
import styles from './Tickets.module.css';

type Filter = 'all' | 'mine' | 'open';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Tous' },
  { value: 'mine', label: 'À moi' },
  { value: 'open', label: 'Ouverts' },
];
const ANY_STATUS = '';

const CATEGORY_ICONS: Record<TicketStatusCategory, IconName> = {
  todo: 'circle',
  in_progress: 'clock',
  done: 'check',
};

const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

/** « à l'instant », « il y a 12 min », « à 14:05 », « le 3 déc. 2026 ». */
export function syncedLabel(iso: string | null, now = Date.now()): string {
  if (!iso) return 'jamais actualisée';
  const at = new Date(iso);
  const minutes = Math.floor((now - at.getTime()) / 60_000);
  if (minutes < 1) return 'actualisée à l’instant';
  if (minutes < 60) return `actualisée il y a ${minutes} min`;
  if (new Date(now).toDateString() === at.toDateString()) return `actualisée à ${time.format(at)}`;
  return `actualisée le ${date.format(at)}`;
}

/** Onglet « Tickets » de la fiche projet : sources reliées, liste filtrable, fiche et « Discuter de ce ticket ». */
export function TicketsTab({ tree, project }: { tree: TreeIndex; project: Project }) {
  const data = useTickets((s) => s.byProject[project.id]);
  const syncing = useTickets((s) => !!s.syncing[project.id]);
  const { load, sync } = useTickets.getState();
  const [openId, setOpenId] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);

  useEffect(() => {
    // Copie locale tout de suite, puis actualisation si elle date de plus de 5 minutes.
    void load(project.id).then(() => sync(project.id, true));
  }, [project.id, load, sync]);

  if (!data) return <p className={styles.loading}>Chargement des tickets…</p>;

  if (openId) {
    return <TicketView tree={tree} project={project} ticketId={openId} onBack={() => setOpenId(null)} />;
  }

  return (
    <>
      <Sources
        project={project}
        sources={data.sources}
        syncing={syncing}
        linking={linking}
        onLink={() => setLinking(true)}
        onCloseLink={() => setLinking(false)}
      />
      {data.sources.length > 0 && (
        <TicketList
          tickets={data.tickets}
          sources={data.sources}
          syncing={syncing}
          onOpen={setOpenId}
          projectId={project.id}
        />
      )}
    </>
  );
}

function Sources({
  project,
  sources,
  syncing,
  linking,
  onLink,
  onCloseLink,
}: {
  project: Project;
  sources: TicketSource[];
  syncing: boolean;
  linking: boolean;
  onLink: () => void;
  onCloseLink: () => void;
}) {
  const openDialog = useDialogs((s) => s.open);
  const unlink = useTickets((s) => s.unlink);

  const askUnlink = (source: TicketSource) =>
    openDialog({
      kind: 'confirm',
      title: 'Retirer cette source ?',
      body:
        `« ${source.remoteName} » (${source.integrationName}) ne sera plus relié au projet ${project.name}, ` +
        'et ses tickets copiés seront retirés. Rien n’est modifié chez le service ; les conversations déjà créées ' +
        'sont conservées.',
      confirmLabel: 'Retirer la source',
      onConfirm: () => unlink(project.id, source.id),
    });

  return (
    <Section flush title="Sources">
      {sources.length === 0 && !linking && (
        <p className={styles.note}>
          Reliez un projet Jira ou Azure DevOps, un tableau Trello ou un projet Gemini pour retrouver ses
          tickets ici et en discuter avec vos agents.
        </p>
      )}
      {sources.map((source) => (
        <div key={source.id} className={styles.source} data-testid="ticket-source">
          <ServiceMark kind={source.integrationKind} size={28} />
          <div className={styles.sourceMain}>
            <b>{source.remoteKey ? `${source.remoteName} (${source.remoteKey})` : source.remoteName}</b>
            <span>
              {source.integrationName} · {source.ticketCount} ticket{source.ticketCount > 1 ? 's' : ''} ·{' '}
              {syncing ? 'actualisation…' : syncedLabel(source.lastSyncAt)}
            </span>
            {source.lastSyncError && (
              <span className={styles.sourceError} role="alert">
                <Icon name="alert" size={13} strokeWidth={2.2} />
                {source.lastSyncError}
              </span>
            )}
          </div>
          <button
            type="button"
            className={styles.iconButton}
            aria-label={`Retirer la source ${source.remoteName}`}
            title="Retirer la source"
            onClick={() => askUnlink(source)}
          >
            <Icon name="unlink" size={15} />
          </button>
        </div>
      ))}
      {linking ? (
        <LinkForm project={project} onClose={onCloseLink} />
      ) : (
        <div className={styles.inlineActions}>
          <Button icon="link" onClick={onLink}>
            Relier une source
          </Button>
        </div>
      )}
    </Section>
  );
}

function LinkForm({ project, onClose }: { project: Project; onClose: () => void }) {
  const integrations = useIntegrations((s) => s.items);
  const loadIntegrations = useIntegrations((s) => s.load);
  const link = useTickets((s) => s.link);
  const [integrationId, setIntegrationId] = useState('');
  // Projets distants de la connexion choisie (ou son erreur) ; une réponse d'une autre connexion est ignorée.
  const [loaded, setLoaded] = useState<{
    id: string;
    list: RemoteProject[] | null;
    error: string | null;
  } | null>(null);
  const [remoteId, setRemoteId] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!integrations) void loadIntegrations();
  }, [integrations, loadIntegrations]);

  // Une seule connexion : choisie d'office.
  const only = integrations?.length === 1 ? integrations[0]!.id : '';
  const chosenId = integrationId || only;
  const integration = integrations?.find((i) => i.id === chosenId);
  const service = integration ? SERVICES[integration.kind] : null;

  useEffect(() => {
    if (!chosenId) return;
    let alive = true;
    window.nucleus.integrations
      .remoteProjects(chosenId)
      .then((list) => alive && setLoaded({ id: chosenId, list, error: null }))
      .catch((e: unknown) => alive && setLoaded({ id: chosenId, list: null, error: errorMessage(e) }));
    return () => {
      alive = false;
    };
  }, [chosenId]);
  const current = loaded?.id === chosenId ? loaded : null;
  const remote = current?.list ?? null;
  const remoteError = current?.error ?? null;

  const visible = useMemo(() => {
    const needle = foldText(search.trim());
    return (remote ?? []).filter((p) => !needle || foldText(`${p.key} ${p.name}`).includes(needle));
  }, [remote, search]);
  const chosen = remote?.find((p) => p.id === remoteId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!integration || !chosen || busy) return;
    setBusy(true);
    setError(null);
    const message = await link({
      projectId: project.id,
      integrationId: integration.id,
      remoteId: chosen.id,
      remoteKey: chosen.key,
      remoteName: chosen.name,
      query: service?.query ? query : '',
    });
    setBusy(false);
    if (message) setError(message);
    else onClose();
  };

  if (integrations && integrations.length === 0) {
    return (
      <div className={styles.linkForm}>
        <p className={styles.note}>
          Aucune connexion pour l’instant. Connectez-vous d’abord à votre service de tickets dans les
          réglages.
        </p>
        <div className={styles.inlineActions}>
          <Button
            variant="primary"
            icon="settings"
            onClick={() => usePage.getState().openSettings('integrations')}
          >
            Réglages › Intégrations
          </Button>
          <Button onClick={onClose}>Annuler</Button>
        </div>
      </div>
    );
  }

  return (
    <form className={styles.linkForm} onSubmit={(e) => void submit(e)} aria-label="Relier une source">
      <Field label="Connexion" htmlFor="link-integration">
        <select
          id="link-integration"
          className={controlStyles.select}
          value={chosenId}
          onChange={(e) => {
            setIntegrationId(e.target.value);
            setRemoteId('');
            setSearch('');
          }}
        >
          {!chosenId && <option value="">Choisir…</option>}
          {integrations?.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
      </Field>

      {integration && service && (
        <Field label={service.remoteNoun === 'tableau' ? 'Tableau' : 'Projet'} htmlFor="link-remote">
          {remoteError ? (
            <span className={styles.formError} role="alert">
              {remoteError}
            </span>
          ) : !remote ? (
            <span className={styles.note}>Chargement des {service.remoteNoun}s…</span>
          ) : remote.length === 0 ? (
            <span className={styles.note}>Aucun {service.remoteNoun} visible avec ce compte.</span>
          ) : (
            <>
              {remote.length > 8 && (
                <input
                  className={controlStyles.input}
                  value={search}
                  placeholder={`Chercher un ${service.remoteNoun}…`}
                  aria-label={`Chercher un ${service.remoteNoun}`}
                  onChange={(e) => setSearch(e.target.value)}
                />
              )}
              <select
                id="link-remote"
                className={controlStyles.select}
                value={remoteId}
                onChange={(e) => setRemoteId(e.target.value)}
              >
                <option value="">Choisir…</option>
                {visible.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.key ? `${p.name} (${p.key})` : p.name}
                  </option>
                ))}
              </select>
            </>
          )}
        </Field>
      )}

      {service?.query && chosen && (
        <Field label={service.query.label} htmlFor="link-query">
          <input
            id="link-query"
            className={`${controlStyles.input} ${controlStyles.mono}`}
            value={query}
            maxLength={2000}
            placeholder={service.query.placeholder}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className={styles.hint}>{service.query.hint}</span>
        </Field>
      )}

      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
      <div className={styles.inlineActions}>
        <Button type="submit" variant="primary" icon="link" disabled={!chosen || busy}>
          {busy ? 'Liaison…' : 'Relier'}
        </Button>
        <Button onClick={onClose} disabled={busy}>
          Annuler
        </Button>
      </div>
    </form>
  );
}

function TicketList({
  projectId,
  tickets,
  sources,
  syncing,
  onOpen,
}: {
  projectId: string;
  tickets: Ticket[];
  sources: TicketSource[];
  syncing: boolean;
  onOpen: (id: string) => void;
}) {
  const sync = useTickets((s) => s.sync);
  const [filter, setFilter] = useState<Filter>('open');
  const [status, setStatus] = useState(ANY_STATUS);
  const [search, setSearch] = useState('');

  const statuses = useMemo(
    () => [...new Set(tickets.map((t) => t.status).filter(Boolean))].sort(),
    [tickets],
  );
  const shown = useMemo(() => {
    const needle = foldText(search.trim());
    return tickets.filter(
      (t) =>
        (filter !== 'mine' || t.assignedToMe) &&
        (filter !== 'open' || t.statusCategory !== 'done') &&
        (!status || t.status === status) &&
        (!needle || foldText(`${t.key} ${t.title}`).includes(needle)),
    );
  }, [tickets, filter, status, search]);
  const lastSync =
    sources
      .map((s) => s.lastSyncAt)
      .filter(Boolean)
      .sort()
      .at(0) ?? null;

  return (
    <Section
      title={`Tickets (${shown.length}${shown.length !== tickets.length ? ` sur ${tickets.length}` : ''})`}
    >
      <div className={styles.toolbar}>
        <div className={styles.searchRow}>
          <input
            className={controlStyles.input}
            type="search"
            value={search}
            placeholder="Chercher une clé ou un titre…"
            aria-label="Chercher un ticket"
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button
            icon="retry"
            onClick={() => void sync(projectId)}
            disabled={syncing}
            aria-label="Actualiser les tickets"
            title={syncing ? 'Actualisation…' : `Actualiser (${syncedLabel(lastSync)})`}
            className={syncing ? styles.spinning : undefined}
          />
        </div>
        <Segmented<Filter>
          label="Filtrer les tickets"
          options={FILTERS}
          value={filter}
          onChange={setFilter}
        />
        {statuses.length > 1 && (
          <select
            className={controlStyles.select}
            value={status}
            aria-label="Statut"
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value={ANY_STATUS}>Tous les statuts</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
      </div>

      {shown.length === 0 ? (
        <p className={styles.note}>
          {tickets.length === 0
            ? syncing
              ? 'Actualisation en cours…'
              : 'Aucun ticket dans les sources reliées.'
            : 'Aucun ticket ne correspond à ces filtres.'}
        </p>
      ) : (
        <ul className={styles.list} aria-label="Tickets" data-testid="ticket-list">
          {shown.map((t) => (
            <li key={t.id}>
              <button type="button" className={styles.ticket} onClick={() => onOpen(t.id)}>
                <span className={styles.ticketTop}>
                  <span className={styles.key}>{t.key}</span>
                  <StatusChip ticket={t} />
                </span>
                <span className={styles.ticketTitle}>{t.title}</span>
                <span className={styles.ticketMeta}>
                  {[t.type, t.assignedToMe ? 'à moi' : t.assignee].filter(Boolean).join(' · ') ||
                    'Non assigné'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function StatusChip({ ticket }: { ticket: Pick<Ticket, 'status' | 'statusCategory'> }) {
  return (
    <span
      className={styles.status}
      data-category={ticket.statusCategory}
      title={CATEGORY_LABELS[ticket.statusCategory]}
    >
      <Icon name={CATEGORY_ICONS[ticket.statusCategory]} size={12} strokeWidth={2.4} />
      {ticket.status || CATEGORY_LABELS[ticket.statusCategory]}
    </span>
  );
}

/** Agents du projet, dans l'ordre de l'arbre, avec leur niveau. */
function agentChoices(tree: TreeIndex, projectId: string): { id: string; label: string }[] {
  return descendantsOf(tree, projectId).map((id) => {
    // Ancêtres d'un agent racine : le projet et le cœur. Espaces insécables : une option ne garde pas les autres.
    const depth = Math.max(ancestorsOf(tree, id).length - 2, 0);
    const indent = '\u00a0\u00a0\u00a0'.repeat(depth);
    return { id, label: `${indent}${depth > 0 ? '└ ' : ''}${nameOf(tree, id)}` };
  });
}

function TicketView({
  tree,
  project,
  ticketId,
  onBack,
}: {
  tree: TreeIndex;
  project: Project;
  ticketId: string;
  onBack: () => void;
}) {
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const choices = agentChoices(tree, project.id);
  const [agentId, setAgentId] = useState(choices[0]?.id ?? '');

  useEffect(() => {
    let alive = true;
    window.nucleus.tickets
      .get(ticketId)
      .then((t) => alive && setTicket(t))
      .catch((e: unknown) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [ticketId]);

  const discuss = () => {
    if (!ticket) return;
    useConversations
      .getState()
      .openDraft(project.id, agentId || null, { text: ticketPrompt(ticket), ticket: ticketSnapshot(ticket) });
  };

  const openExternal = async () => {
    if (!ticket) return;
    try {
      await window.nucleus.tickets.open(ticket.url);
    } catch (e) {
      useToast.getState().error(errorMessage(e));
    }
  };

  return (
    <div className={styles.detail} data-testid="ticket-detail">
      <div className={styles.detailHead}>
        <Button icon="back" onClick={onBack}>
          Tous les tickets
        </Button>
      </div>
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
      {!ticket && !error && <p className={styles.loading}>Chargement…</p>}
      {ticket && (
        <>
          <Section flush>
            <div className={styles.detailKey}>
              <ServiceMark kind={ticket.kind} size={22} />
              <span className={styles.key}>{ticket.key}</span>
              <StatusChip ticket={ticket} />
            </div>
            <h3 className={styles.detailTitle}>{ticket.title}</h3>
            <dl className={styles.facts}>
              {ticket.type && (
                <>
                  <dt>{ticket.kind === 'trello' ? 'Étiquettes' : 'Type'}</dt>
                  <dd>{ticket.type}</dd>
                </>
              )}
              {ticket.priority && (
                <>
                  <dt>Priorité</dt>
                  <dd>{ticket.priority}</dd>
                </>
              )}
              <dt>Assigné à</dt>
              <dd>{ticket.assignee ?? 'personne'}</dd>
              <dt>Source</dt>
              <dd>{ticket.sourceName}</dd>
              {ticket.updatedAt && (
                <>
                  <dt>Modifié le</dt>
                  <dd>{date.format(new Date(ticket.updatedAt))}</dd>
                </>
              )}
            </dl>
            <div className={styles.inlineActions}>
              <Button icon="external" onClick={() => void openExternal()}>
                Ouvrir dans {SERVICES[ticket.kind].name}
              </Button>
            </div>
          </Section>

          <Section title="Description">
            {ticket.description ? (
              <p className={styles.description}>{ticket.description}</p>
            ) : (
              <p className={styles.note}>Aucune description.</p>
            )}
          </Section>

          <Section title="Discuter de ce ticket">
            <Field label="Avec" htmlFor="ticket-agent">
              <select
                id="ticket-agent"
                className={controlStyles.select}
                value={agentId}
                onChange={(e) => setAgentId(e.target.value)}
              >
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
                <option value="">Le projet {project.name} (sans agent)</option>
              </select>
            </Field>
            <p className={styles.note}>
              Une nouvelle conversation s’ouvre avec un premier message qui reprend le ticket : relisez-le et
              complétez-le avant de l’envoyer.
            </p>
            <div className={styles.inlineActions}>
              <Button variant="primary" icon="chat" onClick={discuss}>
                Discuter de ce ticket
              </Button>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
