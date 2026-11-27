import { create } from 'zustand';

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error';
  /** Action proposée dans le message, par exemple « Annuler » après un archivage. */
  action?: { label: string; run: () => void };
}

interface ToastState {
  toast: Toast | null;
  show: (text: string, action?: Toast['action']) => void;
  error: (text: string) => void;
  dismiss: () => void;
}

let timer: number | undefined;
let nextId = 1;

/** Un seul message à la fois, en bas de l'espace ; il disparaît de lui-même. */
export const useToast = create<ToastState>()((set) => {
  const push = (toast: Omit<Toast, 'id'>, duration: number) => {
    window.clearTimeout(timer);
    const id = nextId++;
    set({ toast: { ...toast, id } });
    timer = window.setTimeout(() => set((s) => (s.toast?.id === id ? { toast: null } : s)), duration);
  };
  return {
    toast: null,
    show: (text, action) => push({ text, tone: 'info', action }, action ? 7000 : 4000),
    error: (text) => push({ text, tone: 'error' }, 8000),
    dismiss: () => {
      window.clearTimeout(timer);
      set({ toast: null });
    },
  };
});
