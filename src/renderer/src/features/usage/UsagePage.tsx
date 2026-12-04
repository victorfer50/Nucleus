import { useEffect, type ReactNode } from 'react';
import { ENGINE_LABELS, MODEL_PRICES, PALETTE, type ColorKey } from '../../../../shared/catalog';
import { CURRENCY_NAMES, convertUsd, describeRate } from '../../../../shared/money';
import {
  USAGE_KIND_LABELS,
  type UsageReport,
  type UsageSlice,
  type UsageTotals,
} from '../../../../shared/types';
import { useAgentTypes } from '../../lib/agentTypes';
import { swatch, typeSwatch } from '../../lib/colors';
import { relativeTime } from '../../lib/format';
import { useConversations } from '../../stores/conversations';
import { useFormatMoney, useMoney } from '../../stores/money';
import { usePage } from '../../stores/page';
import { useTheme } from '../../stores/theme';
import { useUsage } from '../../stores/usage';
import { Button, Segmented, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { Donut, Heatmap, Legend, MeterList, TOKEN_SERIES, TimelineChart, type DonutSlice } from './charts';
import {
  PERIOD_OPTIONS,
  formatCompact,
  formatDateTime,
  formatDelta,
  formatDuration,
  formatInteger,
  formatShare,
  periodRange,
} from './format';
import styles from './Usage.module.css';

/** Couleurs des modèles : 4 teintes validées (daltonisme compris), dans l'ordre stable de tout l'historique. */
const MODEL_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];
const OTHER_COLOR = 'var(--text-3)';
const AGENT_LIMIT = 8;

const plural = (n: number, one: string, many: string) => `${formatInteger(n)} ${n > 1 ? many : one}`;
/** Montant calculé en dollars, écrit dans la monnaie choisie (Réglages › Général), en vert : la couleur de l’argent. */
function Money({ usd }: { usd: number }) {
  const formatCost = useFormatMoney();
  return <span className={styles.money}>{formatCost(usd)}</span>;
}
const sliceMeta = (s: UsageSlice): ReactNode => (
  <>
    {plural(s.requests, 'requête', 'requêtes')} · <Money usd={s.cost} />
  </>
);

function Card({
  title,
  hint,
  children,
  className,
  testId,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section className={`${styles.card} ${className ?? ''}`} aria-label={title} data-testid={testId}>
      <header className={styles.cardHead}>
        <h3>{title}</h3>
        {hint && <span>{hint}</span>}
      </header>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

/** Chiffre clé, comparé à la période précédente (sans jugement : consommer plus n'est ni bien ni mal). */
function Stat({
  label,
  value,
  title,
  current,
  previous,
  sub,
  period,
  money = false,
}: {
  label: string;
  value: string;
  title?: string;
  /** Montant (dans la monnaie choisie) : en vert. */
  money?: boolean;
  current: number;
  previous: number | null;
  sub: string;
  period: string;
}) {
  const delta = formatDelta(current, previous);
  const arrow =
    previous === null || delta === '=' || delta === 'nouveau' ? '' : current > previous ? '↑ ' : '↓ ';
  return (
    <div className={styles.stat}>
      <span className={styles.statLabel}>{label}</span>
      <strong className={money ? `${styles.statValue} ${styles.money}` : styles.statValue} title={title}>
        {value}
      </strong>
      {delta && (
        <span className={styles.statDelta}>
          {arrow}
          {delta === '=' ? 'stable' : delta === 'nouveau' ? 'rien avant' : delta} vs {period}
        </span>
      )}
      <span className={styles.statSub}>{sub}</span>
    </div>
  );
}

function Stats({ report }: { report: UsageReport }) {
  const t = report.totals;
  const p: UsageTotals | null = report.previous;
  const option = PERIOD_OPTIONS.find((o) => o.value === report.filter.period)!;
  const period = `${option.label} précédents`;
  const failures = t.errors + t.stopped;
  const formatCost = useFormatMoney();
  return (
    <div className={styles.stats} data-testid="usage-stats">
      <Stat
        label="Tokens traités"
        value={formatCompact(t.totalTokens)}
        title={`${formatInteger(t.totalTokens)} tokens`}
        current={t.totalTokens}
        previous={p?.totalTokens ?? null}
        period={period}
        sub={`${formatCompact(t.outputTokens)} en sortie · ${formatCompact(t.cacheReadTokens)} lus dans le cache`}
      />
      <Stat
        label="Équivalent API"
        value={formatCost(t.cost)}
        money
        current={t.cost}
        previous={p?.cost ?? null}
        period={period}
        sub={
          t.unpricedRequests
            ? `Indicatif · ${plural(t.unpricedRequests, 'requête', 'requêtes')} sans tarif connu`
            : 'Indicatif, aux tarifs publics de l’API'
        }
      />
      <Stat
        label="Requêtes"
        value={formatInteger(t.requests)}
        current={t.requests}
        previous={p?.requests ?? null}
        period={period}
        sub={[
          plural(t.replies, 'réponse', 'réponses'),
          plural(t.titles, 'titre', 'titres'),
          ...(t.designs ? [plural(t.designs, 'création d’agents', 'créations d’agents')] : []),
          plural(t.conversations, 'conversation', 'conversations'),
        ].join(' · ')}
      />
      <Stat
        label="Échecs et arrêts"
        value={formatInteger(failures)}
        current={failures}
        previous={p ? p.errors + p.stopped : null}
        period={period}
        sub={`${formatShare(failures, t.requests)} des requêtes · ${plural(t.errors, 'échec', 'échecs')}, ${plural(t.stopped, 'arrêt', 'arrêts')}`}
      />
      <Stat
        label="Premier mot"
        value={formatDuration(t.avgFirstTokenMs)}
        current={t.avgFirstTokenMs ?? 0}
        previous={p?.avgFirstTokenMs ?? null}
        period={period}
        sub={`En moyenne · réponse complète en ${formatDuration(t.avgDurationMs)}`}
      />
    </div>
  );
}

function Filters({ report }: { report: UsageReport | null }) {
  const filter = useUsage((s) => s.filter);
  const setFilter = useUsage((s) => s.setFilter);
  const resetFilter = useUsage((s) => s.resetFilter);
  const options = report?.options;
  const agents = (options?.agents ?? []).filter((a) => !filter.projectId || a.projectId === filter.projectId);
  const byProject = new Map<string, typeof agents>();
  for (const a of agents) byProject.set(a.projectName, [...(byProject.get(a.projectName) ?? []), a]);
  const narrowed = filter.projectId || filter.agentId || filter.engine || filter.model;

  return (
    <div className={styles.filters} role="toolbar" aria-label="Filtres de la consommation">
      <Segmented
        label="Période"
        options={PERIOD_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
        value={filter.period}
        onChange={(period) => setFilter({ period })}
      />
      <select
        aria-label="Projet"
        className={`${controlStyles.select} ${styles.select}`}
        value={filter.projectId ?? ''}
        onChange={(e) => {
          const projectId = e.target.value || null;
          const agent = options?.agents.find((a) => a.id === filter.agentId);
          setFilter({
            projectId,
            agentId: agent && projectId && agent.projectId !== projectId ? null : filter.agentId,
          });
        }}
      >
        <option value="">Tous les projets</option>
        {options?.projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Agent (avec ses sous-agents)"
        title="Un agent compte avec ses sous-agents."
        className={`${controlStyles.select} ${styles.select}`}
        value={filter.agentId ?? ''}
        onChange={(e) => setFilter({ agentId: e.target.value || null })}
      >
        <option value="">Tous les agents</option>
        {[...byProject].map(([project, list]) => (
          <optgroup key={project} label={project}>
            {list.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <select
        aria-label="Moteur"
        className={`${controlStyles.select} ${styles.select}`}
        value={filter.engine ?? ''}
        onChange={(e) => setFilter({ engine: e.target.value || null })}
      >
        <option value="">Tous les moteurs</option>
        {options?.engines.map((engine) => (
          <option key={engine} value={engine}>
            {ENGINE_LABELS[engine] ?? engine}
          </option>
        ))}
      </select>
      <select
        aria-label="Modèle"
        className={`${controlStyles.select} ${styles.select}`}
        value={filter.model ?? ''}
        onChange={(e) => setFilter({ model: e.target.value || null })}
      >
        <option value="">Tous les modèles</option>
        {options?.models.map((model) => (
          <option key={model} value={model}>
            {model}
          </option>
        ))}
      </select>
      {narrowed && (
        <Button icon="close" onClick={resetFilter}>
          Retirer les filtres
        </Button>
      )}
    </div>
  );
}

function ModelCard({ report }: { report: UsageReport }) {
  // Couleur stable : rang du modèle sur tout l'historique (les filtres ne la changent pas). Au-delà de
  // 4 modèles, les autres se regroupent en gris dans « Autres » : jamais de teinte inventée.
  const rank = (key: string) => report.options.models.indexOf(key);
  const colored = report.byModel.filter((s) => rank(s.key) >= 0 && rank(s.key) < MODEL_COLORS.length);
  const rest = report.byModel.filter((s) => !colored.includes(s));
  const slices: DonutSlice[] = colored.map((s) => ({
    key: s.key,
    label: s.label,
    detail: s.detail,
    color: MODEL_COLORS[rank(s.key)]!,
    value: s.tokens,
    cost: s.cost,
    requests: s.requests,
  }));
  if (rest.length) {
    slices.push({
      key: 'autres',
      label: rest.length === 1 ? rest[0]!.label : `Autres (${rest.length})`,
      detail: rest.length === 1 ? rest[0]!.detail : rest.map((s) => s.label).join(', '),
      color: OTHER_COLOR,
      value: rest.reduce((n, s) => n + s.tokens, 0),
      cost: rest.reduce((n, s) => n + s.cost, 0),
      requests: rest.reduce((n, s) => n + s.requests, 0),
    });
  }
  const engines = report.byEngine;
  return (
    <Card title="Modèles et moteurs" hint="Tokens traités" testId="usage-models">
      {slices.length ? <Donut slices={slices} /> : <Empty>Aucune requête sur la période.</Empty>}
      {engines.length > 0 && (
        <MeterList
          total={report.totals.totalTokens}
          items={engines.map((s) => ({
            key: s.key,
            label: s.label,
            color: 'var(--text-2)',
            icon: (
              <Icon
                name={s.key === 'claude-code' ? 'terminal' : s.key === 'anthropic' ? 'key' : 'flask'}
                size={15}
              />
            ),
            value: s.tokens,
            meta: sliceMeta(s),
          }))}
        />
      )}
    </Card>
  );
}

function RankingCards({ report }: { report: UsageReport }) {
  const theme = useTheme((s) => s.theme);
  const types = useAgentTypes();
  const typeColor = (id: string | null) => {
    const type = types.find((t) => t.id === id);
    return type ? typeSwatch(type, theme).ink : 'var(--text-3)';
  };
  const projectColor = (key: string | null) =>
    key && key in PALETTE ? swatch(key as ColorKey, theme).ink : 'var(--text-3)';
  const whole = report.totals.totalTokens;
  const agents = report.byAgent.slice(0, AGENT_LIMIT);
  const hidden = report.byAgent.slice(AGENT_LIMIT);
  const empty = <Empty>Aucune requête sur la période.</Empty>;

  return (
    <div className={styles.rankings}>
      <Card title="Par projet" hint="Tokens traités" testId="usage-projects">
        {report.byProject.length ? (
          <MeterList
            total={whole}
            items={report.byProject.map((s) => ({
              key: s.key,
              label: s.label,
              color: projectColor(s.color),
              value: s.tokens,
              meta: sliceMeta(s),
              deleted: s.deleted,
            }))}
          />
        ) : (
          empty
        )}
      </Card>
      <Card title="Par agent" hint="Aux couleurs de leur type" testId="usage-agents">
        {agents.length ? (
          <>
            <MeterList
              total={whole}
              items={agents.map((s) => ({
                key: s.key,
                label: s.label,
                detail: s.detail,
                color: typeColor(s.color),
                value: s.tokens,
                meta: sliceMeta(s),
                deleted: s.deleted,
              }))}
            />
            {hidden.length > 0 && (
              <p className={styles.more}>
                Et {plural(hidden.length, 'autre agent', 'autres agents')} :{' '}
                {formatCompact(hidden.reduce((n, s) => n + s.tokens, 0))} tokens,{' '}
                <Money usd={hidden.reduce((n, s) => n + s.cost, 0)} />.
              </p>
            )}
          </>
        ) : (
          empty
        )}
      </Card>
      <Card title="Par type d’agent" hint="Tokens traités" testId="usage-types">
        {report.byType.length ? (
          <MeterList
            total={whole}
            items={report.byType.map((s) => ({
              key: s.key,
              label: s.label,
              detail: s.detail,
              color: typeColor(s.color),
              value: s.tokens,
              meta: sliceMeta(s),
              deleted: s.deleted,
            }))}
          />
        ) : (
          empty
        )}
      </Card>
    </div>
  );
}

function TopConversations({ report }: { report: UsageReport }) {
  // Ouvrir la conversation ferme la page.
  const open = (id: string) => void useConversations.getState().openConversation(id);
  const formatCost = useFormatMoney();
  return (
    <Card title="Conversations les plus coûteuses" hint="Équivalent API" testId="usage-conversations">
      {report.topConversations.length ? (
        <ol className={styles.topList}>
          {report.topConversations.map((c, i) => {
            const body = (
              <>
                <span className={styles.rank}>{i + 1}</span>
                <span className={styles.topMain}>
                  <b>{c.title}</b>
                  <small>
                    {[c.projectName, c.agentName].filter(Boolean).join(' · ')}
                    {!c.exists && ' · supprimée'}
                  </small>
                </span>
                <span className={styles.topValues}>
                  <strong className={styles.money}>{formatCost(c.cost)}</strong>
                  <small>
                    {formatCompact(c.tokens)} tokens · {plural(c.requests, 'requête', 'requêtes')} ·{' '}
                    {relativeTime(c.lastAt)}
                  </small>
                </span>
              </>
            );
            return (
              <li key={c.id}>
                {c.exists ? (
                  <button
                    type="button"
                    className={styles.topRow}
                    onClick={() => open(c.id)}
                    title="Ouvrir la conversation"
                  >
                    {body}
                  </button>
                ) : (
                  <div className={styles.topRow}>{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <Empty>Aucune conversation sur la période.</Empty>
      )}
    </Card>
  );
}

const WINDOW_LABELS: Record<string, string> = {
  five_hour: 'fenêtre de 5 heures',
  seven_day: 'fenêtre de 7 jours',
  seven_day_opus: 'fenêtre de 7 jours (Opus)',
};

function Limits({ report }: { report: UsageReport }) {
  return (
    <Card title="Limites du forfait" hint="Signalées par Claude Code" testId="usage-limits">
      {report.limits.length ? (
        <ul className={styles.limits}>
          {report.limits.map((l) => {
            const reached = l.status === 'rejected';
            return (
              <li key={l.id} className={reached ? styles.limitReached : styles.limitWarning}>
                <Icon name={reached ? 'stop' : 'alert'} size={16} />
                <span>
                  <b>
                    {reached
                      ? 'Limite atteinte'
                      : `Avertissement${l.utilization !== null ? ` : ${formatShare(l.utilization, 1)} de la limite utilisés` : ''}`}
                  </b>
                  <small>
                    {formatDateTime(l.at)}
                    {l.window && ` · ${WINDOW_LABELS[l.window] ?? l.window}`}
                    {l.resetsAt && ` · réinitialisée le ${formatDateTime(l.resetsAt)}`}
                  </small>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>Aucune limite signalée sur la période.</Empty>
      )}
      <p className={styles.footnote}>
        Claude Code prévient à l’approche des limites de votre forfait et quand elles sont atteintes. Le solde
        restant n’est pas communiqué : il n’est donc pas affiché.
      </p>
    </Card>
  );
}

const OUTCOMES = {
  complete: { label: 'Terminée', className: styles.ok },
  error: { label: 'En échec', className: styles.ko },
  stopped: { label: 'Arrêtée', className: styles.stopped },
} as const;

function Requests({ report }: { report: UsageReport }) {
  const exportCsv = useUsage((s) => s.exportCsv);
  return (
    <Card
      title="Détail des requêtes"
      hint={
        report.totals.requests > report.recent.length
          ? `${formatInteger(report.recent.length)} plus récentes sur ${formatInteger(report.totals.requests)} · l’export les contient toutes`
          : `${plural(report.recent.length, 'requête', 'requêtes')}`
      }
      testId="usage-requests"
    >
      {report.recent.length ? (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Projet · agent</th>
                <th scope="col">Conversation</th>
                <th scope="col">Modèle</th>
                <th scope="col" className={styles.right}>
                  Entrée
                </th>
                <th scope="col" className={styles.right}>
                  Cache lu
                </th>
                <th scope="col" className={styles.right}>
                  Cache écrit
                </th>
                <th scope="col" className={styles.right}>
                  Sortie
                </th>
                <th scope="col" className={styles.right}>
                  Équivalent
                </th>
                <th scope="col" className={styles.right}>
                  Durée
                </th>
                <th scope="col">Issue</th>
              </tr>
            </thead>
            <tbody>
              {report.recent.map((e) => (
                <tr key={e.id}>
                  <td className={styles.nowrap}>{formatDateTime(e.at)}</td>
                  <td>
                    <span className={styles.cellMain}>{e.projectName || '—'}</span>
                    <small>
                      {e.agentName ?? (e.kind === 'agents' ? 'Agents du projet' : 'Conversation de projet')}
                    </small>
                  </td>
                  <td className={styles.titleCell}>
                    {e.kind !== 'reply' && <em className={styles.kind}>{USAGE_KIND_LABELS[e.kind]}</em>}
                    {e.conversationTitle ?? (e.kind === 'agents' ? '' : '—')}
                  </td>
                  <td className={styles.mono}>
                    {e.model}
                    <small>{ENGINE_LABELS[e.engine] ?? e.engine}</small>
                  </td>
                  <td className={styles.right}>{formatInteger(e.inputTokens)}</td>
                  <td className={styles.right}>{formatInteger(e.cacheReadTokens)}</td>
                  <td className={styles.right}>{formatInteger(e.cacheWriteTokens)}</td>
                  <td className={styles.right}>{formatInteger(e.outputTokens)}</td>
                  <td className={styles.right}>{e.cost === null ? '—' : <Money usd={e.cost} />}</td>
                  <td className={styles.right}>{formatDuration(e.durationMs)}</td>
                  <td>
                    <span className={`${styles.outcome} ${OUTCOMES[e.outcome].className}`}>
                      {OUTCOMES[e.outcome].label}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Aucune requête sur la période.</Empty>
      )}
      <div className={styles.cardActions}>
        <Button icon="download" onClick={() => void exportCsv()} disabled={!report.totals.requests}>
          Exporter en CSV
        </Button>
      </div>
    </Card>
  );
}

function Notes() {
  const money = useMoney((s) => s.money);
  const words = CURRENCY_NAMES[money.currency].inWords;
  const rate = describeRate(money);
  /** Tarif par million de tokens, converti dans la monnaie choisie. */
  const usd = (n: number) => convertUsd(n, money).toLocaleString('fr-FR', { maximumFractionDigits: 3 });
  return (
    <footer className={styles.notes}>
      <p>
        <b>Lecture.</b> Les tokens sont l’unité de référence. L’entrée est ventilée : hors cache, écrite dans
        le cache (première lecture d’un long contexte) et lue dans le cache (relectures, bien moins chères).
        Les requêtes antérieures au journal comptent toute leur entrée hors cache, sans durée. Les réponses
        arrêtées avant la fin n’ont pas de tokens connus.
      </p>
      <p>
        <b>Équivalent API.</b> Estimation de ce que coûteraient ces requêtes avec une clé API, aux tarifs
        publics d’Anthropic{rate && `, fixés en dollars US et convertis en ${words} au ${rate}`}. Tarifs
        ci-dessous en {words} par million de tokens. Avec Claude Code et un forfait, rien n’est facturé au
        token : ce montant sert seulement à comparer. La monnaie se choisit dans Réglages › Général.
      </p>
      <table className={styles.prices}>
        <thead>
          <tr>
            <th scope="col">Modèle</th>
            <th scope="col">Entrée</th>
            <th scope="col">Sortie</th>
            <th scope="col">Cache lu</th>
            <th scope="col">Cache écrit</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(MODEL_PRICES).map(([model, p]) => (
            <tr key={model}>
              <td className={styles.mono}>
                {model}
                {p.long && (
                  <small>
                    {' '}
                    au-delà de {formatCompact(p.long.threshold)} tokens d’entrée :{' '}
                    <span className={styles.money}>
                      {`${usd(p.long.input)} / ${usd(p.long.output)} / ${usd(p.long.cacheRead)} / ${usd(p.long.cacheWrite)}`}
                    </span>
                  </small>
                )}
              </td>
              <td className={styles.money}>{usd(p.input)}</td>
              <td className={styles.money}>{usd(p.output)}</td>
              <td className={styles.money}>{usd(p.cacheRead)}</td>
              <td className={styles.money}>{usd(p.cacheWrite)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </footer>
  );
}

/** Page Consommation, ouverte au centre depuis la barre de titre ; « Retour » ramène à l'écran précédent. */
export function UsagePage() {
  const open = usePage((s) => s.usage);
  const report = useUsage((s) => s.report);
  const loading = useUsage((s) => s.loading);
  const error = useUsage((s) => s.error);
  const exportCsv = useUsage((s) => s.exportCsv);

  // Données fraîches à chaque ouverture.
  useEffect(() => {
    if (!open) return;
    void useUsage.getState().load();
    // Taux de change du jour, téléchargés en arrière-plan s'ils manquent (euro ou livre seulement).
    void useMoney.getState().load();
  }, [open]);

  if (!open) return null;
  const close = () => usePage.getState().closePages();
  const nothingYet = report !== null && report.firstEventAt === null;

  return (
    <section className={styles.page} aria-label="Consommation" data-testid="usage">
      <header className={styles.head}>
        <Button icon="back" onClick={close}>
          Retour
        </Button>
        <h2>Consommation</h2>
        {report && !nothingYet && <span className={styles.range}>{periodRange(report)}</span>}
        <span className={styles.spacer} />
        <Button icon="download" onClick={() => void exportCsv()} disabled={!report?.totals.requests}>
          Exporter en CSV
        </Button>
      </header>
      <div className={styles.scroll}>
        <div className={styles.inner} data-loading={loading && report ? '' : undefined} aria-busy={loading}>
          {error && <p className={styles.error}>Impossible de calculer la consommation : {error}</p>}
          {!report && !error && <p className={styles.loading}>Calcul de la consommation…</p>}
          {nothingYet && (
            <div className={styles.welcome}>
              <Icon name="chart" size={40} strokeWidth={1.5} />
              <h3>Aucune requête enregistrée pour l’instant</h3>
              <p>
                Chaque réponse d’un agent et chaque titre rédigé par l’IA apparaîtront ici : tokens, modèle,
                durée, équivalent API et limites du forfait.
              </p>
            </div>
          )}
          {report && !nothingYet && (
            <>
              <Filters report={report} />
              <Stats report={report} />
              <Card
                title="Tokens dans le temps"
                hint={`Par ${report.granularity === 'day' ? 'jour' : report.granularity === 'week' ? 'semaine' : 'mois'}`}
                testId="usage-timeline"
              >
                <Legend items={TOKEN_SERIES.map((s) => ({ label: s.label, color: s.color }))} />
                <TimelineChart buckets={report.timeline} granularity={report.granularity} />
              </Card>
              <div className={styles.pair}>
                <ModelCard report={report} />
                <Card title="Moments d’activité" hint="Requêtes par jour et par heure" testId="usage-heatmap">
                  <Heatmap heatmap={report.heatmap} />
                </Card>
              </div>
              <RankingCards report={report} />
              <div className={styles.pair}>
                <TopConversations report={report} />
                <Limits report={report} />
              </div>
              <Requests report={report} />
              <Notes />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
