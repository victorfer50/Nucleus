import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import {
  COLOR_KEYS,
  LIMITS,
  PROJECT_ICONS,
  type ColorKey,
  type ProjectIcon,
} from '../../../../shared/catalog';
import {
  PROJECT_FOLDER_NAME_MAX,
  projectFolderNameProblem,
  projectFolderSlug,
} from '../../../../shared/projectFolder';
import { repositoryNameFrom, type GitHost, type RepositoryRequest } from '../../../../shared/gitHosting';
import type { ProjectFolderPlan, ProjectsRootInfo } from '../../../../shared/types';
import { errorMessage } from '../../lib/errors';
import { typeLookup } from '../../lib/agentTypes';
import { swatch, typeSwatch } from '../../lib/colors';
import { useDialogs, type DialogRequest } from '../../stores/dialogs';
import { useGitHosts } from '../../stores/gitHosts';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { Button, Field, IconPicker, Swatches, Switch, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { AgentDesignDialog } from '../agents/AgentDesignDialog';
import { RepositoryFields, repositoryRequestProblem } from '../git/RepositoryFields';
import styles from './Dialogs.module.css';

/** Affiche la fenêtre de dialogue demandée (une seule à la fois). */
export function Dialogs() {
  const dialog = useDialogs((s) => s.dialog);
  const close = useDialogs((s) => s.close);
  if (!dialog) return null;
  // Une proposition de l'IA demande du temps et consomme : seuls ses boutons ferment la fenêtre.
  const design = dialog.kind === 'agent-design';
  return (
    <Modal onClose={close} wide={design} dismissible={!design}>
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
    case 'agent-design':
      return <AgentDesignDialog projectId={dialog.projectId} parentId={dialog.parentId} close={close} />;
    case 'confirm':
      return <ConfirmDialog {...dialog} close={close} />;
  }
}

/** Fenêtre modale native : focus piégé, Échap pour fermer, fond cliquable (sauf `dismissible: false`). */
function Modal({
  onClose,
  children,
  wide = false,
  dismissible = true,
}: {
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  dismissible?: boolean;
}) {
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
      className={`${styles.modal} ${wide ? styles.wide : ''}`}
      aria-labelledby="dialog-title"
      onClose={onClose}
      onCancel={(e) => {
        if (!dismissible) e.preventDefault();
      }}
      onClick={(e) => {
        // Un clic sur le fond (hors du contenu) ferme la fenêtre.
        if (dismissible && e.target === ref.current) ref.current.close();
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
  const folder = useNewProjectFolder(name);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy || (folder.on && (folder.problem || folder.repositoryProblem))) return;
    setBusy(true);
    const folderName = folder.on ? await folder.finalName() : null;
    const created = await createProject(
      {
        name: name.trim(),
        description: description.trim(),
        color,
        icon,
        folder: folderName === null ? null : { name: folderName },
      },
      { git: folderName !== null && folder.git ? folder.finalRepository(folderName) : null },
    );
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
      <FolderFields folder={folder} />
      <footer className={styles.actions}>
        <Button onClick={close}>Annuler</Button>
        <Button
          type="submit"
          variant="primary"
          disabled={!name.trim() || busy || (folder.on && !!(folder.problem || folder.repositoryProblem))}
        >
          Créer le projet
        </Button>
      </footer>
    </form>
  );
}

/** Dossier d'un nouveau projet : nom proposé d'après le projet (modifiable), chemin prévu, dépôt Git. */
function useNewProjectFolder(projectName: string) {
  const [on, setOn] = useState(true);
  const [git, setGit] = useState(false);
  const accounts = useGitHosts((s) => s.accounts);
  // null = premier compte relié (sinon local) ; nom null = proposé d'après le nom du dossier.
  const [repoHost, setRepoHost] = useState<GitHost | 'local' | null>(null);
  const [repoName, setRepoName] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<RepositoryRequest['visibility']>('private');
  // null = nom proposé d'après le nom du projet ; sinon, le nom saisi.
  const [typed, setTyped] = useState<string | null>(null);
  const [root, setRoot] = useState<ProjectsRootInfo | null>(null);
  const [plan, setPlan] = useState<{ key: string; value: ProjectFolderPlan } | null>(null);
  const key = JSON.stringify([projectName.trim(), typed]);

  useEffect(() => {
    void window.nucleus.projects.root().then(setRoot, () => setRoot(null));
    if (useGitHosts.getState().accounts === null) void useGitHosts.getState().load();
  }, []);

  // Chemin prévu et dossier déjà existant : vérifiés par le processus principal, après une pause dans la frappe.
  useEffect(() => {
    if (!on) return;
    let live = true;
    const timer = window.setTimeout(() => {
      window.nucleus.projects.planFolder(projectName.trim(), typed).then(
        (value) => live && setPlan({ key, value }),
        () => live && setPlan(null),
      );
    }, 180);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [on, projectName, typed, key]);

  const current = plan?.key === key ? plan.value : null;
  const name = typed ?? current?.name ?? projectFolderSlug(projectName);
  const separator = root?.path.includes('/') && !root.path.includes('\\') ? '/' : '\\';
  const path = current?.path ?? (root ? root.path.replace(/[\\/]+$/, '') + separator + name : '');
  const problem = (typed !== null ? projectFolderNameProblem(typed) : null) ?? current?.problem ?? null;
  const gitAvailable = root?.gitAvailable ?? false;
  const linked = accounts ?? [];
  const host =
    repoHost === 'local' || linked.some((a) => a.kind === repoHost)
      ? (repoHost ?? 'local')
      : (linked[0]?.kind ?? 'local');
  const repository: RepositoryRequest = { host, name: repoName ?? repositoryNameFrom(name), visibility };

  return {
    on,
    setOn,
    git: git && gitAvailable,
    setGit,
    gitAvailable,
    accounts: linked,
    repository,
    setRepository: (next: RepositoryRequest) => {
      setRepoHost(next.host);
      if (next.name !== repository.name) setRepoName(next.name);
      setVisibility(next.visibility);
    },
    repositoryProblem: git && gitAvailable ? repositoryRequestProblem(repository) : null,
    /** Dépôt demandé à la création : le nom proposé suit le nom final du dossier. */
    finalRepository: (folderName: string): RepositoryRequest => ({
      ...repository,
      name: repoName ?? repositoryNameFrom(folderName),
    }),
    name,
    setName: setTyped,
    path,
    problem,
    /** Nom retenu à la création : le nom proposé est recalculé, un dossier a pu apparaître entre-temps. */
    finalName: async () => {
      if (typed !== null) return typed;
      const fresh = await window.nucleus.projects.planFolder(projectName.trim(), null).catch(() => null);
      return fresh?.name ?? name;
    },
  };
}

function FolderFields({ folder }: { folder: ReturnType<typeof useNewProjectFolder> }) {
  return (
    <div className={styles.folderBox}>
      <Switch
        label="Créer un dossier pour ce projet"
        description="À l’emplacement choisi dans Réglages › Général."
        checked={folder.on}
        onChange={folder.setOn}
      />
      {folder.on && (
        <>
          <Field label="Nom du dossier" htmlFor="dialog-folder" error={folder.problem}>
            <input
              id="dialog-folder"
              className={`${controlStyles.input} ${styles.mono}`}
              value={folder.name}
              maxLength={PROJECT_FOLDER_NAME_MAX}
              spellCheck={false}
              onChange={(e) => folder.setName(e.target.value)}
            />
          </Field>
          {folder.path && (
            <p className={styles.folderPath} data-testid="folder-preview" title={folder.path}>
              {folder.path}
            </p>
          )}
          <Switch
            label="Initialiser un dépôt Git"
            description={
              !folder.gitAvailable
                ? 'Git n’est pas installé sur ce poste.'
                : folder.accounts.length
                  ? 'Sur votre compte GitHub ou GitLab relié, ou local seulement.'
                  : 'Lance « git init » dans le dossier : sans commit ni dépôt distant.'
            }
            checked={folder.git}
            disabled={!folder.gitAvailable}
            onChange={folder.setGit}
          />
          {folder.git && folder.accounts.length > 0 && (
            <div className={styles.repositoryBox}>
              <RepositoryFields
                idPrefix="dialog"
                accounts={folder.accounts}
                allowLocal
                value={folder.repository}
                onChange={folder.setRepository}
              />
            </div>
          )}
        </>
      )}
    </div>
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
  const types = data?.agentTypes ?? [];
  // Un sous-agent prend par défaut le type de son parent ; sinon, le premier type de la liste.
  const [kind, setKind] = useState(() => parentAgent?.kind ?? types[0]?.id ?? '');
  const type = typeLookup(types)(kind);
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
          style={{ '--ci': typeSwatch(type, theme).ink } as CSSProperties}
        >
          <Icon name={type.icon} size={22} strokeWidth={2} />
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
          onChange={(e) => setKind(e.target.value)}
        >
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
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
