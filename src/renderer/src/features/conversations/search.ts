import { useLayout } from '../../stores/layout';

export const SEARCH_INPUT_ID = 'conversation-search';

/** Ouvre le panneau des conversations si besoin et place le curseur dans la recherche. */
export function focusConversationSearch(): void {
  const focus = () => {
    const input = document.getElementById(SEARCH_INPUT_ID) as HTMLInputElement | null;
    input?.focus();
    input?.select();
  };
  if (!useLayout.getState().leftOpen) {
    useLayout.getState().update({ leftOpen: true });
    requestAnimationFrame(focus);
  } else {
    focus();
  }
}
