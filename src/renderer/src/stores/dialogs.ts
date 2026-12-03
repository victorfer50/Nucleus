import { create } from 'zustand';

export type DialogRequest =
  | { kind: 'project' }
  | { kind: 'agent'; projectId: string; parentId: string | null }
  /** Agents (ou sous-agents d'un agent) proposés par l'IA. */
  | { kind: 'agent-design'; projectId: string; parentId: string | null }
  | {
      kind: 'confirm';
      title: string;
      body: string;
      confirmLabel: string;
      onConfirm: () => Promise<unknown> | void;
    };

interface DialogState {
  dialog: DialogRequest | null;
  open: (dialog: DialogRequest) => void;
  close: () => void;
}

/** Fenêtre de dialogue ouverte (création, confirmation). Une seule à la fois. */
export const useDialogs = create<DialogState>()((set) => ({
  dialog: null,
  open: (dialog) => set({ dialog }),
  close: () => set({ dialog: null }),
}));
