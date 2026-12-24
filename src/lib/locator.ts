/** Human-friendly label for machine locators such as p:3 or ch:1:off:240. */
export function prettyLocator(locator: string): string {
  if (!locator) return '';
  const p = locator.match(/^p:(\d+)$/);
  if (p) return `第 ${p[1]} 页`;
  const ch = locator.match(/^ch:(\d+)(?::off:\d+)?$/);
  if (ch) return `第 ${Number(ch[1]) + 1} 章`;
  return locator;
}

export function pdfLocator(page: number): string {
  return `p:${Math.max(1, Math.floor(page))}`;
}

export function chapterLocator(chapterIndex: number, offset?: number): string {
  const base = `ch:${Math.max(0, Math.floor(chapterIndex))}`;
  return typeof offset === 'number' && Number.isFinite(offset) ? `${base}:off:${Math.max(0, Math.floor(offset))}` : base;
}

export function parseLocator(locator: string): { kind: 'pdf' | 'chapter' | 'none'; page?: number; chapter?: number; offset?: number } {
  const p = locator.match(/^p:(\d+)$/);
  if (p) return { kind: 'pdf', page: Number(p[1]) };
  const ch = locator.match(/^ch:(\d+)(?::off:(\d+))?$/);
  if (ch) return { kind: 'chapter', chapter: Number(ch[1]), offset: ch[2] ? Number(ch[2]) : 0 };
  return { kind: 'none' };
}
