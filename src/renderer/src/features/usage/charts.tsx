// Graphiques de la page Consommation, en SVG et HTML maison (aucune bibliothèque).
// Règles suivies : traits fins, barres de 24 px au plus arrondies côté données, écart de 2 px entre
// segments, légende toujours présente, texte jamais aux couleurs des séries, info-bulle au survol et au clavier.
import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { UsageBucket, UsageReport } from '../../../../shared/types';
import { useFormatMoney } from '../../stores/money';
import { WEEKDAYS, bucketLabel, formatCompact, formatInteger, formatShare, niceTicks } from './format';
import styles from './Usage.module.css';

/** Largeur disponible d'un conteneur, suivie au redimensionnement. */
function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export interface TipRow {
  color?: string;
  value: string;
  label: string;
  /** Montant (dans la monnaie choisie) : en vert. */
  money?: boolean;
}

/** Info-bulle : la valeur d'abord, le nom ensuite, avec un trait court de la couleur de la série. */
function Tooltip({
  x,
  y,
  width,
  title,
  rows,
}: {
  x: number;
  y: number;
  width: number;
  title: string;
  rows: TipRow[];
}) {
  const flip = x > width / 2;
  return (
    <div
      className={styles.tooltip}
      style={{ left: x, top: y, transform: flip ? 'translateX(calc(-100% - 14px))' : 'translateX(14px)' }}
      role="presentation"
    >
      <b className={styles.tooltipTitle}>{title}</b>
      {rows.map((row) => (
        <span key={row.label} className={styles.tooltipRow}>
          {row.color ? (
            <i className={styles.lineKey} style={{ background: row.color }} />
          ) : (
            <i className={styles.lineKeyEmpty} />
          )}
          <strong className={row.money ? styles.money : undefined}>{row.value}</strong>
          <span>{row.label}</span>
        </span>
      ))}
    </div>
  );
}

/** Légende : un échantillon de la forme du tracé (rectangle) et le nom, en couleur de texte. */
export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className={styles.legend}>
      {items.map((item) => (
        <li key={item.label}>
          <i className={styles.swatch} style={{ background: item.color }} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Courbe : colonnes empilées des tokens par jour, semaine ou mois
// ---------------------------------------------------------------------------

export const TOKEN_SERIES = [
  { key: 'inputTokens', label: 'Entrée hors cache', color: 'var(--chart-1)' },
  { key: 'cacheWriteTokens', label: 'Écrit dans le cache', color: 'var(--chart-2)' },
  { key: 'cacheReadTokens', label: 'Lu dans le cache', color: 'var(--chart-3)' },
  { key: 'outputTokens', label: 'Sortie', color: 'var(--chart-4)' },
] as const satisfies readonly { key: keyof UsageBucket; label: string; color: string }[];

const GAP = 2;
const total = (b: UsageBucket) => b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens + b.outputTokens;

/** Rectangle aux coins supérieurs arrondis (extrémité des données), carré sur la ligne de base. */
function roundedTop(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, w / 2, h));
  return `M${x},${y + h}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + h}Z`;
}

export function TimelineChart({
  buckets,
  granularity,
}: {
  buckets: UsageBucket[];
  granularity: UsageReport['granularity'];
}) {
  const formatCost = useFormatMoney();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const height = 250;
  const top = 22;
  const bottom = 28;
  const left = 48;
  const right = 4;
  const plotH = height - top - bottom;
  const plotW = Math.max(0, width - left - right);
  const totals = buckets.map(total);
  const max = Math.max(0, ...totals);
  const ticks = niceTicks(max);
  const yMax = ticks.at(-1) || 1;
  const slot = buckets.length ? plotW / buckets.length : 0;
  const barW = Math.max(2, Math.min(24, slot * 0.66));
  const scale = (v: number) => (v / yMax) * plotH;
  const base = top + plotH;
  const every = Math.max(1, Math.ceil(buckets.length / Math.max(1, Math.floor(plotW / 70))));
  const peak = max > 0 ? totals.indexOf(max) : -1;
  const unit = granularity === 'day' ? 'jour' : granularity === 'week' ? 'semaine' : 'mois';

  const move = (e: KeyboardEvent) => {
    if (!buckets.length) return;
    const current = active ?? buckets.length - 1;
    const next =
      e.key === 'ArrowLeft'
        ? Math.max(0, current - 1)
        : e.key === 'ArrowRight'
          ? Math.min(buckets.length - 1, current + 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? buckets.length - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };

  const activeBucket = active !== null ? buckets[active] : undefined;
  const tipRows = (b: UsageBucket): TipRow[] => [
    ...[...TOKEN_SERIES].reverse().map((s) => ({
      color: s.color,
      value: formatCompact(b[s.key]),
      label: s.label,
    })),
    { value: formatCompact(total(b)), label: 'tokens au total' },
    { value: formatInteger(b.requests), label: b.requests > 1 ? 'requêtes' : 'requête' },
    { value: formatCost(b.cost), label: 'équivalent API', money: true },
  ];

  return (
    <div className={styles.chartFrame} ref={ref}>
      {width > 0 && (
        <svg
          className={styles.svg}
          width={width}
          height={height}
          role="group"
          tabIndex={0}
          aria-label={`Tokens par ${unit}. Flèches gauche et droite : parcourir les ${unit}s.`}
          onKeyDown={move}
          onFocus={() => setActive((a) => a ?? (buckets.length ? buckets.length - 1 : null))}
          onBlur={() => setActive(null)}
          onPointerLeave={() => setActive(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              {t > 0 && (
                <line
                  className={styles.grid}
                  x1={left}
                  x2={width - right}
                  y1={base - scale(t)}
                  y2={base - scale(t)}
                />
              )}
              <text className={styles.tick} x={left - 8} y={base - scale(t) + 4} textAnchor="end">
                {formatCompact(t)}
              </text>
            </g>
          ))}
          {buckets.map((b, i) => {
            const x = left + slot * i + (slot - barW) / 2;
            let y = base;
            const parts = TOKEN_SERIES.filter((s) => b[s.key] > 0);
            return (
              <g key={b.start} opacity={active !== null && active !== i ? 0.45 : 1}>
                {parts.map((s, index) => {
                  const h = scale(b[s.key]);
                  const segmentTop = y - h;
                  const inner = index > 0 ? GAP : 0;
                  y = segmentTop;
                  const drawn = h - inner;
                  if (drawn <= 0) return null;
                  return index === parts.length - 1 ? (
                    <path key={s.key} d={roundedTop(x, segmentTop, barW, drawn, 4)} fill={s.color} />
                  ) : (
                    <rect key={s.key} x={x} y={segmentTop} width={barW} height={drawn} fill={s.color} />
                  );
                })}
              </g>
            );
          })}
          <line className={styles.axis} x1={left} x2={width - right} y1={base} y2={base} />
          {buckets.map((b, i) =>
            i % every === 0 ? (
              <text
                key={b.start}
                className={styles.tick}
                x={left + slot * (i + 0.5)}
                y={height - 8}
                textAnchor="middle"
              >
                {bucketLabel(b.start, granularity).short}
              </text>
            ) : null,
          )}
          {peak >= 0 && active === null && (
            <text
              className={styles.peak}
              x={Math.min(width - right - 20, Math.max(left + 20, left + slot * (peak + 0.5)))}
              y={base - scale(max) - 7}
              textAnchor="middle"
            >
              {formatCompact(max)}
            </text>
          )}
          {buckets.map((b, i) => (
            <rect
              key={b.start}
              className={styles.hit}
              x={left + slot * i}
              y={top - 10}
              width={slot}
              height={plotH + 10}
              onPointerEnter={() => setActive(i)}
            />
          ))}
        </svg>
      )}
      {activeBucket && active !== null && (
        <Tooltip
          x={left + slot * (active + 0.5)}
          y={top}
          width={width}
          title={bucketLabel(activeBucket.start, granularity).long}
          rows={tipRows(activeBucket)}
        />
      )}
      <p className={styles.srOnly} aria-live="polite">
        {activeBucket
          ? `${bucketLabel(activeBucket.start, granularity).long} : ${formatInteger(total(activeBucket))} tokens, ${activeBucket.requests} requêtes, ${formatCost(activeBucket.cost)}.`
          : ''}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Anneau : répartition des tokens par modèle
// ---------------------------------------------------------------------------

export interface DonutSlice {
  key: string;
  label: string;
  detail: string | null;
  color: string;
  value: number;
  cost: number;
  requests: number;
}

function sector(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const p = (r: number, a: number) => `${cx + r * Math.sin(a)},${cy - r * Math.cos(a)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)}A${r1},${r1} 0 ${large} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${large} 0 ${p(r0, a0)}Z`;
}

export function Donut({ slices, unit = 'tokens' }: { slices: DonutSlice[]; unit?: string }) {
  const formatCost = useFormatMoney();
  const [active, setActive] = useState<number | null>(null);
  const size = 176;
  const c = size / 2;
  const outer = 84;
  const inner = 62;
  const sum = slices.reduce((n, s) => n + s.value, 0);
  const gapAngle = GAP / ((outer + inner) / 2);
  let angle = 0;
  const shown = active !== null ? slices[active] : undefined;

  return (
    <div className={styles.donut}>
      <svg
        width={size}
        height={size}
        role="img"
        aria-label="Répartition des tokens par modèle"
        className={styles.donutSvg}
      >
        {slices.length === 1 && sum > 0 ? (
          <circle
            cx={c}
            cy={c}
            r={(outer + inner) / 2}
            fill="none"
            stroke={slices[0]!.color}
            strokeWidth={outer - inner}
          />
        ) : (
          slices.map((s, i) => {
            const span = sum > 0 ? (s.value / sum) * Math.PI * 2 : 0;
            const a0 = angle;
            angle += span;
            if (span <= gapAngle) return null;
            return (
              <path
                key={s.key}
                d={sector(c, c, inner, outer, a0 + gapAngle / 2, a0 + span - gapAngle / 2)}
                fill={s.color}
                opacity={active !== null && active !== i ? 0.4 : 1}
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
              />
            );
          })
        )}
        <text x={c} y={c - 2} textAnchor="middle" className={styles.donutValue}>
          {formatCompact(shown ? shown.value : sum)}
        </text>
        <text x={c} y={c + 18} textAnchor="middle" className={styles.donutLabel}>
          {shown ? formatShare(shown.value, sum) : unit}
        </text>
      </svg>
      <ul className={styles.donutLegend}>
        {slices.map((s, i) => (
          <li
            key={s.key}
            className={active === i ? styles.legendActive : undefined}
            onPointerEnter={() => setActive(i)}
            onPointerLeave={() => setActive(null)}
          >
            <i className={styles.swatch} style={{ background: s.color }} />
            <span className={styles.legendName}>
              {s.label}
              {s.detail && <small>{s.detail}</small>}
            </span>
            <span className={styles.num}>{formatCompact(s.value)}</span>
            <span className={styles.numMuted}>{formatShare(s.value, sum)}</span>
            <span className={styles.money}>{formatCost(s.cost)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Classements : une ligne par projet, agent, type ou moteur (nom, barre, valeurs)
// ---------------------------------------------------------------------------

export interface MeterItem {
  key: string;
  label: string;
  detail?: string | null;
  color: string;
  icon?: ReactNode;
  value: number;
  meta: ReactNode;
  deleted?: boolean;
}

export function MeterList({ items, total: whole }: { items: MeterItem[]; total: number }) {
  const max = Math.max(0, ...items.map((i) => i.value));
  return (
    <ul className={styles.meters}>
      {items.map((item) => (
        <li key={item.key} className={styles.meter}>
          <span className={styles.meterName}>
            {item.icon ?? <i className={styles.dot} style={{ background: item.color }} />}
            <span>
              <b>{item.label}</b>
              {item.deleted && <em className={styles.deleted}>supprimé</em>}
              {item.detail && <small>{item.detail}</small>}
            </span>
          </span>
          <span className={styles.meterValue}>
            <strong className={styles.num}>{formatCompact(item.value)}</strong>
            <span className={styles.numMuted}>{formatShare(item.value, whole)}</span>
          </span>
          <span className={styles.track} aria-hidden="true">
            <span
              className={styles.fill}
              style={{
                width: `${max > 0 ? Math.max(1.5, (item.value / max) * 100) : 0}%`,
                background: item.color,
              }}
            />
          </span>
          <span className={styles.meterMeta}>{item.meta}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Carte de chaleur : requêtes par jour de la semaine et par heure (une seule teinte, du clair au foncé)
// ---------------------------------------------------------------------------

const HEAT_STEPS = [30, 48, 66, 84, 100];

function heatColor(value: number, max: number): string {
  if (value <= 0 || max <= 0) return 'var(--surface)';
  const step = Math.min(HEAT_STEPS.length - 1, Math.floor((value / max) * HEAT_STEPS.length - 1e-9));
  return `color-mix(in oklab, var(--chart-1) ${HEAT_STEPS[Math.max(0, step)]}%, var(--panel))`;
}

export function Heatmap({ heatmap }: { heatmap: UsageReport['heatmap'] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ day: number; hour: number; x: number; y: number } | null>(null);
  const max = Math.max(0, ...heatmap.requests.flat());
  return (
    <div className={styles.heatFrame} ref={ref} onPointerLeave={() => setHover(null)}>
      <div className={styles.heat} role="img" aria-label="Requêtes par jour de la semaine et par heure">
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className={styles.heatHour}>
            {h % 3 === 0 ? `${h} h` : ''}
          </span>
        ))}
        {heatmap.requests.map((row, day) => (
          <div key={day} className={styles.heatRow}>
            <span className={styles.heatDay}>{WEEKDAYS[day]!.slice(0, 3)}.</span>
            {row.map((value, hour) => (
              <span
                key={hour}
                className={styles.heatCell}
                style={{ background: heatColor(value, max) } as CSSProperties}
                data-active={hover?.day === day && hover.hour === hour ? '' : undefined}
                onPointerEnter={(e) => {
                  const frame = ref.current?.getBoundingClientRect();
                  const cell = e.currentTarget.getBoundingClientRect();
                  if (frame)
                    setHover({
                      day,
                      hour,
                      x: cell.left - frame.left + cell.width / 2,
                      y: cell.top - frame.top,
                    });
                }}
              />
            ))}
          </div>
        ))}
      </div>
      <div className={styles.heatLegend}>
        <span>Moins</span>
        <i style={{ background: 'var(--surface)' }} />
        {HEAT_STEPS.map((p) => (
          <i key={p} style={{ background: `color-mix(in oklab, var(--chart-1) ${p}%, var(--panel))` }} />
        ))}
        <span>Plus</span>
        <span className={styles.heatMax}>
          {max > 0 ? `jusqu’à ${formatInteger(max)} requête${max > 1 ? 's' : ''} par créneau` : ''}
        </span>
      </div>
      {hover && (
        <Tooltip
          x={hover.x}
          y={hover.y}
          width={width}
          title={`${WEEKDAYS[hover.day]}, ${hover.hour} h – ${hover.hour + 1} h`}
          rows={[
            {
              value: formatInteger(heatmap.requests[hover.day]![hover.hour]!),
              label: heatmap.requests[hover.day]![hover.hour]! > 1 ? 'requêtes' : 'requête',
            },
            { value: formatCompact(heatmap.tokens[hover.day]![hover.hour]!), label: 'tokens' },
          ]}
        />
      )}
    </div>
  );
}
