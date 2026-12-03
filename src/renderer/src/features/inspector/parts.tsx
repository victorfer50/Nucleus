// Éléments communs des fiches de l'inspecteur.
import type { ReactNode } from 'react';
import { useTypeOf } from '../../lib/agentTypes';
import { typeSwatch } from '../../lib/colors';
import { useTheme } from '../../stores/theme';
import { Icon } from '../../ui/Icon';
import { descendantsOf, type TreeIndex } from '../space/tree';
import styles from './Inspector.module.css';

export const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`;
}

export const requiredName = (value: string) => (value.trim() ? null : 'Le nom est obligatoire.');

export function Section({
  title,
  action,
  children,
  flush,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  /** Sans bordure supérieure (premier bloc sous les onglets). */
  flush?: boolean;
}) {
  return (
    <section className={`${styles.section} ${flush ? styles.flush : ''}`}>
      {title && (
        <h3 className={styles.sectionTitle}>
          {title}
          {action}
        </h3>
      )}
      {children}
    </section>
  );
}

/** Petit bouton « Ajouter » dans un titre de section. */
export function MiniAdd({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className={styles.miniAdd} onClick={onClick} aria-label={label} title={label}>
      <Icon name="plus" size={14} />
      Ajouter
    </button>
  );
}

/** Ajouts d'une rubrique d'agents : avec l'IA (proposition à relire) ou à la main. */
export function AgentAdds({
  aiLabel,
  addLabel,
  onAi,
  onAdd,
}: {
  aiLabel: string;
  addLabel: string;
  onAi: () => void;
  onAdd: () => void;
}) {
  return (
    <span className={styles.sectionActions}>
      <button
        type="button"
        className={`${styles.miniAdd} ${styles.miniAi}`}
        onClick={onAi}
        aria-label={aiLabel}
        title={aiLabel}
      >
        <Icon name="spark" size={14} />
        IA
      </button>
      <MiniAdd label={addLabel} onClick={onAdd} />
    </span>
  );
}

export function AgentRow({ tree, id, onClick }: { tree: TreeIndex; id: string; onClick: () => void }) {
  const theme = useTheme((s) => s.theme);
  const typeOf = useTypeOf();
  const node = tree.nodes.get(id);
  if (!node || node.kind !== 'agent') return null;
  const sub = descendantsOf(tree, id).length;
  const type = typeOf(node.agent.kind);
  return (
    <Row
      dot={<span className={styles.ringDot} style={{ borderColor: typeSwatch(type, theme).ink }} />}
      title={node.agent.name}
      meta={
        type.name +
        (sub ? ` · ${plural(sub, 'sous-agent', 'sous-agents')}` : '') +
        (node.agent.status === 'paused' ? ' · en pause' : '')
      }
      onClick={onClick}
    />
  );
}

export function Row({
  dot,
  title,
  meta,
  onClick,
}: {
  dot: ReactNode;
  title: string;
  meta: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className={styles.row} onClick={onClick}>
      {dot}
      <span className={styles.rowMain}>
        <span className={styles.rowTitle}>{title}</span>
        <span className={styles.rowMeta}>{meta}</span>
      </span>
      <Icon name="chevron" size={15} className={styles.rowChevron} />
    </button>
  );
}

export function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className={styles.stat}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export function Actions({ children }: { children: ReactNode }) {
  return <div className={styles.actions}>{children}</div>;
}
