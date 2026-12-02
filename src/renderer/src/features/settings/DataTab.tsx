import { useEffect, useState } from 'react';
import type { AppInfo, BackupInfo, BackupKind } from '../../../../shared/types';
import { errorMessage } from '../../lib/errors';
import { useDialogs } from '../../stores/dialogs';
import { useSettings } from '../../stores/settings';
import { useToast } from '../../stores/toast';
import { Button, controlStyles } from '../../ui/controls';
import { Row, Section } from './parts';
import styles from './Settings.module.css';

const KIND_LABELS: Record<BackupKind, string> = {
  daily: 'quotidienne',
  manual: 'manuelle',
  'pre-migration': 'avant une mise à jour',
  'pre-delete': 'avant une suppression',
  'pre-restore': 'avant une restauration',
};

const KEEP_OPTIONS = [3, 7, 14, 30];

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} Ko`
    : `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
const when = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/** Lance une action ; une erreur s'affiche en notification. */
async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (e) {
    useToast.getState().error(errorMessage(e));
    return null;
  }
}

export function DataTab() {
  const data = useSettings((s) => s.data);
  const update = useSettings((s) => s.update);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [erase, setErase] = useState('');

  useEffect(() => {
    void window.nucleus.app
      .getInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
    void window.nucleus.data
      .listBackups()
      .then(setBackups)
      .catch(() => setBackups([]));
  }, []);

  const backupNow = async () => {
    setBusy(true);
    const list = await attempt(() => window.nucleus.data.backupNow());
    setBusy(false);
    if (list) {
      setBackups(list);
      useToast.getState().show('Sauvegarde effectuée');
    }
  };

  const askRestore = (backup: BackupInfo) =>
    useDialogs.getState().open({
      kind: 'confirm',
      title: 'Restaurer cette sauvegarde ?',
      body: `Nucléus va redémarrer et revenir à l’état du ${when(backup.date)}. Les données actuelles sont d’abord copiées dans une sauvegarde « avant une restauration » : rien n’est perdu.`,
      confirmLabel: 'Restaurer et redémarrer',
      onConfirm: () => window.nucleus.data.restore(backup.name),
    });

  const exportAll = async () => {
    const file = await attempt(() => window.nucleus.data.export());
    if (file) useToast.getState().show(`Données exportées : ${file}`);
  };

  const askImport = () =>
    useDialogs.getState().open({
      kind: 'confirm',
      title: 'Importer des données ?',
      body: 'Les données importées remplacent toutes les données actuelles (projets, agents, conversations, réglages). Les données actuelles sont d’abord copiées dans une sauvegarde, puis Nucléus redémarre.',
      confirmLabel: 'Choisir le fichier…',
      onConfirm: async () => {
        await window.nucleus.data.import();
      },
    });

  return (
    <>
      <Section title="Emplacement">
        <Row
          label="Dossier des données"
          description={<span className={styles.mono}>{info?.dataDir ?? '…'}</span>}
        >
          <Button onClick={() => void attempt(() => window.nucleus.app.openDataFolder())}>
            Ouvrir le dossier
          </Button>
        </Row>
      </Section>

      <Section title="Sauvegardes">
        <Row
          label="Copies conservées"
          description="Pour chaque type : quotidienne, manuelle, avant une mise à jour, une suppression ou une restauration."
          htmlFor="settings-keep"
        >
          <select
            id="settings-keep"
            className={controlStyles.select}
            value={data.backupKeep}
            onChange={(e) => void update('data', { backupKeep: Number(e.target.value) })}
          >
            {KEEP_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Sauvegarde manuelle" description="Une copie complète de la base, faite tout de suite.">
          <Button variant="primary" onClick={() => void backupNow()} disabled={busy}>
            Sauvegarder maintenant
          </Button>
        </Row>
        <div className={styles.backups} data-testid="backups">
          {backups.length === 0 && (
            <p className={`${styles.note} ${styles.stack}`}>Aucune sauvegarde pour l’instant.</p>
          )}
          {backups.map((b) => (
            <div key={b.name} className={styles.backup}>
              <span>
                {when(b.date)} <span className={styles.backupKind}>· {KIND_LABELS[b.kind]}</span>
              </span>
              <span className={styles.backupKind}>{size(b.size)}</span>
              <Button onClick={() => askRestore(b)}>Restaurer…</Button>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Export et import">
        <Row
          label="Exporter toutes les données"
          description="Un fichier unique (projets, agents, conversations, réglages) à garder ou à importer sur un autre poste. Les clés API et jetons, chiffrés pour ce poste, n’y sont pas utilisables ailleurs."
        >
          <Button onClick={() => void exportAll()}>Exporter…</Button>
        </Row>
        <Row
          label="Importer des données"
          description="Remplace toutes les données actuelles par celles d’un export."
        >
          <Button onClick={askImport}>Importer…</Button>
        </Row>
        <Row
          label="Exporter une conversation"
          description="Depuis le menu ⋯ d’une conversation : « Exporter en Markdown »."
        >
          <span />
        </Row>
      </Section>

      <Section title="Diagnostic">
        <Row
          label="Journal de diagnostic"
          description="Avertissements et erreurs de Nucléus, utiles pour comprendre un problème. Il ne contient ni clé ni conversation."
        >
          <Button onClick={() => void attempt(() => window.nucleus.app.openLog())}>Ouvrir le journal</Button>
        </Row>
      </Section>

      <Section title="Zone sensible" danger>
        <div className={styles.stack}>
          <p className={styles.note}>
            <b>Tout effacer</b> supprime les projets, agents, conversations, dossiers, réglages, clés et le
            son importé, puis redémarre Nucléus vide. Une sauvegarde est faite juste avant, et les sauvegardes
            existantes sont conservées. Tapez <b>EFFACER</b> pour confirmer.
          </p>
          <div className={styles.actions}>
            <input
              className={controlStyles.input}
              value={erase}
              onChange={(e) => setErase(e.target.value)}
              placeholder="EFFACER"
              aria-label="Confirmation de l’effacement"
              maxLength={20}
            />
            <Button
              variant="danger"
              disabled={erase !== 'EFFACER'}
              onClick={() => void attempt(() => window.nucleus.data.erase(erase))}
            >
              Tout effacer et redémarrer
            </Button>
          </div>
        </div>
      </Section>
    </>
  );
}
