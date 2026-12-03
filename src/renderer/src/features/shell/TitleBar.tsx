import { usePage } from '../../stores/page';
import { useLayout } from '../../stores/layout';
import { useTheme } from '../../stores/theme';
import { Icon } from '../../ui/Icon';
import { NucleusMark } from '../../ui/NucleusMark';
import { focusConversationSearch } from '../conversations/search';
import styles from './TitleBar.module.css';

/**
 * Barre de titre personnalisée : zone de déplacement de la fenêtre.
 * Les boutons réduire / agrandir / fermer sont dessinés par Windows (titleBarOverlay).
 */
export function TitleBar() {
  const theme = useTheme((s) => s.theme);
  const toggleTheme = useTheme((s) => s.toggle);
  const leftOpen = useLayout((s) => s.leftOpen);
  const rightOpen = useLayout((s) => s.rightOpen);
  const update = useLayout((s) => s.update);
  const usage = usePage((s) => s.usage);
  const settings = usePage((s) => s.settings !== null);
  const themeLabel = theme === 'dark' ? 'Passer au thème clair' : 'Passer au thème sombre';

  return (
    <header className={styles.bar}>
      <div className={styles.brand}>
        <NucleusMark size={24} />
        <span className={styles.name}>Nucléus</span>
      </div>
      <button
        type="button"
        className={styles.search}
        onClick={focusConversationSearch}
        aria-label="Rechercher une conversation"
      >
        <Icon name="search" size={16} />
        <span className={styles.searchLabel}>Rechercher une conversation…</span>
        <kbd className={styles.kbd}>Ctrl K</kbd>
      </button>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => update({ leftOpen: !leftOpen })}
          aria-pressed={leftOpen}
          aria-label="Afficher ou masquer les conversations"
          title="Conversations"
        >
          <Icon name="panelLeft" />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => update({ rightOpen: !rightOpen })}
          aria-pressed={rightOpen}
          aria-label="Afficher ou masquer le panneau d’informations"
          title="Informations"
        >
          <Icon name="panelRight" />
        </button>
        <span className={styles.separator} />
        {/* Bascules : un second clic sur le bouton de la page ouverte la referme. */}
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => (usage ? usePage.getState().closePages() : usePage.getState().openUsage())}
          aria-pressed={usage}
          aria-label="Consommation"
          title="Consommation"
        >
          <Icon name="chart" />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => (settings ? usePage.getState().closePages() : usePage.getState().openSettings())}
          aria-pressed={settings}
          aria-label="Réglages"
          title="Réglages"
        >
          <Icon name="settings" />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          onClick={toggleTheme}
          aria-label={themeLabel}
          title={themeLabel}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </div>
    </header>
  );
}
