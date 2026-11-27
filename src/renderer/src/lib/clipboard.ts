import { useToast } from '../stores/toast';
import { errorMessage } from './errors';

/** Copie un texte dans le presse-papiers (par le processus principal) ; renvoie false en cas d'échec. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await window.nucleus.app.copyText(text);
    return true;
  } catch (e) {
    useToast.getState().error(errorMessage(e));
    return false;
  }
}
