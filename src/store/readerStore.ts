import { create } from 'zustand';

export interface ReaderTarget {
  sourceId: string;
  locator: string;
  nonce: number;
}

interface ReaderTargetState {
  target: ReaderTarget | null;
  openReader: (sourceId: string, locator?: string) => void;
  clearTarget: () => void;
}

/** Cross-page handoff: Evidence → Library opens the exact shelf item at its locator. */
export const useReaderStore = create<ReaderTargetState>((set) => ({
  target: null,
  openReader: (sourceId, locator = '') => set({ target: { sourceId, locator, nonce: Date.now() } }),
  clearTarget: () => set({ target: null }),
}));
