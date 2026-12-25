import type { KnowledgeMap, KnowledgeMapTheme, ThemeId } from '../types';
import { THEMES } from '../types';

export const DEFAULT_KNOWLEDGE_MAP_ID = 'map_default';
export const DEFAULT_KNOWLEDGE_MAP_NAME = '我的知识网';
export const SAMPLE_KNOWLEDGE_MAP_NAME = '示例知识网';

/** Fixed palette: each map picks a label color; it never replaces the app theme. */
export const KNOWLEDGE_MAP_COLORS = [
  '#C83226', // 红
  '#D97706', // 橙
  '#CA8A04', // 黄
  '#3D7A47', // 绿
  '#0F766E', // 青
  '#2563EB', // 蓝
  '#7C3AED', // 紫
  '#BE185D', // 粉
];
export const KNOWLEDGE_MAP_COLOR_NAMES = ['红', '橙', '黄', '绿', '青', '蓝', '紫', '粉'];

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

export function isKnowledgeMapTheme(value: unknown): value is KnowledgeMapTheme {
  return value === 'inherit' || THEMES.some(t => t.id === value);
}

export function resolveMapTheme(theme: KnowledgeMapTheme | undefined): ThemeId | null {
  if (!theme || theme === 'inherit') return null;
  return THEMES.some(t => t.id === theme) ? theme : null;
}

export function makeDefaultKnowledgeMap(name = DEFAULT_KNOWLEDGE_MAP_NAME, color = KNOWLEDGE_MAP_COLORS[0]): KnowledgeMap {
  return { id: DEFAULT_KNOWLEDGE_MAP_ID, name, color, theme: 'inherit' };
}

export function nextMapColor(maps: KnowledgeMap[]): string {
  const used = new Set(maps.map(m => m.color.toLowerCase()));
  return KNOWLEDGE_MAP_COLORS.find(c => !used.has(c.toLowerCase())) ?? KNOWLEDGE_MAP_COLORS[maps.length % KNOWLEDGE_MAP_COLORS.length];
}

export function knowledgeMapThemeLabel(theme: KnowledgeMapTheme | undefined): string {
  if (!theme || theme === 'inherit') return '跟随全局主题';
  return THEMES.find(t => t.id === theme)?.name ?? '跟随全局主题';
}
