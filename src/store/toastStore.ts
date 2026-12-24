import { create } from 'zustand';

export interface ToastItem {
  id: number;
  message: string;
  tone?: 'default' | 'danger';
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastStore {
  items: ToastItem[];
  push: (message: string, options?: Omit<ToastItem, 'id' | 'message'>) => number;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToastStore = create<ToastStore>((set, get) => ({
  items: [],
  push: (message, options = {}) => {
    const id = nextId++;
    set({ items: [...get().items, { id, message, ...options }] });
    window.setTimeout(() => get().dismiss(id), options.actionLabel ? 4800 : 2600);
    return id;
  },
  dismiss: (id) => set({ items: get().items.filter(item => item.id !== id) }),
}));

export function toast(message: string, options?: Omit<ToastItem, 'id' | 'message'>): number {
  return useToastStore.getState().push(message, options);
}
