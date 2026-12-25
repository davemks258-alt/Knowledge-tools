import { create } from 'zustand';
import { useAppStore } from './useAppStore';
import { resolvePomoConfig, type FocusMode } from '../lib/pomo';

export interface FocusState {
  mode: FocusMode;
  taskId: string | null;
  totalSec: number;
  /** Countdown remaining seconds, or elapsed seconds when mode === 'countup'. */
  remainingSec: number;
  running: boolean;
  syncTask: (taskId: string | null, autoStart?: boolean) => void;
  setTask: (taskId: string | null) => void;
  setMode: (mode: FocusMode) => void;
  startTask: (taskId: string) => void;
  toggle: () => void;
  pause: () => void;
  reset: () => void;
  complete: (note?: string) => number;
}

let timerHandle: number | null = null;

function stopInterval() {
  if (timerHandle !== null) {
    window.clearInterval(timerHandle);
    timerHandle = null;
  }
}

function durationFor(mode: FocusMode, taskId: string | null): number {
  const app = useAppStore.getState();
  const cfg = resolvePomoConfig(app.prefs.pomo);
  if (mode === 'countup') return 0;
  if (mode === 'short') return cfg.shortMin * 60;
  if (mode === 'long') return cfg.longMin * 60;
  const task = taskId ? app.tasks.find(t => t.id === taskId) : undefined;
  return (task?.duration && task.duration > 0 ? task.duration : cfg.focusMin) * 60;
}

export const useFocusStore = create<FocusState>((set, get) => {
  const ensureTicking = () => {
    stopInterval();
    timerHandle = window.setInterval(() => {
      const s = get();
      if (!s.running) { stopInterval(); return; }
      if (s.mode === 'countup') {
        set({ remainingSec: s.remainingSec + 1 });
      } else if (s.remainingSec <= 1) {
        stopInterval();
        set({ remainingSec: 0, running: false });
      } else {
        set({ remainingSec: s.remainingSec - 1 });
      }
    }, 1000);
  };

  const freshForMode = (mode: FocusMode, taskId: string | null) => {
    const dur = durationFor(mode, taskId);
    return { mode, taskId, totalSec: dur, remainingSec: dur };
  };

  return {
    mode: 'focus',
    taskId: null,
    totalSec: 25 * 60,
    remainingSec: 25 * 60,
    running: false,

    syncTask: (taskId, autoStart = false) => {
      const state = get();
      // Clicking the topbar pill while running should keep the live timer intact.
      if (state.running && !taskId && !autoStart) return;
      if (taskId && taskId === state.taskId && state.running) return;
      const tasks = useAppStore.getState().tasks;
      const resolvedId = taskId ?? state.taskId ?? tasks.find(t => !t.done)?.id ?? null;
      if (autoStart) {
        stopInterval();
        set({ ...freshForMode('focus', resolvedId), running: true });
        ensureTicking();
        return;
      }
      if (state.running) return;
      set(freshForMode(state.mode, resolvedId));
    },

    setTask: (taskId) => {
      stopInterval();
      set({ ...freshForMode(get().mode, taskId), running: false });
    },

    setMode: (mode) => {
      if (mode === get().mode) return;
      stopInterval();
      set({ ...freshForMode(mode, get().taskId), running: false });
    },

    startTask: (taskId) => {
      stopInterval();
      set({ ...freshForMode('focus', taskId), running: true });
      ensureTicking();
    },

    toggle: () => {
      const { running, remainingSec, mode, taskId, totalSec } = get();
      if (running) {
        stopInterval();
        set({ running: false });
      } else {
        if (mode !== 'countup' && remainingSec <= 0) {
          const dur = durationFor(mode, taskId);
          set({ totalSec: dur, remainingSec: dur, running: true });
        } else if (mode === 'countup' && totalSec !== 0) {
          set({ totalSec: 0, remainingSec: 0, running: true });
        } else {
          set({ running: true });
        }
        ensureTicking();
      }
    },

    pause: () => {
      stopInterval();
      set({ running: false });
    },

    reset: () => {
      stopInterval();
      set({ ...freshForMode(get().mode, get().taskId), running: false });
    },

    complete: (note) => {
      stopInterval();
      const { mode, taskId, totalSec, remainingSec } = get();
      let minutes = 0;
      if (mode === 'focus' || mode === 'countup') {
        const elapsed = mode === 'countup' ? Math.max(0, remainingSec) : Math.max(0, totalSec - remainingSec);
        minutes = elapsed > 0 ? Math.max(1, Math.round(elapsed / 60)) : 0;
        if (minutes > 0) useAppStore.getState().logFocus(taskId, minutes, note?.trim() || undefined);
      }
      const dur = durationFor(mode, taskId);
      set({ totalSec: dur, remainingSec: dur, running: false });
      return minutes;
    },
  };
});
