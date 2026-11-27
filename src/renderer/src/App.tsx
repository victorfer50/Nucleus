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
import { NucleusSpace } from './features/space/NucleusSpace';
import { useAi } from './stores/ai';
import { useConversations } from './stores/conversations';
import { useLayout } from './stores/layout';
import { useSpace } from './stores/space';
import { useTheme } from './stores/theme';
import styles from './App.module.css';

export function App() {
  const status = useSpace((s) => s.status);
  const spaceError = useSpace((s) => s.error);
  const themeError = useTheme((s) => s.error);
  useConversationSync();

  useEffect(() => {
    void useLayout.getState().init();
    void useSpace.getState().load();
    void useAi.getState().load();
    // Réponses des agents diffusées en continu par le processus principal.
    const unsubscribe = window.nucleus.ai.onEvent((event) => useConversations.getState().handleEvent(event));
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
          </>
        }
        right={<Inspector />}
      />
      <Toaster persistentError={spaceError ?? themeError} />
      <Dialogs />
    </div>
  );
}
