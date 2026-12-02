import { usePage, type SettingsTab } from '../../stores/page';
import { Button } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { AboutTab } from './AboutTab';
import { AgentTypesTab } from './AgentTypesTab';
import { AiTab } from './AiTab';
import { AppearanceTab } from './AppearanceTab';
import { ConversationsTab } from './ConversationsTab';
import { DataTab } from './DataTab';
import { GeneralTab } from './GeneralTab';
import { IntegrationsTab } from '../integrations/IntegrationsTab';
import styles from './Settings.module.css';
import { ShortcutsTab } from './ShortcutsTab';

const TABS: { id: SettingsTab; label: string; icon: IconName }[] = [
  { id: 'general', label: 'Général', icon: 'settings' },
  { id: 'appearance', label: 'Apparence', icon: 'sun' },
  { id: 'conversations', label: 'Conversations', icon: 'chat' },
  { id: 'ai', label: 'IA et modèles', icon: 'spark' },
  { id: 'agentTypes', label: 'Types d’agent', icon: 'layers' },
  { id: 'integrations', label: 'Intégrations', icon: 'ticket' },
  { id: 'data', label: 'Données', icon: 'archive' },
  { id: 'shortcuts', label: 'Raccourcis clavier', icon: 'key' },
  { id: 'about', label: 'À propos', icon: 'atom' },
];

/** Page Réglages, ouverte au centre ; « Retour » ramène à l'espace ou à la conversation ouverte. */
export function SettingsPage() {
  const tab = usePage((s) => s.settings);
  const { openSettings, closeSettings } = usePage.getState();
  if (!tab) return null;
  const current = TABS.find((t) => t.id === tab) ?? TABS[0]!;

  return (
    <section className={styles.page} aria-label="Réglages" data-testid="settings">
      <header className={styles.head}>
        <Button icon="back" onClick={closeSettings}>
          Retour
        </Button>
        <h2>Réglages</h2>
      </header>
      <div className={styles.body}>
        <nav
          className={styles.tabs}
          role="tablist"
          aria-orientation="vertical"
          aria-label="Catégories de réglages"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`settings-tab-${t.id}`}
              aria-selected={t.id === tab}
              aria-controls="settings-panel"
              className={styles.tab}
              onClick={() => openSettings(t.id)}
            >
              <Icon name={t.icon} size={17} />
              {t.label}
            </button>
          ))}
        </nav>
        <div
          className={styles.content}
          role="tabpanel"
          id="settings-panel"
          aria-labelledby={`settings-tab-${current.id}`}
        >
          <div className={styles.inner}>
            <h3>{current.label}</h3>
            {tab === 'general' && <GeneralTab />}
            {tab === 'appearance' && <AppearanceTab />}
            {tab === 'conversations' && <ConversationsTab />}
            {tab === 'ai' && <AiTab />}
            {tab === 'agentTypes' && <AgentTypesTab />}
            {tab === 'integrations' && <IntegrationsTab />}
            {tab === 'data' && <DataTab />}
            {tab === 'shortcuts' && <ShortcutsTab />}
            {tab === 'about' && <AboutTab />}
          </div>
        </div>
      </div>
    </section>
  );
}
