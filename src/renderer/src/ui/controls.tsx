// Contrôles de formulaire Nucléus (style de la maquette validée).
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  COLOR_KEYS,
  PALETTE,
  PROJECT_ICONS,
  PROJECT_ICON_LABELS,
  type ColorKey,
  type ProjectIcon,
} from '../../../shared/catalog';
import { Icon, type IconName } from './Icon';
import styles from './controls.module.css';

export { styles as controlStyles };

type Variant = 'primary' | 'ghost' | 'danger' | 'quietDanger';

export function Button({
  variant = 'ghost',
  icon,
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: IconName }) {
  return (
    <button type="button" className={`${styles.btn} ${styles[variant]} ${className ?? ''}`} {...props}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className={styles.field}>
      {htmlFor ? (
        <label className={styles.label} htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span className={styles.label}>{label}</span>
      )}
      {children}
      {error && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** Délai avant l'enregistrement automatique d'une saisie. */
export const SAVE_DELAY_MS = 450;

interface AutoFieldProps {
  id: string;
  label: string;
  value: string;
  onSave: (value: string) => void;
  /** Renvoie un message si la saisie est invalide : elle n'est alors pas enregistrée. */
  validate?: (value: string) => string | null;
  multiline?: boolean;
  rows?: number;
  mono?: boolean;
  type?: 'text' | 'number';
  placeholder?: string;
  maxLength?: number;
  hint?: ReactNode;
}

/**
 * Champ texte à enregistrement automatique : la saisie est enregistrée après une courte pause,
 * en quittant le champ, ou quand le panneau change de sélection. Une saisie invalide est
 * signalée puis abandonnée en quittant le champ.
 */
export function AutoField({
  id,
  label,
  value,
  onSave,
  validate,
  multiline,
  rows = 3,
  mono,
  type = 'text',
  placeholder,
  maxLength,
  hint,
}: AutoFieldProps) {
  // null : on affiche la valeur enregistrée ; sinon la saisie en cours.
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<string | null>(null);
  const latest = useRef({ onSave, value });
  useLayoutEffect(() => {
    latest.current = { onSave, value };
  });

  const error = draft !== null && validate ? validate(draft) : null;

  const flush = () => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    if (next !== null && next !== latest.current.value) latest.current.onSave(next);
  };

  // Changement de sélection ou fermeture du panneau : la saisie en attente est enregistrée.
  useEffect(() => {
    const t = timer;
    const p = pending;
    const l = latest;
    return () => {
      window.clearTimeout(t.current);
      if (p.current !== null && p.current !== l.current.value) l.current.onSave(p.current);
    };
  }, []);

  const onChange = (next: string) => {
    setDraft(next);
    window.clearTimeout(timer.current);
    if (validate?.(next)) {
      pending.current = null;
      return;
    }
    pending.current = next;
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
  };

  const onBlur = () => {
    flush();
    setDraft(null);
  };

  const common = {
    id,
    value: draft ?? value,
    placeholder,
    maxLength,
    'aria-invalid': error ? true : undefined,
    onBlur,
    spellCheck: !mono,
  };

  return (
    <Field label={label} htmlFor={id} error={error}>
      {multiline ? (
        <textarea
          {...common}
          rows={rows}
          className={`${styles.textarea} ${mono ? styles.mono : ''}`}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          {...common}
          type={type}
          inputMode={type === 'number' ? 'numeric' : undefined}
          className={`${styles.input} ${mono ? styles.mono : ''}`}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {hint && <span className={styles.hint}>{hint}</span>}
    </Field>
  );
}

export function Swatches({ value, onChange }: { value: ColorKey; onChange: (color: ColorKey) => void }) {
  return (
    <div className={styles.swatches} role="group" aria-label="Couleur">
      {COLOR_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          className={styles.swatch}
          style={{ '--c': PALETTE[key].hex } as CSSProperties}
          aria-label={`Couleur ${PALETTE[key].label}`}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
        />
      ))}
    </div>
  );
}

/** Choix d'une icône ; par défaut, les icônes de projet. */
export function IconPicker<T extends IconName = ProjectIcon>({
  value,
  onChange,
  icons = PROJECT_ICONS as readonly IconName[] as readonly T[],
  labels = PROJECT_ICON_LABELS,
  className,
}: {
  value: T;
  onChange: (icon: T) => void;
  icons?: readonly T[];
  labels?: Partial<Record<string, string>>;
  className?: string;
}) {
  return (
    <div className={`${styles.icons} ${className ?? ''}`} role="group" aria-label="Icône">
      {icons.map((icon) => (
        <button
          key={icon}
          type="button"
          className={styles.iconPick}
          aria-label={`Icône ${labels[icon] ?? icon}`}
          aria-pressed={value === icon}
          onClick={() => onChange(icon)}
        >
          <Icon name={icon} size={18} />
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className={styles.seg} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  label,
  description,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={styles.switchRow} data-disabled={disabled || undefined}>
      <span className={styles.switchText}>
        <b>{label}</b>
        <span>{description}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className={styles.switch}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  color,
}: {
  label: string;
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  color: string;
}) {
  return (
    <div className={styles.tabs} role="tablist" aria-label={label} style={{ '--ci': color } as CSSProperties}>
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          className={styles.tab}
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
