import { useToast } from '../../stores/toast';
import styles from './Toaster.module.css';

/** Message bref en bas de l'écran : confirmation d'une action, annulation possible, ou erreur. */
export function Toaster({ persistentError }: { persistentError: string | null }) {
  const toast = useToast((s) => s.toast);
  const dismiss = useToast((s) => s.dismiss);

  if (persistentError) {
    return (
      <p className={`${styles.toast} ${styles.error}`} role="alert">
        {persistentError}
      </p>
    );
  }
  if (!toast) return null;

  return (
    <div
      key={toast.id}
      className={`${styles.toast} ${toast.tone === 'error' ? styles.error : ''}`}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      data-testid="toast"
    >
      <span>{toast.text}</span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            dismiss();
            toast.action!.run();
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}
