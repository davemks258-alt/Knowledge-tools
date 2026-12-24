export function dateStr(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isValidDateStr(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** Whole local-calendar days from `from` (default today) to `to`. Invalid dates return NaN. */
export function daysUntil(to: string, from: string = dateStr(0)): number {
  if (!isValidDateStr(to) || !isValidDateStr(from)) return NaN;
  const [ty, tm, td] = to.split('-').map(Number);
  const [fy, fm, fd] = from.split('-').map(Number);
  const a = Date.UTC(ty, tm - 1, td);
  const b = Date.UTC(fy, fm - 1, fd);
  return Math.round((a - b) / 86400000);
}

export function relDate(date: string): string {
  if (!date) return '';
  if (date === dateStr(0)) return '今天';
  if (date === dateStr(-1)) return '昨天';
  if (date === dateStr(-2)) return '前天';
  return date.length >= 10 ? date.slice(5, 10) : date;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function longDate(now = new Date()): string {
  return `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
}

export function clockTime(now = new Date()): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}
