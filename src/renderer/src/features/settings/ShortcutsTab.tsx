import { Fragment, type ReactNode } from 'react';
import { useSettings } from '../../stores/settings';
import { Section } from './parts';
import styles from './Settings.module.css';

function Keys({ keys }: { keys: string[] }) {
  return (
    <>
      {keys.map((k, i) => (
        <Fragment key={k}>
          {i > 0 && ' + '}
          <kbd className={styles.key}>{k}</kbd>
        </Fragment>
      ))}
    </>
  );
}

function Table({ rows }: { rows: [ReactNode, string][] }) {
  return (
    <table className={styles.shortcuts}>
      <tbody>
        {rows.map(([keys, action]) => (
          <tr key={action}>
            <td>{keys}</td>
            <td>{action}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Raccourcis de Nucléus (consultation ; ils suivent les réglages en vigueur). */
export function ShortcutsTab() {
  const sendKey = useSettings((s) => s.conversations.sendKey);
  const globalShortcut = useSettings((s) => s.general.globalShortcut);
  const send = sendKey === 'enter' ? ['Entrée'] : ['Ctrl', 'Entrée'];
  const newline = sendKey === 'enter' ? ['Maj', 'Entrée'] : ['Entrée'];

  return (
    <>
      <Section title="Partout">
        <Table
          rows={[
            [<Keys key="k" keys={['Ctrl', 'K']} />, 'Rechercher une conversation'],
            [
              globalShortcut ? <Keys key="g" keys={globalShortcut.split('+')} /> : <span key="g">Aucun</span>,
              'Afficher Nucléus depuis une autre application (Réglages › Général)',
            ],
            [
              <Keys key="e" keys={['Échap']} />,
              'Fermer un menu ou une fenêtre de dialogue, effacer la recherche',
            ],
          ]}
        />
      </Section>
      <Section title="Conversation">
        <Table
          rows={[
            [<Keys key="s" keys={send} />, 'Envoyer le message (réglable dans Réglages › Conversations)'],
            [<Keys key="n" keys={newline} />, 'Aller à la ligne'],
            [<Keys key="m" keys={['Échap']} />, 'Annuler la modification d’un message'],
          ]}
        />
      </Section>
      <Section title="Listes et menus">
        <Table
          rows={[
            [<Keys key="a" keys={['↑', '↓']} />, 'Passer d’un choix à l’autre dans un menu'],
            [<Keys key="r" keys={['Entrée']} />, 'Valider un nom (dossier, conversation renommée)'],
            [<Keys key="x" keys={['Échap']} />, 'Abandonner un nom en cours de saisie'],
          ]}
        />
      </Section>
    </>
  );
}
