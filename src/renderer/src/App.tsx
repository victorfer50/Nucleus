import { useEffect } from 'react';
import { ChatView } from './features/chat/ChatView';
import { ConversationPanel } from './features/conversations/ConversationPanel';
import { focusConversationSearch } from './features/conversations/search';
import { useConversationSync } from './features/conversations/useConversationSync';
import { Dialogs } from './features/dialogs/Dialogs';
import { Inspector } from './features/inspector/Inspector';
import { AppLayout } from './features/shell/AppLayout';
import { TitleBar } from './features/shell/TitleBar';
import { Toaster } from './features/shell/Toaster';
import { SettingsPage } from './features/settings/SettingsPage';
import { UsagePage } from './features/usage/UsagePage';
import { NucleusSpace } from './features/space/NucleusSpace';
import { useAppearanceEffects } from './lib/appearance';
import { playReplySound } from './lib/sound';
import { firstConversationList, loadFonts, signalReadyWhenLoaded } from './lib/startup';
import { useAi } from './stores/ai';
import { useConversations } from './stores/conversations';
import { useLayout } from './stores/layout';
import { useMoney } from './stores/money';
import { useSettings } from './stores/settings';
import { useSpace } from './stores/space';
import { useTheme } from './stores/theme';
import styles from './App.module.css';

export function App() {
  const status = useSpace((s) => s.status);
  const spaceError = useSpace((s) => s.error);
  const themeError = useTheme((s) => s.error);
  useConversationSync();
  useAppearanceEffects();

  useEffect(() => {
    // Ouverture : tout ce qui suit se charge derrière le splashscreen (voir lib/startup).
    const conversationsListed = firstConversationList();
    const layout = useLayout.getState().init();
    const space = useSpace
      .getState()
      .load()
      .then(() => {
        // La liste des conversations suit les projets ; un espace vide n'en a pas.
        const data = useSpace.getState().data;
        if (data && (data.projects.length > 0 || data.agents.length > 0)) return conversationsListed;
      });
    // État des moteurs d'IA : pas attendu (la vérification de Claude Code peut prendre quelques secondes).
    void useAi.getState().load();
    const theme = useTheme.getState().init();
    // Réglages, puis vue d'ouverture : la dernière conversation si c'est le choix de l'utilisateur.
    const settings = useSettings
      .getState()
      .load()
      .then(async () => {
        if (useSettings.getState().general.startupView !== 'last-conversation') return;
        const { lastConversationId } = await window.nucleus.settings.get('session');
        if (lastConversationId && !useConversations.getState().open) {
          const conversation = await window.nucleus.conversations.get(lastConversationId).catch(() => null);
          if (conversation?.status === 'active')
            await useConversations.getState().openConversation(conversation.id, { keepPage: true });
        }
      });
    void signalReadyWhenLoaded([layout, space, theme, settings, useMoney.getState().load(), loadFonts()]);
    // Réponses des agents diffusées en continu par le processus principal ; son à la fin de chacune.
    const unsubscribe = window.nucleus.ai.onEvent((event) => {
      useConversations.getState().handleEvent(event);
      const sound = useSettings.getState().conversations.sound;
      if (event.type === 'done' && event.message.status === 'complete' && sound !== 'none') {
        void playReplySound(sound);
      }
    });
    // Notification cliquée, titre rédigé par l'IA, archivage automatique, monnaie ou taux de change modifiés.
    const unsubscribeApp = window.nucleus.app.onEvent((event) => {
      if (event.type === 'open-conversation') {
        void useConversations.getState().openConversation(event.conversationId);
      } else if (event.type === 'money-changed') {
        useMoney.getState().set(event.money);
      } else if (event.type === 'conversations-changed') {
        void useConversations.getState().refresh();
        const current = useConversations.getState().current;
        if (current) void useConversations.getState().reloadCurrent();
      }
    });
    // Ctrl + K : recherche dans les conversations.
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focusConversationSearch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unsubscribe();
      unsubscribeApp();
    };
  }, []);

  return (
    <div className={styles.app} data-testid={status === 'ready' ? 'app-ready' : undefined}>
      <TitleBar />
      <AppLayout
        left={<ConversationPanel />}
        center={
          <>
            <NucleusSpace />
            <ChatView />
            <SettingsPage />
            <UsagePage />
          </>
        }
        right={<Inspector />}
      />
      <Toaster persistentError={spaceError ?? themeError} />
      <Dialogs />
    </div>
  );
}
