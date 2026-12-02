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
import { useAi } from './stores/ai';
import { useConversations } from './stores/conversations';
import { useLayout } from './stores/layout';
import { usePage } from './stores/page';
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
    void useLayout.getState().init();
    void useSpace.getState().load();
    void useAi.getState().load();
    void useTheme.getState().init();
    // Réglages, puis vue d'ouverture : la dernière conversation si c'est le choix de l'utilisateur.
    void useSettings
      .getState()
      .load()
      .then(async () => {
        if (useSettings.getState().general.startupView !== 'last-conversation') return;
        const { lastConversationId } = await window.nucleus.settings.get('session');
        if (lastConversationId && !useConversations.getState().open) {
          const conversation = await window.nucleus.conversations.get(lastConversationId).catch(() => null);
          if (conversation?.status === 'active')
            void useConversations.getState().openConversation(conversation.id);
        }
      });
    // Réponses des agents diffusées en continu par le processus principal ; son à la fin de chacune.
    const unsubscribe = window.nucleus.ai.onEvent((event) => {
      useConversations.getState().handleEvent(event);
      const sound = useSettings.getState().conversations.sound;
      if (event.type === 'done' && event.message.status === 'complete' && sound !== 'none') {
        void playReplySound(sound);
      }
    });
    // Notification cliquée, titre rédigé par l'IA, archivage automatique.
    const unsubscribeApp = window.nucleus.app.onEvent((event) => {
      if (event.type === 'open-conversation') {
        usePage.getState().closePages();
        void useConversations.getState().openConversation(event.conversationId);
      } else {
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
