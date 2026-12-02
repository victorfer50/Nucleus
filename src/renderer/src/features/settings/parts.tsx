import type { ReactNode } from 'react';
import styles from './Settings.module.css';

/** Groupe de réglages : un titre, puis une carte de lignes. */
export function Section({
  title,
  children,
  danger,
}: {
  title: string;
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <section className={styles.section} aria-label={title}>
      <h4 className={styles.sectionTitle}>{title}</h4>
      <div className={`${styles.card} ${danger ? styles.danger : ''}`}>{children}</div>
    </section>
  );
}

/** Ligne de réglage : intitulé et explication à gauche, commande à droite. */
export function Row({
  label,
  description,
  htmlFor,
  children,
}: {
  label: string;
  description?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.row}>
      <div className={styles.rowText}>
        {htmlFor ? (
          <label htmlFor={htmlFor}>
            <b>{label}</b>
          </label>
        ) : (
          <b>{label}</b>
        )}
        {description && <span>{description}</span>}
      </div>
      <div className={styles.control}>{children}</div>
    </div>
  );
}
