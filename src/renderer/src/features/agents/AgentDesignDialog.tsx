// Agents proposés par l'IA : l'utilisateur décrit ses besoins, le moteur choisi propose une équipe (ou des
// sous-agents), l'utilisateur la relit — décoche, renomme, change un type, affine — puis la crée d'un coup.
// Rien n'est créé sans son clic sur « Créer ».
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { LIMITS, TOOL_CATALOG, type Effort } from '../../../../shared/catalog';
import type { AgentPlan, PlannedAgent } from '../../../../shared/types';
import { typeLookup } from '../../lib/agentTypes';
import { typeSwatch } from '../../lib/colors';
import { errorMessage } from '../../lib/errors';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { Button, Field, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import dialogStyles from '../dialogs/Dialogs.module.css';
import styles from './AgentDesign.module.css';

const EFFORT_LABELS: Record<Effort, string> = {
  low: 'faible',
  medium: 'moyen',
  high: 'élevé',
  xhigh: 'très élevé',
  max: 'maximal',
};

const allKeys = (agents: PlannedAgent[]): string[] => agents.flatMap((a) => [a.key, ...allKeys(a.children)]);

/** Agents cochés : un sous-agent ne compte que si son parent est coché. */
function selectedAgents(agents: PlannedAgent[], selected: ReadonlySet<string>): PlannedAgent[] {
  return agents
    .filter((a) => selected.has(a.key))
    .map((a) => ({ ...a, children: selectedAgents(a.children, selected) }));
}

const countAgents = (agents: PlannedAgent[]): number =>
  agents.reduce((n, a) => n + 1 + countAgents(a.children), 0);

function updateAgent(agents: PlannedAgent[], key: string, patch: Partial<PlannedAgent>): PlannedAgent[] {
  return agents.map((a) =>
    a.key === key ? { ...a, ...patch } : { ...a, children: updateAgent(a.children, key, patch) },
  );
}

export function AgentDesignDialog({
  projectId,
  parentId,
  close,
}: {
  projectId: string;
  parentId: string | null;
  close: () => void;
}) {
  const data = useSpace((s) => s.data);
  const createAgentTeam = useSpace((s) => s.createAgentTeam);
  const project = data?.projects.find((p) => p.id === projectId);
  const parent = parentId ? data?.agents.find((a) => a.id === parentId) : undefined;
  const existing =
    data?.agents.filter((a) => (parentId ? a.parentId === parentId : a.projectId === projectId)) ?? [];
  const isSub = parentId !== null;

  const [request, setRequest] = useState('');
  const [note, setNote] = useState('');
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  /** Demande (et précisions d'affinage) telle qu'envoyée pour la proposition affichée. */
  const [asked, setAsked] = useState<Asked | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Vrai pendant que l'utilisateur modifie sa demande (une proposition peut déjà exister). */
  const [editing, setEditing] = useState(true);
  const [busy, setBusy] = useState<{ refine: boolean; startedAt: number } | null>(null);
  const [chars, setChars] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  /** Demande en cours : sa réponse n'est retenue que si elle n'a pas été annulée ou remplacée. */
  const pending = useRef<string | null>(null);

  // Progression envoyée par le processus principal pendant la rédaction.
  useEffect(
    () =>
      window.nucleus.app.onEvent((event) => {
        if (event.type === 'agent-design-progress' && event.requestId === pending.current)
          setChars(event.chars);
      }),
    [],
  );

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - busy.startedAt) / 1000)), 500);
    return () => clearInterval(timer);
  }, [busy]);

  // Fenêtre fermée pendant une demande : la demande est abandonnée.
  useEffect(
    () => () => {
      if (pending.current) void window.nucleus.agents.cancelDesign(pending.current).catch(() => undefined);
    },
    [],
  );

  const run = async (refine: boolean) => {
    const id = crypto.randomUUID();
    pending.current = id;
    setBusy({ refine, startedAt: Date.now() });
    setChars(0);
    setElapsed(0);
    setError(null);
    // L'affinage part de ce que l'utilisateur a gardé (noms et types modifiés compris).
    const kept = plan ? selectedAgents(plan.agents, selected) : [];
    const sentRequest = request.trim();
    const sentNote = note.trim();
    try {
      const result = await window.nucleus.agents.design({
        requestId: id,
        projectId,
        parentId,
        request: sentRequest,
        refine:
          refine && plan
            ? { plan: { summary: plan.summary, agents: kept.length ? kept : plan.agents }, note: sentNote }
            : null,
      });
      if (pending.current !== id) return;
      setPlan(result);
      setAsked((previous) => ({
        request: sentRequest,
        notes: refine ? [...(previous?.notes ?? []), sentNote] : [],
      }));
      setSelected(new Set(allKeys(result.agents)));
      setEditing(false);
      if (refine) setNote('');
    } catch (e) {
      if (pending.current === id) setError(errorMessage(e));
    } finally {
      if (pending.current === id) {
        pending.current = null;
        setBusy(null);
      }
    }
  };

  const cancelRequest = () => {
    if (pending.current) void window.nucleus.agents.cancelDesign(pending.current).catch(() => undefined);
    pending.current = null;
    setBusy(null);
  };

  const submitRequest = (e: FormEvent) => {
    e.preventDefault();
    if (request.trim() && !busy) void run(false);
  };

  const team = plan ? selectedAgents(plan.agents, selected) : [];
  const count = countAgents(team);
  const missingName = hasEmptyName(team);

  const create = async () => {
    if (!count || missingName || creating) return;
    setCreating(true);
    setError(null);
    const created = await createAgentTeam({ projectId, parentId, agents: team });
    setCreating(false);
    if (created) close();
  };

  const toggle = (agent: PlannedAgent, on: boolean) => {
    const next = new Set(selected);
    // Cocher un sous-agent coche son parent ; décocher un agent décoche ses sous-agents.
    for (const key of [agent.key, ...(on ? [] : allKeys(agent.children))]) {
      if (on) next.add(key);
      else next.delete(key);
    }
    if (on && plan) {
      const owner = plan.agents.find((a) => a.children.some((c) => c.key === agent.key));
      if (owner) next.add(owner.key);
    }
    setSelected(next);
  };

  const edit = (key: string, patch: Partial<PlannedAgent>) =>
    setPlan((current) =>
      current ? { ...current, agents: updateAgent(current.agents, key, patch) } : current,
    );

  const target = isSub ? `l’agent « ${parent?.name ?? ''} »` : `le projet « ${project?.name ?? ''} »`;
  const noun = isSub ? ['sous-agent', 'sous-agents'] : ['agent', 'agents'];

  return (
    <div className={styles.dialog} data-testid="agent-design">
      <header className={dialogStyles.head}>
        <span className={`${dialogStyles.disc} ${styles.mark}`}>
          <Icon name="spark" size={22} strokeWidth={2} />
        </span>
        <div>
          <h2 id="dialog-title">
            {isSub ? 'Créer des sous-agents avec l’IA' : 'Créer des agents avec l’IA'}
          </h2>
          <p className={dialogStyles.sub}>Pour {target}</p>
        </div>
      </header>

      {busy ? (
        <div className={styles.busy} role="status" aria-live="polite" data-testid="agent-design-busy">
          <span className={styles.orbit} aria-hidden="true">
            <span />
          </span>
          <p className={styles.busyTitle}>
            {busy.refine ? 'L’IA ajuste sa proposition…' : 'L’IA prépare une proposition…'}
          </p>
          <p className={styles.busyMeta}>
            {elapsed} s{chars > 0 ? ` · ${chars.toLocaleString('fr-FR')} caractères reçus` : ''}
          </p>
          <Button onClick={cancelRequest}>Annuler la demande</Button>
        </div>
      ) : editing || !plan ? (
        <form onSubmit={submitRequest}>
          <Field label="Vos besoins" htmlFor="design-request">
            <textarea
              id="design-request"
              className={controlStyles.textarea}
              rows={7}
              value={request}
              maxLength={LIMITS.designRequest}
              autoFocus
              placeholder={
                isSub
                  ? 'Ex. Cet agent gère toute l’API ; j’aimerais des spécialistes pour la base de données et la sécurité.'
                  : 'Ex. Une application web de réservation en React et Node.js, avec une API REST et une base PostgreSQL. J’ai besoin d’aide pour le développement, la revue de code, les tests et la documentation.'
              }
              onChange={(e) => setRequest(e.target.value)}
            />
          </Field>
          <p className={dialogStyles.note}>
            Nucléus transmet aussi{' '}
            {isSub ? 'l’agent, son rôle et ses instructions' : 'le nom et la description du projet'}
            {existing.length
              ? `, ainsi que ses ${existing.length} ${existing.length > 1 ? noun[1] : noun[0]} existants (sans doublon)`
              : ''}
            . La demande passe par le moteur choisi dans Réglages › IA et compte dans la consommation. Rien
            n’est créé avant votre validation.
          </p>
          {error && (
            <p className={dialogStyles.error} role="alert">
              {error}
            </p>
          )}
          <footer className={dialogStyles.actions}>
            {plan && (
              <Button className={styles.left} onClick={() => setEditing(false)}>
                Revenir à la proposition
              </Button>
            )}
            <Button onClick={close}>Annuler</Button>
            <Button type="submit" variant="primary" icon="spark" disabled={!request.trim()}>
              {plan ? 'Nouvelle proposition' : `Proposer des ${noun[1]}`}
            </Button>
          </footer>
        </form>
      ) : (
        <>
          {asked && <AskedRequest asked={asked} />}
          {plan.summary && <p className={styles.summary}>{plan.summary}</p>}
          <ul className={styles.plan} aria-label="Proposition de l’IA">
            {plan.agents.map((agent) => (
              <PlanItem
                key={agent.key}
                agent={agent}
                selected={selected}
                inherits={isSub}
                onToggle={toggle}
                onEdit={edit}
              />
            ))}
          </ul>

          <form
            className={styles.refine}
            onSubmit={(e) => {
              e.preventDefault();
              if (note.trim()) void run(true);
            }}
          >
            <label className={controlStyles.label} htmlFor="design-note">
              Affiner la proposition
            </label>
            <div className={styles.refineRow}>
              <input
                id="design-note"
                className={controlStyles.input}
                value={note}
                maxLength={LIMITS.designRequest}
                placeholder="Ex. Ajoute un agent pour la documentation, retire la revue de code."
                onChange={(e) => setNote(e.target.value)}
              />
              <Button type="submit" icon="spark" disabled={!note.trim()}>
                Affiner
              </Button>
            </div>
          </form>

          {error && (
            <p className={dialogStyles.error} role="alert">
              {error}
            </p>
          )}
          <footer className={dialogStyles.actions}>
            <Button className={styles.left} icon="edit" onClick={() => setEditing(true)}>
              Modifier la demande
            </Button>
            <Button onClick={close}>Annuler</Button>
            <Button
              variant="primary"
              disabled={!count || missingName || creating}
              onClick={() => void create()}
            >
              {count === 0
                ? `Créer les ${noun[1]}`
                : count === 1
                  ? `Créer le ${noun[0]}`
                  : `Créer les ${count} ${noun[1]}`}
            </Button>
          </footer>
        </>
      )}
    </div>
  );
}

interface Asked {
  request: string;
  /** Précisions données avec « Affiner », dans l'ordre. */
  notes: string[];
}

/** Rappel de la demande au-dessus de la proposition : deux lignes, « Voir plus » pour la relire en entier. */
function AskedRequest({ asked }: { asked: Asked }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);

  // Le texte dépasse-t-il les deux lignes ? Mesuré replié, à chaque changement de taille.
  useEffect(() => {
    const element = text.current;
    if (!element || open) return;
    const observer = new ResizeObserver(() => setLong(element.scrollHeight > element.clientHeight + 1));
    observer.observe(element);
    return () => observer.disconnect();
  }, [asked, open]);

  return (
    <section className={styles.asked} aria-label="Votre demande" data-testid="design-asked">
      <div className={styles.askedHead}>
        <span className={styles.askedLabel}>Votre demande</span>
        {(long || open) && (
          <button
            type="button"
            className={styles.more}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? 'Voir moins' : 'Voir plus'}
          </button>
        )}
      </div>
      <p ref={text} className={styles.askedText} data-open={open || undefined}>
        {asked.request}
        {asked.notes.map((note, i) => (
          <span key={i} className={styles.askedNote}>
            {'\n'}
            <b>Précision :</b> {note}
          </span>
        ))}
      </p>
    </section>
  );
}

function hasEmptyName(agents: PlannedAgent[]): boolean {
  return agents.some((a) => !a.name.trim() || hasEmptyName(a.children));
}

function PlanItem({
  agent,
  selected,
  inherits,
  child = false,
  onToggle,
  onEdit,
}: {
  agent: PlannedAgent;
  selected: ReadonlySet<string>;
  /** Vrai quand l'agent hérite de son parent (sous-agent). */
  inherits: boolean;
  child?: boolean;
  onToggle: (agent: PlannedAgent, on: boolean) => void;
  onEdit: (key: string, patch: Partial<PlannedAgent>) => void;
}) {
  const types = useSpace((s) => s.data?.agentTypes ?? []);
  const theme = useTheme((s) => s.theme);
  const type = typeLookup(types)(agent.kind);
  const checked = selected.has(agent.key);
  const model = agent.model ?? (inherits || child ? 'modèle hérité' : 'modèle par défaut');

  return (
    <li className={child ? styles.childItem : styles.item}>
      <div className={styles.row} data-off={!checked || undefined} data-testid="planned-agent">
        <input
          type="checkbox"
          className={styles.check}
          checked={checked}
          aria-label={`Créer « ${agent.name || 'sans nom'} »`}
          onChange={(e) => onToggle(agent, e.target.checked)}
        />
        <span
          className={`${dialogStyles.disc} ${dialogStyles.ring} ${styles.typeDisc}`}
          style={{ '--ci': typeSwatch(type, theme).ink } as CSSProperties}
        >
          <Icon name={type.icon} size={16} strokeWidth={2} />
        </span>
        <div className={styles.main}>
          <div className={styles.line}>
            <input
              className={`${controlStyles.input} ${styles.name}`}
              value={agent.name}
              maxLength={LIMITS.name}
              aria-label="Nom"
              aria-invalid={!agent.name.trim() || undefined}
              disabled={!checked}
              onChange={(e) => onEdit(agent.key, { name: e.target.value })}
            />
            <select
              className={`${controlStyles.select} ${styles.type}`}
              value={agent.kind}
              aria-label="Type"
              disabled={!checked}
              onChange={(e) => onEdit(agent.key, { kind: e.target.value })}
            >
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          {agent.role && <p className={styles.role}>{agent.role}</p>}
          <ul className={styles.chips} aria-label="Réglages proposés">
            {agent.tools.map((tool) => (
              <li key={tool}>{TOOL_CATALOG[tool]}</li>
            ))}
            {agent.tools.length === 0 && <li>Aucun outil</li>}
            <li data-kind="permission">
              {agent.permissionMode === 'read' ? 'Lecture seule' : 'Demande confirmation'}
            </li>
            <li data-kind="model" data-custom={agent.model !== null || undefined}>
              {model}
              {agent.effort ? ` · effort ${EFFORT_LABELS[agent.effort]}` : ''}
            </li>
          </ul>
          <details className={styles.details}>
            <summary>Description et instructions</summary>
            {agent.description && <p>{agent.description}</p>}
            <pre>{agent.instructions}</pre>
          </details>
        </div>
      </div>
      {agent.children.length > 0 && (
        <ul className={styles.children}>
          {agent.children.map((c) => (
            <PlanItem
              key={c.key}
              agent={c}
              selected={selected}
              inherits
              child
              onToggle={onToggle}
              onEdit={onEdit}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
