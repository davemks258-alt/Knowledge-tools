import type { PomoConfig } from '../types';

export type FocusMode = 'focus' | 'countup' | 'short' | 'long';

export const DEFAULT_POMO_CONFIG: PomoConfig = {
  focusMin: 25,
  shortMin: 5,
  longMin: 15,
  sound: true,
  switchAlert: false,
  reminderTime: '',
};

export const FOCUS_MODES: Array<{ id: FocusMode; label: string }> = [
  { id: 'focus', label: '专注' },
  { id: 'countup', label: '正计时' },
  { id: 'short', label: '短休' },
  { id: 'long', label: '长休' },
];

export const FOCUS_MODE_LABELS: Record<FocusMode, string> = {
  focus: '专注',
  countup: '正计时',
  short: '短休',
  long: '长休',
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** Old data has no prefs.pomo; always resolve a complete, sane configuration. */
export function resolvePomoConfig(raw?: Partial<PomoConfig> | null): PomoConfig {
  const value = raw && typeof raw === 'object' ? raw : {};
  const reminderTime = typeof value.reminderTime === 'string' && /^\d{2}:\d{2}$/.test(value.reminderTime)
    ? value.reminderTime
    : DEFAULT_POMO_CONFIG.reminderTime;
  return {
    focusMin: clampInt(value.focusMin, DEFAULT_POMO_CONFIG.focusMin, 1, 180),
    shortMin: clampInt(value.shortMin, DEFAULT_POMO_CONFIG.shortMin, 1, 60),
    longMin: clampInt(value.longMin, DEFAULT_POMO_CONFIG.longMin, 1, 120),
    sound: typeof value.sound === 'boolean' ? value.sound : DEFAULT_POMO_CONFIG.sound,
    switchAlert: typeof value.switchAlert === 'boolean' ? value.switchAlert : DEFAULT_POMO_CONFIG.switchAlert,
    reminderTime,
  };
}

/** Small WebAudio ding; no external files/CDN. Silently ignored if audio is unavailable. */
export function playDing(): void {
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
    window.setTimeout(() => { void ctx.close().catch(() => {}); }, 900);
  } catch { /* audio permission/device unavailable: never break the timer */ }
}
