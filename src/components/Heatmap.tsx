import { dateStr } from '../lib/date';
import type { FocusLog } from '../types';

export function Heatmap({ logs, weeks = 14 }: { logs: FocusLog[]; weeks?: number }) {
  const map = new Map<string, number>();
  for (const l of logs) map.set(l.date, (map.get(l.date) ?? 0) + l.minutes);
  const total = weeks * 7;
  const cols = [];
  for (let w = 0; w < weeks; w++) {
    const cells = [];
    for (let d = 0; d < 7; d++) {
      const ds = dateStr(-(total - 1 - (w * 7 + d)));
      const mins = map.get(ds) ?? 0;
      const lv = mins === 0 ? 0 : mins < 25 ? 1 : mins < 50 ? 2 : mins < 90 ? 3 : 4;
      cells.push(<div key={ds} className={`heat-cell heat-${lv}`} title={`${ds} · 专注 ${mins} 分钟`} />);
    }
    cols.push(<div className="heat-col" key={w}>{cells}</div>);
  }
  return <div className="heat-grid" aria-label="专注热力图">{cols}</div>;
}
