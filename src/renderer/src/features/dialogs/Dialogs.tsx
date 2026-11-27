import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import {
  AGENT_KINDS,
  AGENT_KIND_KEYS,
  COLOR_KEYS,
  LIMITS,
  PROJECT_ICONS,
  type AgentKind,
  type ColorKey,
  type ProjectIcon,
} from '../../../../shared/catalog';
import { errorMessage } from '../../lib/errors';
import { kindSwatch, swatch } from '../../lib/colors';
import { useDialogs, type DialogRequest } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { Button, Field, IconPicker, Swatches, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import styles from './Dialogs.module.css';
import { SettingsDialog } from './SettingsDialog';

/** Affiche la fenêtre de dialogue demandée (une seule à la fois). */
export function Dialogs() {
  const dialog = useDialogs((s) => s.dialog);
  const close = useDialogs((s) => s.close);
  if (!dialog) return null;
  return (
    <Modal onClose={close}>
      <DialogBody dialog={dialog} close={close} />
    </Modal>
  );
}

function DialogBody({ dialog, close }: { dialog: DialogRequest; close: () => void }) {
  switch (dialog.kind) {
    case 'project':
      return <ProjectDialog close={close} />;
    case 'agent':
      return <AgentDialog projectId={dialog.projectId} parentId={dialog.parentId} close={close} />;
    case 'confirm':
      return <ConfirmDialog {...dialog} close={close} />;
    case 'settings':
      return <SettingsDialog close={close} />;
  }
}

/** Fenêtre modale native : focus piégé, Échap pour fermer, fond cliquable. */
function Modal({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Pas de close() au nettoyage : en développement, React monte chaque composant deux fois (StrictMode),
  // et fermer ici déclencherait onClose, donc la disparition immédiate de la fenêtre. Quand la fenêtre
  // quitte vraiment la page, retirer l'élément suffit à la faire disparaître.
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={styles.modal}
      aria-labelledby="dialog-title"
      onClose={onClose}
      onClick={(e) => {
        // Un clic sur le fond (hors du contenu) ferme la fenêtre.
        if (e.target === ref.current) ref.current.close();
      }}
    >
      <div className={styles.content}>{children}</div>
    </dialog>
  );
}

function ProjectDialog({ close }: { close: () => void }) {
  const projects = useSpace((s) => s.data?.projects ?? []);
  const createProject = useSpace((s) => s.createProject);
  const theme = useTheme((s) => s.theme);
  // Première couleur et première icône encore libres, pour distinguer le nouveau projet.
  const [color, setColor] = useState<ColorKey>(
    () => COLOR_KEYS.find((c) => !projects.some((p) => p.color === c)) ?? COLOR_KEYS[0]!,
  );
  const [icon, setIcon] = useState<ProjectIcon>(
    () => PROJECT_ICONS.find((i) => !projects.some((p) => p.icon === i)) ?? PROJECT_ICONS[0],
  );
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const colors = swatch(color, theme);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    const created = await createProject({ name: name.trim(), description: description.trim(), color, icon });
    setBusy(false);
    if (created) close();
  };

  return (
    <form onSubmit={(e) => void submit(e)}>
      <header className={styles.head}>
        <span
          className={`${styles.disc} ${styles.solid}`}
          style={{ '--c': colors.fill, '--on': colors.on } as CSSProperties}
        >
          <Icon name={icon} size={22} strokeWidth={2} />
        </span>
        <div>
          <h2 id="dialog-title">Nouveau projet</h2>
          <p className={styles.sub}>Il apparaîtra en orbite autour du noyau.</p>
        </div>
      </header>
      <Field label="Nom" htmlFor="dialog-name">
        <input
          id="dialog-name"
          className={controlStyles.input}
          value={name}
          maxLength={LIMITS.name}
          placeholder="Ex. Projet Epsilon"
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Description" htmlFor="dialog-description">
        <textarea
          id="dialog-description"
          className={controlStyles.textarea}
          rows={2}
          value={description}
          maxLength={LIMITS.description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      <Field label="Couleur">
        <Swatches value={color} onChange={setColor} />
      </Field>
      <Field label="Icône">
        <IconPicker value={icon} onChange={setIcon} />
      </Field>
      <footer className={styles.actions}>
        <Button onClick={close}>Annuler</Button>
        <Button type="submit" variant="primary" disabled={!name.trim() || busy}>
          Créer le projet
        </Button>
      </footer>
    </form>
  );
}

function AgentDialog({
  projectId,
  parentId,
  close,
}: {
  projectId: string;
  parentId: string | null;
  close: () => void;
}) {
  const data = useSpace((s) => s.data);
  const createAgent = useSpace((s) => s.createAgent);
  const theme = useTheme((s) => s.theme);
  const parentAgent = parentId ? data?.agents.find((a) => a.id === parentId) : undefined;
  const parentName = parentAgent?.name ?? data?.projects.find((p) => p.id === projectId)?.name ?? '';
  // Un sous-agent prend par défaut le type de son parent.
  const [kind, setKind] = useState<AgentKind>(parentAgent?.kind ?? 'dev');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const isSub = parentId !== null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    const created = await createAgent({ projectId, parentId, name: name.trim(), role: role.trim(), kind });
    setBusy(false);
    if (created) close();
  };

  return (
    <form onSubmit={(e) => void submit(e)}>
      <header className={styles.head}>
        <span
          className={`${styles.disc} ${styles.ring}`}
          style={{ '--ci': kindSwatch(kind, theme).ink } as CSSProperties}
        >
          <Icon name={AGENT_KINDS[kind].icon} size={22} strokeWidth={2} />
        </span>
        <div>
          <h2 id="dialog-title">{isSub ? 'Nouveau sous-agent' : 'Nouvel agent'}</h2>
          <p className={styles.sub}>Rattaché à {parentName}</p>
        </div>
      </header>
      <Field label="Nom" htmlFor="dialog-name">
        <input
          id="dialog-name"
          className={controlStyles.input}
          value={name}
          maxLength={LIMITS.name}
          placeholder="Ex. Migration TypeScript"
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Type" htmlFor="dialog-kind">
        <select
          id="dialog-kind"
          className={controlStyles.select}
          value={kind}
          onChange={(e) => setKind(e.target.value as AgentKind)}
        >
          {AGENT_KIND_KEYS.map((k) => (
            <option key={k} value={k}>
              {AGENT_KINDS[k].label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Rôle" htmlFor="dialog-role">
        <input
          id="dialog-role"
          className={controlStyles.input}
          value={role}
          maxLength={LIMITS.role}
          placeholder="Ce que fait cet agent, en une phrase"
          onChange={(e) => setRole(e.target.value)}
        />
      </Field>
      <p className={styles.note}>
        {isSub
          ? 'Il hérite du modèle et des réglages de son parent ; vous pourrez les changer ensuite.'
          : 'Il reçoit le modèle et les réglages par défaut ; vous pourrez les changer ensuite.'}
      </p>
      <footer className={styles.actions}>
        <Button onClick={close}>Annuler</Button>
        <Button type="submit" variant="primary" disabled={!name.trim() || busy}>
          {isSub ? 'Créer le sous-agent' : 'Créer l’agent'}
        </Button>
      </footer>
    </form>
  );
}

function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  close,
}: Extract<DialogRequest, { kind: 'confirm' }> & { close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      close();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <>
      <h2 id="dialog-title">{title}</h2>
      <p className={styles.body}>{body}</p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <footer className={styles.actions}>
        <Button onClick={close} autoFocus>
          Annuler
        </Button>
        <Button variant="danger" onClick={() => void confirm()} disabled={busy}>
          {confirmLabel}
        </Button>
      </footer>
    </>
  );
}
