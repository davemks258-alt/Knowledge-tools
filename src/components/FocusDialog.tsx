import { useEffect } from 'react';
import { Pause, Play, RotateCcw, Square, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useFocusStore } from '../store/focusStore';
import { toast } from '../store/toastStore';
import { Icon } from './Icon';
import { fmtSec } from '../lib/format';
import { FOCUS_MODE_LABELS, resolvePomoConfig } from '../lib/pomo';

export function FocusDialog({
  initialTaskId,
  autoStart = false,
  onClose,
}: {
  initialTaskId: string | null;
  autoStart?: boolean;
  onClose: () => void;
}) {
  const tasks = useAppStore(s => s.tasks);
  const prefs = useAppStore(s => s.prefs);
  const mode = useFocusStore(s => s.mode);
  const taskId = useFocusStore(s => s.taskId);
  const totalSec = useFocusStore(s => s.totalSec);
  const remainingSec = useFocusStore(s => s.remainingSec);
  const running = useFocusStore(s => s.running);
  const syncTask = useFocusStore(s => s.syncTask);
  const setTask = useFocusStore(s => s.setTask);
  const toggle = useFocusStore(s => s.toggle);
  const reset = useFocusStore(s => s.reset);
  const complete = useFocusStore(s => s.complete);
  const config = resolvePomoConfig(prefs.pomo);

  useEffect(() => {
    syncTask(initialTaskId, autoStart);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedTask = tasks.find(t => t.id === taskId);
  const isCountup = mode === 'countup';
  const progress = isCountup ? 0 : totalSec > 0 ? Math.min(100, ((totalSec - remainingSec) / totalSec) * 100) : 0;
  const isBreak = mode === 'short' || mode === 'long';

  const handleComplete = () => {
    const minutes = complete();
    if (minutes > 0) toast(`已记录 ${minutes} 分钟专注`);
    else toast('休息结束，准备好后再开始下一轮专注');
    onClose();
  };

  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal small" role="dialog" aria-modal="true" aria-label="专注计时">
        <div className="modal-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>FOCUS SESSION · {FOCUS_MODE_LABELS[mode]}</div>
            <h2 className="t-sec m-0">{FOCUS_MODE_LABELS[mode]}计时</h2>
            <div className="t-meta">关闭窗口后，顶栏计时胶囊仍会继续走秒；完整番茄钟在顶部「番茄钟」板块</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭专注计时">
            <Icon icon={X} />
          </button>
        </div>

        <label className="field-lbl">
          当前任务（{FOCUS_MODE_LABELS[mode]}模式）
          <select
            className="select"
            value={taskId ?? ''}
            onChange={e => setTask(e.target.value || null)}
            disabled={running}
          >
            <option value="">自由{FOCUS_MODE_LABELS[mode]}（{mode === 'focus' ? `${config.focusMin} 分钟` : FOCUS_MODE_LABELS[mode]}）</option>
            {tasks.map(t => (
              <option key={t.id} value={t.id}>{t.title} · {t.done ? '已完成' : `${t.duration} 分钟`}</option>
            ))}
          </select>
        </label>

        <div className="focus-time">{fmtSec(remainingSec)}</div>
        <div className="t-cap" style={{ textAlign: 'center' }}>
          {isCountup
            ? `正计时已进行 ${Math.floor(remainingSec / 60)} 分 ${remainingSec % 60} 秒`
            : `已进行 ${Math.max(0, Math.floor((totalSec - remainingSec) / 60))} / ${Math.round(totalSec / 60)} 分钟`}
        </div>
        {!isCountup && (
          <div className="focus-progress" style={{ marginTop: 12 }}>
            <div style={{ width: `${progress}%` }} />
          </div>
        )}
        <div className="focus-task-box section-inset">
          <div className="t-cap">当前绑定</div>
          <div style={{ fontWeight: 700, fontSize: 13.5 }}>{selectedTask?.title ?? '自由专注'}</div>
        </div>

        <div className="focus-actions">
          <button type="button" className="btn btn-brand" onClick={toggle}>
            <Icon icon={running ? Pause : Play} /> {running ? '暂停' : remainingSec === totalSec || (isCountup && remainingSec === 0) ? '开始' : '继续'}
          </button>
          <button type="button" className="btn" onClick={reset}>
            <Icon icon={RotateCcw} /> 重置
          </button>
          <button type="button" className="btn btn-ok" onClick={handleComplete}>
            <Icon icon={Square} /> {isBreak ? '结束休息' : '完成并记录'}
          </button>
        </div>
        <div className="t-cap" style={{ marginTop: 8 }}>
          短休 {config.shortMin} 分钟 · 长休 {config.longMin} 分钟 · 提示音{config.sound ? '开' : '关'} · 更多设置去「番茄钟」页
        </div>
      </div>
    </div>
  );
}
