// Ouverture de Nucléus : la fenêtre principale reste cachée derrière le splashscreen jusqu'à ce que
// l'interface ait chargé ce qu'il lui faut pour s'afficher complète. Le processus principal est alors
// prévenu (app:ready) et remplace le splash par la fenêtre.
import { useConversations } from '../stores/conversations';

/** Polices de l'interface : chargées avant l'affichage pour que le texte ne change pas de forme. */
const FONTS = [
  '400 14px "Inter Variable"',
  '600 14px "Inter Variable"',
  '700 15px "Space Grotesk Variable"',
  '400 13px "JetBrains Mono Variable"',
];

export function loadFonts(): Promise<unknown> {
  if (!document.fonts) return Promise.resolve();
  return Promise.allSettled(FONTS.map((font) => document.fonts.load(font, 'Nucléus')));
}

/**
 * Première liste de conversations reçue. À créer avant le chargement de l'espace : la liste est
 * demandée dès que les projets sont connus. Au-delà de `timeoutMs`, on n'attend plus.
 */
export function firstConversationList(timeoutMs = 4000): Promise<void> {
  return new Promise((resolve) => {
    let seenLoading = useConversations.getState().loading;
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const unsubscribe = useConversations.subscribe((state) => {
      if (state.loading) seenLoading = true;
      else if (seenLoading) finish();
    });
  });
}

/** Deux images : l'interface chargée est peinte avant que la fenêtre ne s'affiche. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 200);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}

let signaled = false;

/** Prévient le processus principal une fois tous les chargements terminés, réussis ou non. */
export async function signalReadyWhenLoaded(tasks: Promise<unknown>[]): Promise<void> {
  await Promise.allSettled(tasks);
  await nextPaint();
  if (signaled) return;
  signaled = true;
  await window.nucleus.app.ready().catch(() => undefined);
}
