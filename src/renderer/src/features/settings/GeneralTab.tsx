import { useEffect, useState } from 'react';
import { GLOBAL_SHORTCUTS, type ProjectsRootInfo } from '../../../../shared/types';
import { errorMessage } from '../../lib/errors';
import { useSettings } from '../../stores/settings';
import { useToast } from '../../stores/toast';
import { Button, Segmented, Switch, controlStyles } from '../../ui/controls';
import { Row, Section } from './parts';
import styles from './Settings.module.css';

export function GeneralTab() {
  const general = useSettings((s) => s.general);
  const update = useSettings((s) => s.update);
  // Démarrage avec Windows : réglé directement dans Windows (rien n'est stocké par Nucléus).
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
  const [packaged, setPackaged] = useState(true);

  useEffect(() => {
    void Promise.all([window.nucleus.app.getOpenAtLogin(), window.nucleus.app.getInfo()])
      .then(([enabled, info]) => {
        setOpenAtLogin(enabled);
        setPackaged(info.isPackaged);
      })
      .catch(() => setOpenAtLogin(false));
  }, []);

  const toggleLogin = async (enabled: boolean) => {
    setOpenAtLogin(enabled);
    try {
      await window.nucleus.app.setOpenAtLogin(enabled);
    } catch (e) {
      setOpenAtLogin(!enabled);
      useToast.getState().error(errorMessage(e));
    }
  };

  return (
    <>
      <Section title="Démarrage">
        <Switch
          label="Lancer Nucléus au démarrage de Windows"
          description={
            packaged
              ? 'Nucléus s’ouvre à l’ouverture de votre session.'
              : 'Disponible dans l’application installée (pas en développement).'
          }
          checked={!!openAtLogin}
          onChange={(enabled) => void toggleLogin(enabled)}
        />
        <Row label="À l’ouverture" description="Ce que Nucléus affiche quand il démarre.">
          <Segmented
            label="Vue à l’ouverture"
            options={[
              { value: 'space', label: 'Espace Nucléus' },
              { value: 'last-conversation', label: 'Dernière conversation' },
            ]}
            value={general.startupView}
            onChange={(startupView) => void update('general', { startupView })}
          />
        </Row>
      </Section>

      <Section title="Fenêtre">
        <Switch
          label="Fermer dans la zone de notification"
          description="Fermer la fenêtre garde Nucléus ouvert près de l’horloge ; les réponses en cours continuent. « Quitter » dans le menu de l’icône le ferme vraiment."
          checked={general.closeToTray}
          onChange={(closeToTray) => void update('general', { closeToTray })}
        />
        <Row
          label="Raccourci global"
          description="Affiche Nucléus depuis n’importe quelle application."
          htmlFor="settings-shortcut"
        >
          <select
            id="settings-shortcut"
            className={`${controlStyles.select} ${styles.select}`}
            value={general.globalShortcut ?? ''}
            onChange={(e) => void update('general', { globalShortcut: e.target.value || null })}
          >
            <option value="">Aucun</option>
            {GLOBAL_SHORTCUTS.map((s) => (
              <option key={s} value={s}>
                {s.replace(/\+/g, ' + ')}
              </option>
            ))}
          </select>
        </Row>
      </Section>

      <ProjectsFolderSection />

      <Section title="Confirmations">
        <Switch
          label="Confirmer avant d’archiver une conversation"
          description="Sans confirmation, une notification propose « Annuler » après l’archivage. Les suppressions demandent toujours confirmation."
          checked={general.confirmArchive}
          onChange={(confirmArchive) => void update('general', { confirmArchive })}
        />
      </Section>
    </>
  );
}

/** Emplacement où se crée le dossier de chaque nouveau projet ; il se choisit dans le sélecteur de Windows. */
function ProjectsFolderSection() {
  const [root, setRoot] = useState<ProjectsRootInfo | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.nucleus.projects.root().then(setRoot, () => setRoot(null));
  }, []);

  const run = async (action: () => Promise<ProjectsRootInfo | null>, done?: string) => {
    setBusy(true);
    try {
      const next = await action();
      if (next) {
        setRoot(next);
        if (done) useToast.getState().show(done);
      }
    } catch (e) {
      useToast.getState().error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const api = window.nucleus.projects;
  return (
    <Section title="Dossiers des projets">
      <Row
        label="Emplacement"
        description={
          <>
            <span className={styles.mono} data-testid="projects-root">
              {root?.path ?? '…'}
            </span>
            {root?.isDefault && ' (par défaut)'}
            {root && !root.exists && ' · créé avec le premier dossier de projet'}
          </>
        }
      >
        <Button
          disabled={busy}
          onClick={() => void run(() => api.chooseRoot(), 'Emplacement des projets modifié')}
        >
          Choisir…
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api.openRoot();
              return api.root();
            })
          }
        >
          Ouvrir
        </Button>
      </Row>
      <div className={styles.stack}>
        <p className={styles.note}>
          Chaque nouveau projet peut avoir son propre dossier à cet emplacement, nommé d’après le projet, pour
          y ranger son code ou un dépôt Git. Changer d’emplacement vaut pour les nouveaux projets : les
          dossiers existants ne bougent pas. Nucléus ne supprime, ne déplace ni ne renomme jamais un dossier.
        </p>
        {root && !root.isDefault && (
          <div className={styles.actions}>
            <Button
              disabled={busy}
              onClick={() => void run(() => api.resetRoot(), 'Emplacement par défaut rétabli')}
            >
              Revenir à l’emplacement par défaut
            </Button>
          </div>
        )}
      </div>
    </Section>
  );
}
