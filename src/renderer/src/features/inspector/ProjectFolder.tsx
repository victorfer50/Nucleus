// Section « Dossier » de la fiche d'un projet : son dossier sur le disque, pour y ranger son code ou un dépôt Git.
// Nucléus ouvre, crée ou relie un dossier ; il ne le supprime, ne le déplace ni ne le renomme jamais.
import { useEffect, useState, type FormEvent } from 'react';
import {
  GIT_HOST_NAMES,
  GIT_SERVICE_NAMES,
  type GitHostAccount,
  type RepositoryRequest,
} from '../../../../shared/gitHosting';
import type { FolderRepository, Project, ProjectFolderInfo } from '../../../../shared/types';
import { errorMessage } from '../../lib/errors';
import { useGitHosts } from '../../stores/gitHosts';
import { useSpace } from '../../stores/space';
import { useToast } from '../../stores/toast';
import { Button } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import {
  defaultRepositoryRequest,
  RepositoryFields,
  repositoryRequestProblem,
} from '../git/RepositoryFields';
import { GitHostMark } from '../integrations/GitHostMark';
import styles from './Inspector.module.css';
import { Section } from './parts';

const LOCAL_REPOSITORY: RepositoryRequest = { host: 'local', name: '', visibility: 'private' };

const folderNameOf = (path: string) =>
  path
    .split(/[\\/]+/)
    .filter(Boolean)
    .pop() ?? '';

/** Message de réussite : dépôt créé sur GitHub / GitLab, ou dépôt local. */
function initializedMessage(request: RepositoryRequest, info: ProjectFolderInfo): string {
  if (request.host === 'local') return 'Dépôt Git initialisé';
  const service = GIT_HOST_NAMES[request.host];
  const remote = info.repositories.find((r) => r.path === '')?.remote;
  return remote
    ? `Dépôt ${remote.path} créé sur ${service} et relié au dossier`
    : `Dépôt créé sur ${service}`;
}

export function ProjectFolder({ project }: { project: Project }) {
  const replaceProject = useSpace((s) => s.replaceProject);
  const { id, name, folderPath } = project;
  const [info, setInfo] = useState<ProjectFolderInfo | null>(null);
  const [check, setCheck] = useState(0);
  const [busy, setBusy] = useState(false);
  // Choix du dépôt ouvert pour ce projet : création (« Initialiser Git ») ou publication d'un dépôt local.
  const [opened, setOpened] = useState<{ projectId: string; mode: 'init' | 'publish' } | null>(null);
  const form = opened?.projectId === id ? opened.mode : null;
  const setForm = (mode: 'init' | 'publish' | null) => setOpened(mode && { projectId: id, mode });
  const accounts = useGitHosts((s) => s.accounts);

  useEffect(() => {
    if (useGitHosts.getState().accounts === null) void useGitHosts.getState().load();
  }, []);

  // État du dossier, revérifié au retour dans la fenêtre : il a pu être déplacé ou supprimé entre-temps.
  useEffect(() => {
    let live = true;
    window.nucleus.projects.folderInfo(id).then(
      (next) => live && setInfo(next),
      () => live && setInfo(null),
    );
    return () => {
      live = false;
    };
  }, [id, folderPath, check]);

  useEffect(() => {
    const recheck = () => setCheck((n) => n + 1);
    window.addEventListener('focus', recheck);
    return () => window.removeEventListener('focus', recheck);
  }, []);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      useToast.getState().error(errorMessage(e));
    } finally {
      setBusy(false);
      setCheck((n) => n + 1);
    }
  };

  const api = window.nucleus.projects;
  const open = () => run(() => api.openFolder(id));
  const copy = () =>
    run(async () => {
      if (!folderPath) return;
      await window.nucleus.app.copyText(folderPath);
      useToast.getState().show('Chemin copié');
    });
  const change = () =>
    run(async () => {
      const updated = await api.chooseFolder(id);
      if (updated) {
        replaceProject(updated);
        useToast.getState().show('Dossier relié au projet');
      }
    });
  const create = () =>
    run(async () => {
      // Nom tiré du nom du projet, encore libre dans l'emplacement des projets.
      const plan = await api.planFolder(name, null);
      const updated = await api.createFolder(id, plan.name);
      replaceProject(updated);
      useToast.getState().show(`Dossier créé : ${updated.folderPath ?? plan.path}`);
    });
  const recreate = () =>
    run(async () => {
      await api.createFolder(id, null);
      useToast.getState().show('Dossier recréé (vide)');
    });
  // Sans compte GitHub / GitLab relié, « Initialiser Git » crée le dépôt local aussitôt, comme avant.
  const gitInit = () => {
    if (accounts?.length) {
      setForm('init');
      return;
    }
    void run(async () => {
      setInfo(await api.initRepository(id, LOCAL_REPOSITORY));
      useToast.getState().show('Dépôt Git initialisé');
    });
  };
  const openRemote = (repository: string) => run(() => api.openRemote(id, repository));
  const initialized = (request: RepositoryRequest, next: ProjectFolderInfo) => {
    setInfo(next);
    setForm(null);
    setCheck((n) => n + 1);
    useToast.getState().show(initializedMessage(request, next));
  };

  if (!info) {
    return (
      <Section title="Dossier">
        <p className={styles.note}>…</p>
      </Section>
    );
  }

  if (info.status === 'none') {
    return (
      <Section title="Dossier">
        <p className={styles.note}>
          Ce projet n’a pas de dossier sur le disque. Créez-en un dans l’emplacement des projets, ou reliez un
          dossier existant.
        </p>
        <div className={styles.folderActions}>
          <Button icon="folder" disabled={busy} onClick={() => void create()}>
            Créer le dossier
          </Button>
          <Button disabled={busy} onClick={() => void change()}>
            Relier un dossier…
          </Button>
        </div>
      </Section>
    );
  }

  const missing = info.status === 'missing';
  const formOpen = form !== null && !missing && !!accounts?.length;
  const { repositories } = info;
  const nested = repositories.length > 0 && repositories[0]!.path !== '';
  return (
    <Section title="Dossier">
      <div className={styles.folderPath} data-missing={missing || undefined} data-testid="project-folder">
        <Icon name={missing ? 'alert' : 'folder'} size={15} />
        <span>{info.path}</span>
      </div>
      {missing ? (
        <p className={styles.folderNote} data-warning role="status">
          Dossier introuvable : il a été déplacé, renommé ou supprimé. Recréez-le (vide) ou reliez son nouvel
          emplacement.
        </p>
      ) : (
        repositories.length > 0 && (
          <>
            {nested && (
              <p className={styles.folderNote}>
                {repositories.length > 1
                  ? `${repositories.length} dépôts Git dans ce dossier :`
                  : 'Un dépôt Git dans ce dossier :'}
              </p>
            )}
            <div className={styles.chips} data-testid="repositories">
              {repositories.map((repository) => (
                <RepositoryChip
                  key={repository.path}
                  repository={repository}
                  disabled={busy || formOpen}
                  onOpen={() => void openRemote(repository.path)}
                  onPublish={
                    accounts?.length && repository.path === '' && !repository.remote
                      ? () => setForm('publish')
                      : null
                  }
                />
              ))}
            </div>
          </>
        )
      )}
      {formOpen && form && accounts && (
        <RepositoryForm
          key={`${id}-${form}`}
          projectId={id}
          mode={form}
          accounts={accounts}
          folderName={folderNameOf(info.path ?? '') || name}
          onDone={initialized}
          onCancel={() => setForm(null)}
        />
      )}
      <div className={styles.folderActions}>
        {missing ? (
          <Button icon="folder" disabled={busy} onClick={() => void recreate()}>
            Recréer
          </Button>
        ) : (
          <>
            <Button icon="folder" disabled={busy} onClick={() => void open()}>
              Ouvrir dans l’Explorateur
            </Button>
            <Button icon="copy" disabled={busy} onClick={() => void copy()}>
              Copier le chemin
            </Button>
          </>
        )}
        <Button disabled={busy} onClick={() => void change()}>
          Changer…
        </Button>
        {/* Un dossier qui contient déjà des dépôts (projet client cloné) n'en reçoit pas un autre autour. */}
        {!missing && repositories.length === 0 && info.gitAvailable && !formOpen && (
          <Button disabled={busy} onClick={gitInit}>
            Initialiser Git
          </Button>
        )}
      </div>
    </Section>
  );
}

/**
 * Bulle d'un dépôt du dossier. Le dossier lui-même : « GitHub · propriétaire/dépôt », ou « Dépôt Git local »
 * qui propose de le publier quand un compte GitHub ou GitLab est relié. Un sous-dossier : « Azure DevOps ·
 * front ». Un clic ouvre la page du dépôt distant.
 */
function RepositoryChip({
  repository,
  disabled,
  onOpen,
  onPublish,
}: {
  repository: FolderRepository;
  disabled: boolean;
  onOpen: () => void;
  onPublish: (() => void) | null;
}) {
  const { path, remote } = repository;
  if (!remote) {
    const label = path ? `Dépôt local · ${path}` : 'Dépôt Git local';
    return onPublish ? (
      <button
        type="button"
        className={`${styles.status} ${styles.statusButton}`}
        title="Publier ce dépôt sur GitHub ou GitLab"
        disabled={disabled}
        onClick={onPublish}
        data-testid="repository-chip"
      >
        {label}
        <Icon name="cloud" size={13} />
      </button>
    ) : (
      <span
        className={`${styles.status} ${styles.repoChip}`}
        title="Dépôt local, sans dépôt distant"
        data-testid="repository-chip"
      >
        <span className={styles.repoChipText}>{label}</span>
      </span>
    );
  }
  const service = remote.kind ? GIT_SERVICE_NAMES[remote.kind] : 'Dépôt Git';
  const label = path
    ? `${service} · ${path}`
    : remote.kind
      ? `${service} · ${remote.path}`
      : remote.host
        ? `Dépôt Git · ${remote.host}/${remote.path}`
        : 'Dépôt Git · origin';
  const where = remote.host ? `${remote.host}/${remote.path}` : remote.path;
  if (!remote.webUrl) {
    return (
      <span className={`${styles.status} ${styles.repoChip}`} title={where} data-testid="repository-chip">
        <span className={styles.repoChipText}>{label}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`${styles.status} ${styles.statusButton} ${styles.repoChip}`}
      data-marked={remote.kind ? true : undefined}
      title={`Ouvrir ${remote.webUrl} dans le navigateur`}
      disabled={disabled}
      onClick={onOpen}
      data-testid="repository-chip"
    >
      {remote.kind && <GitHostMark kind={remote.kind} size={18} />}
      <span className={styles.repoChipText}>{label}</span>
      <Icon name="external" size={12} />
    </button>
  );
}

/** Choix du dépôt : sur un compte relié (nom, visibilité) ou local seulement ; erreurs affichées sur place. */
function RepositoryForm({
  projectId,
  mode,
  accounts,
  folderName,
  onDone,
  onCancel,
}: {
  projectId: string;
  mode: 'init' | 'publish';
  accounts: GitHostAccount[];
  folderName: string;
  onDone: (request: RepositoryRequest, info: ProjectFolderInfo) => void;
  onCancel: () => void;
}) {
  const [request, setRequest] = useState(() => defaultRepositoryRequest(accounts, folderName));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = repositoryRequestProblem(request);
  const publish = mode === 'publish';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || problem) return;
    setBusy(true);
    setError(null);
    try {
      onDone(request, await window.nucleus.projects.initRepository(projectId, request));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const service = request.host === 'local' ? null : GIT_HOST_NAMES[request.host];
  return (
    <form
      className={styles.repoForm}
      onSubmit={(e) => void submit(e)}
      aria-label={publish ? 'Publier le dépôt' : 'Initialiser Git'}
      autoComplete="off"
    >
      <b className={styles.repoFormTitle}>{publish ? 'Publier ce dépôt' : 'Initialiser Git'}</b>
      <RepositoryFields
        idPrefix="inspector"
        accounts={accounts}
        allowLocal={!publish}
        value={request}
        onChange={(next) => {
          setRequest(next);
          setError(null);
        }}
      />
      {error && (
        <p className={styles.repoFormError} role="alert">
          {error}
        </p>
      )}
      <div className={styles.repoFormActions}>
        <Button onClick={onCancel} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" disabled={busy || !!problem}>
          {busy ? 'Création…' : service ? `Créer sur ${service}` : 'Initialiser'}
        </Button>
      </div>
    </form>
  );
}
