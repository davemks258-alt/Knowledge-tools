import { create } from 'zustand';

export interface ConfirmOptions {
  title?: string;
  message: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
}

interface ConfirmState {
  open: boolean;
  options: ConfirmOptions | null;
  pending: ((accepted: boolean) => void) | null;
  request: (options: ConfirmOptions) => Promise<boolean>;
  accept: () => void;
  cancel: () => void;
}

/**
 * In-app, theme-aware confirmation. Replaces window.confirm (native WebView dialogs look alien and
 * behave inconsistently across Tauri/WebView2). Cancel always resolves false and never runs the action.
 */
export const useConfirmStore = create<ConfirmState>((set, get) => ({
  open: false,
  options: null,
  pending: null,
  request: (options) => new Promise<boolean>((resolve) => {
    const previous = get().pending;
    if (previous) previous(false);
    set({ open: true, options, pending: resolve });
  }),
  accept: () => {
    const pending = get().pending;
    set({ open: false, options: null, pending: null });
    pending?.(true);
  },
  cancel: () => {
    const pending = get().pending;
    set({ open: false, options: null, pending: null });
    pending?.(false);
  },
}));

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return useConfirmStore.getState().request(options);
}
