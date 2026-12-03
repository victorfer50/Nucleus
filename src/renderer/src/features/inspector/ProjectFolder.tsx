// Section « Dossier » de la fiche d'un projet : son dossier sur le disque, pour y ranger son code ou un dépôt Git.
// Nucléus ouvre, crée ou relie un dossier ; il ne le supprime, ne le déplace ni ne le renomme jamais.
import { useEffect, useState } from 'react';
import type { Project, ProjectFolderInfo } from '../../../../shared/types';
import { errorMessage } from '../../lib/errors';
import { useSpace } from '../../stores/space';
import { useToast } from '../../stores/toast';
import { Button } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import styles from './Inspector.module.css';
import { Section } from './parts';

export function ProjectFolder({ project }: { project: Project }) {
  const replaceProject = useSpace((s) => s.replaceProject);
  const { id, name, folderPath } = project;
  const [info, setInfo] = useState<ProjectFolderInfo | null>(null);
  const [check, setCheck] = useState(0);
  const [busy, setBusy] = useState(false);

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
  const gitInit = () =>
    run(async () => {
      setInfo(await api.gitInit(id));
      useToast.getState().show('Dépôt Git initialisé');
    });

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
        info.repository && (
          <div className={styles.chips}>
            <span className={styles.status}>Dépôt Git</span>
          </div>
        )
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
        {!missing && !info.repository && info.gitAvailable && (
          <Button disabled={busy} onClick={() => void gitInit()}>
            Initialiser Git
          </Button>
        )}
      </div>
    </Section>
  );
}
