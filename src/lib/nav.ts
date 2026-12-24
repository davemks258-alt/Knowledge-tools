import type { ViewId } from '../types';

export const DEFAULT_NAV_ORDER: ViewId[] = [
  'dashboard', 'focus', 'review', 'collect', 'knowledge', 'library', 'ai', 'reflect',
];

export const NAV_LABELS: Record<ViewId, string> = {
  dashboard: '中枢',
  focus: '番茄钟',
  review: '今日复习',
  collect: '收集',
  knowledge: '知识',
  library: '资料',
  ai: 'AI 学伴',
  reflect: '复盘与疑惑',
};

/** Keeps saved preferences forward-compatible: only valid, unique ids; appends newly added sections. */
export function resolveNavOrder(raw: unknown): ViewId[] {
  const valid = new Set<string>(DEFAULT_NAV_ORDER);
  const saved = Array.isArray(raw)
    ? raw.filter((v): v is ViewId => typeof v === 'string' && valid.has(v))
    : [];
  const unique = Array.from(new Set(saved));
  return [...unique, ...DEFAULT_NAV_ORDER.filter(id => !unique.includes(id))];
}
