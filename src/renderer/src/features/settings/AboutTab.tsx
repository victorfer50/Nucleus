import { useEffect, useState } from 'react';
import type { AppInfo } from '../../../../shared/types';
import { Button } from '../../ui/controls';
import { NucleusMark } from '../../ui/NucleusMark';
import { Section } from './parts';
import styles from './Settings.module.css';

const REPOSITORY = 'https://github.com/victorfer50/Nucleus';

/** Bibliothèques livrées avec Nucléus et leur licence (relevées dans leurs paquets). */
const LICENSES: [string, string][] = [
  ['Electron', 'MIT'],
  ['React', 'MIT'],
  ['React Flow (@xyflow/react)', 'MIT'],
  ['Zustand', 'MIT'],
  ['Zod', 'MIT'],
  ['better-sqlite3 (SQLite)', 'MIT'],
  ['SDK Anthropic (@anthropic-ai/sdk)', 'Apache-2.0'],
  ['Polices Inter, Space Grotesk, JetBrains Mono', 'OFL-1.1'],
];

export function AboutTab() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    void window.nucleus.app
      .getInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  return (
    <>
      <div className={styles.about}>
        <NucleusMark size={52} />
        <div>
          <h4>Nucléus</h4>
          <p className={styles.note}>
            Version {info?.version ?? '…'}
            {info && !info.isPackaged ? ' · développement' : ''}
          </p>
        </div>
      </div>

      <Section title="Détails techniques">
        <dl className={styles.facts} data-testid="about-facts">
          <dt>Base de données</dt>
          <dd>
            schéma {info?.database.schemaVersion ?? '…'} · {info?.database.tables ?? '…'} tables · SQLite{' '}
            {info?.versions.sqlite ?? '…'}
          </dd>
          <dt>Electron</dt>
          <dd>{info?.versions.electron ?? '…'}</dd>
          <dt>Chromium</dt>
          <dd>{info?.versions.chrome ?? '…'}</dd>
          <dt>Node.js</dt>
          <dd>{info?.versions.node ?? '…'}</dd>
          <dt>Données</dt>
          <dd className={styles.mono}>{info?.dataDir ?? '…'}</dd>
        </dl>
      </Section>

      <Section title="Projet">
        <div className={styles.stack}>
          <p className={styles.note}>Le code de Nucléus est publié sur GitHub.</p>
          <div className={styles.actions}>
            <Button icon="globe" onClick={() => window.open(REPOSITORY, '_blank', 'noopener')}>
              Ouvrir le dépôt GitHub
            </Button>
          </div>
        </div>
      </Section>

      <Section title="Licences des bibliothèques">
        <ul className={styles.licenses}>
          {LICENSES.map(([name, license]) => (
            <li key={name}>
              {name} · {license}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
