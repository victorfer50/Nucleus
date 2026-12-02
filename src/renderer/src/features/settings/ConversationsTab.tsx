import { useEffect, useState } from 'react';
import { AUTO_ARCHIVE_DAYS, type ConversationSettings } from '../../../../shared/types';
import { errorMessage } from '../../lib/errors';
import { forgetImportedSound, playReplySound } from '../../lib/sound';
import { useConversations } from '../../stores/conversations';
import { useSettings } from '../../stores/settings';
import { useToast } from '../../stores/toast';
import { Button, Segmented, Switch, controlStyles } from '../../ui/controls';
import { Row, Section } from './parts';
import styles from './Settings.module.css';

const RECENT_COUNTS = [3, 5, 8, 10, 15, 20];

export function ConversationsTab() {
  const options = useSettings((s) => s.conversations);
  const update = useSettings((s) => s.update);
  const set = (patch: Partial<ConversationSettings>) => void update('conversations', patch);
  const [soundName, setSoundName] = useState<string | null>(null);

  useEffect(() => {
    void window.nucleus.sound
      .get()
      .then((sound) => setSoundName(sound?.name ?? null))
      .catch(() => setSoundName(null));
  }, []);

  const importSound = async () => {
    try {
      const name = await window.nucleus.sound.import();
      if (!name) return;
      forgetImportedSound();
      setSoundName(name);
      set({ sound: 'custom' });
    } catch (e) {
      useToast.getState().error(errorMessage(e));
    }
  };

  const removeSound = async () => {
    await window.nucleus.sound.remove().catch(() => undefined);
    forgetImportedSound();
    setSoundName(null);
    if (options.sound === 'custom') set({ sound: 'none' });
  };

  return (
    <>
      <Section title="Écrire">
        <Row
          label="Envoyer avec"
          description="Avec « Ctrl + Entrée », Entrée seule va à la ligne : pratique pour les longs messages."
        >
          <Segmented<ConversationSettings['sendKey']>
            label="Touche d’envoi"
            options={[
              { value: 'enter', label: 'Entrée' },
              { value: 'ctrl-enter', label: 'Ctrl + Entrée' },
            ]}
            value={options.sendKey}
            onChange={(sendKey) => set({ sendKey })}
          />
        </Row>
      </Section>

      <Section title="Réponses">
        <Row
          label="Réflexion de l’agent"
          description="Le résumé du raisonnement affiché au-dessus de la réponse."
        >
          <Segmented<ConversationSettings['reasoning']>
            label="Réflexion de l’agent"
            options={[
              { value: 'expanded', label: 'Dépliée' },
              { value: 'collapsed', label: 'Repliée' },
              { value: 'hidden', label: 'Masquée' },
            ]}
            value={options.reasoning}
            onChange={(reasoning) => set({ reasoning })}
          />
        </Row>
        <Switch
          label="Modèle et tokens sous chaque réponse"
          description="Le modèle utilisé et le nombre de tokens produits."
          checked={options.showMeta}
          onChange={(showMeta) => set({ showMeta })}
        />
        <Switch
          label="Notification à la fin d’une réponse"
          description="Une notification Windows, seulement quand Nucléus n’est pas au premier plan. Un clic ouvre la conversation."
          checked={options.notify}
          onChange={(notify) => set({ notify })}
        />
        <Row label="Son à la fin d’une réponse" description="Un carillon intégré, ou un son de votre PC.">
          <Segmented<ConversationSettings['sound']>
            label="Son à la fin d’une réponse"
            options={[
              { value: 'none', label: 'Aucun' },
              { value: 'chime', label: 'Carillon' },
              { value: 'custom', label: 'Son importé' },
            ]}
            value={options.sound}
            onChange={(sound) => (sound === 'custom' && !soundName ? void importSound() : set({ sound }))}
          />
        </Row>
        <div className={styles.stack}>
          <div className={styles.actions}>
            <Button icon="plus" onClick={() => void importSound()}>
              {soundName ? 'Remplacer le son…' : 'Importer un son…'}
            </Button>
            <Button
              onClick={() => void playReplySound(options.sound === 'none' ? 'chime' : options.sound)}
              disabled={options.sound === 'custom' && !soundName}
            >
              Écouter
            </Button>
            {soundName && (
              <Button variant="quietDanger" onClick={() => void removeSound()}>
                Retirer
              </Button>
            )}
          </div>
          <p className={styles.note} data-testid="sound-name">
            {soundName
              ? `Son importé : ${soundName} (copié dans le dossier de Nucléus).`
              : 'Formats acceptés : mp3, wav, ogg, m4a, flac, aac, webm (5 Mo au plus).'}
          </p>
        </div>
      </Section>

      <Section title="Liste et rangement">
        <Row label="Conversations dans « Récentes »" htmlFor="settings-recent">
          <select
            id="settings-recent"
            className={controlStyles.select}
            value={options.recentCount}
            onChange={(e) => {
              set({ recentCount: Number(e.target.value) });
              void useConversations.getState().refresh();
            }}
          >
            {RECENT_COUNTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Row>
        <Row
          label="Titre des nouvelles conversations"
          description="« Rédigé par l’IA » propose un titre après la première réponse (une courte requête de plus, avec Haiku). Un titre renommé à la main n’est jamais remplacé."
        >
          <Segmented<ConversationSettings['autoTitle']>
            label="Titre des nouvelles conversations"
            options={[
              { value: 'first-message', label: 'Premier message' },
              { value: 'ai', label: 'Rédigé par l’IA' },
            ]}
            value={options.autoTitle}
            onChange={(autoTitle) => set({ autoTitle })}
          />
        </Row>
        <Row
          label="Archivage automatique"
          description="Les conversations sans activité depuis cette durée sont archivées (jamais les épinglées). Vérifié au démarrage puis toutes les 6 heures."
          htmlFor="settings-archive"
        >
          <select
            id="settings-archive"
            className={`${controlStyles.select} ${styles.select}`}
            value={options.autoArchiveDays}
            onChange={(e) => set({ autoArchiveDays: Number(e.target.value) })}
          >
            {AUTO_ARCHIVE_DAYS.map((d) => (
              <option key={d} value={d}>
                {d === 0 ? 'Jamais' : `Après ${d} jours`}
              </option>
            ))}
          </select>
        </Row>
      </Section>
    </>
  );
}
