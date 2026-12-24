import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown, ArrowUp, Check, Clock3, Flame, ListTodo, Pause, Pencil, Play, Plus, RotateCcw, Square, Trash2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useFocusStore } from '../store/focusStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { Icon } from '../components/Icon';
import { Heatmap } from '../components/Heatmap';
import { dateStr, relDate } from '../lib/date';
import { fmtSec } from '../lib/format';
import { FOCUS_MODES, resolvePomoConfig } from '../lib/pomo';
import type { PomoConfig, Task } from '../types';

type FocusTab = 'todos' | 'calendar' | 'heatmap';
type TaskSort = 'order' | 'priority' | 'tag' | 'duration';

const PRIORITY_LABEL: Record<Task['priority'], string> = { high: '高优先级', med: '中优先级', low: '低优先级' };
const PRIORITY_RANK: Record<Task['priority'], number> = { high: 0, med: 1, low: 2 };
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

interface TaskForm {
  title: string;
  tag: string;
  est: string;
  duration: string;
  priority: Task['priority'];
  nodeId: string;
}

const EMPTY_FORM: TaskForm = { title: '', tag: '学习', est: '1', duration: '25', priority: 'med', nodeId: '' };

export function FocusPage() {
  const tasks = useAppStore(s => s.tasks);
  const nodes = useAppStore(s => s.nodes);
  const focusLogs = useAppStore(s => s.focusLogs);
  const prefs = useAppStore(s => s.prefs);
  const addTask = useAppStore(s => s.addTask);
  const updateTask = useAppStore(s => s.updateTask);
  const deleteTask = useAppStore(s => s.deleteTask);
  const moveTask = useAppStore(s => s.moveTask);
  const toggleTask = useAppStore(s => s.toggleTask);
  const restoreTrash = useAppStore(s => s.restoreTrash);
  const setPref = useAppStore(s => s.setPref);
  const setView = useAppStore(s => s.setView);
  const selectNode = useAppStore(s => s.selectNode);

  const mode = useFocusStore(s => s.mode);
  const taskId = useFocusStore(s => s.taskId);
  const totalSec = useFocusStore(s => s.totalSec);
  const remainingSec = useFocusStore(s => s.remainingSec);
  const running = useFocusStore(s => s.running);
  const setMode = useFocusStore(s => s.setMode);
  const startTask = useFocusStore(s => s.startTask);
  const toggle = useFocusStore(s => s.toggle);
  const reset = useFocusStore(s => s.reset);
  const complete = useFocusStore(s => s.complete);

  const config = resolvePomoConfig(prefs.pomo);
  const [tab, setTab] = useState<FocusTab>('todos');
  const [sort, setSort] = useState<TaskSort>('order');
  const [tagFilter, setTagFilter] = useState('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<TaskForm>(() => ({ ...EMPTY_FORM, duration: String(resolvePomoConfig(prefs.pomo).focusMin) }));
  const [sessionNote, setSessionNote] = useState('');
  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState(dateStr(0));

  const selectedTask = tasks.find(t => t.id === taskId) ?? null;
  const isCountup = mode === 'countup';
  const elapsedSec = isCountup ? remainingSec : Math.max(0, totalSec - remainingSec);
  const progress = isCountup ? 0 : totalSec > 0 ? Math.min(1, elapsedSec / totalSec) : 0;
  const canComplete = elapsedSec > 0;
  const ringRadius = 92;
  const ringCircumference = 2 * Math.PI * ringRadius;

  const tags = useMemo(() => Array.from(new Set(tasks.map(t => t.tag).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'zh-CN')), [tasks]);

  const filteredTasks = useMemo(() => {
    const list = tasks.filter(t => tagFilter === 'all' || t.tag === tagFilter);
    return [...list].sort((a, b) => {
      if (sort === 'priority') return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.order - b.order;
      if (sort === 'tag') return a.tag.localeCompare(b.tag, 'zh-CN') || a.order - b.order;
      if (sort === 'duration') return a.duration - b.duration || a.order - b.order;
      return a.order - b.order;
    });
  }, [tasks, tagFilter, sort]);

  const minutesByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const log of focusLogs) map.set(log.date, (map.get(log.date) ?? 0) + log.minutes);
    return map;
  }, [focusLogs]);

  const today = dateStr(0);
  const todayMin = minutesByDate.get(today) ?? 0;
  let weekMin = 0;
  for (let i = -6; i <= 0; i++) weekMin += minutesByDate.get(dateStr(i)) ?? 0;
  const totalMinutes = focusLogs.reduce((sum, log) => sum + log.minutes, 0);

  const tagTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const log of focusLogs) {
      const tag = log.tag || '学习';
      map.set(tag, (map.get(tag) ?? 0) + log.minutes);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [focusLogs]);

  const calendar = useMemo(() => {
    const base = new Date();
    base.setDate(1);
    base.setMonth(base.getMonth() + monthOffset);
    const year = base.getFullYear();
    const month = base.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ day: number | null; date: string; minutes: number }> = [];
    for (let i = 0; i < firstWeekday; i++) cells.push({ day: null, date: '', minutes: 0 });
    for (let d = 1; d <= days; d++) {
      const ds = `${year}-${pad2(month + 1)}-${pad2(d)}`;
      cells.push({ day: d, date: ds, minutes: minutesByDate.get(ds) ?? 0 });
    }
    return { year, month, cells };
  }, [monthOffset, minutesByDate]);

  const dayLogs = useMemo(
    () => focusLogs.filter(l => l.date === selectedDate).sort((a, b) => b.time.localeCompare(a.time)),
    [focusLogs, selectedDate],
  );

  useEffect(() => {
    if (tagFilter !== 'all' && !tags.includes(tagFilter)) setTagFilter('all');
  }, [tags, tagFilter]);

  useEffect(() => {
    setForm(prev => (editingId ? prev : { ...prev, duration: String(config.focusMin) }));
    // only follow config default when NOT editing a task
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.focusMin]);

  const updatePomo = (patch: Partial<PomoConfig>) => setPref('pomo', { ...config, ...patch });

  const resetForm = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, tag: form.tag || '学习', duration: String(config.focusMin), priority: 'med', nodeId: '' });
  };

  const saveTask = () => {
    const title = form.title.trim();
    if (!title) { toast('请填写任务名称', { tone: 'danger' }); return; }
    const payload = {
      title,
      tag: form.tag.trim() || '学习',
      est: Math.min(50, Math.max(1, Number(form.est) || 1)),
      duration: Math.min(240, Math.max(1, Number(form.duration) || config.focusMin)),
      priority: form.priority,
      nodeId: form.nodeId,
    };
    if (editingId) {
      updateTask(editingId, payload);
      toast('已保存待办修改');
    } else {
      const id = addTask(payload);
      if (!id) { toast('添加待办失败', { tone: 'danger' }); return; }
      toast('已添加待办');
    }
    setEditingId(null);
    setForm({ ...EMPTY_FORM, duration: String(config.focusMin) });
  };

  const startEdit = (task: Task) => {
    setEditingId(task.id);
    setForm({
      title: task.title, tag: task.tag, est: String(task.est), duration: String(task.duration),
      priority: task.priority, nodeId: task.nodeId,
    });
    setTab('todos');
  };

  const handleDeleteTask = async (task: Task) => {
    const ok = await confirmAction({
      title: '把这条待办移入回收站？',
      message: `确定删除待办「${task.title}」吗？`,
      detail: '待办会移入「收集 → 回收站」，可以恢复；已有的专注记录不会被删除。',
      confirmLabel: '移入回收站',
      tone: 'danger',
    });
    if (!ok) return;
    const trashId = deleteTask(task.id);
    if (trashId) {
      toast('已移入回收站', { actionLabel: '撤销', onAction: () => { restoreTrash(trashId); toast('已恢复待办'); } });
    }
    if (editingId === task.id) resetForm();
  };

  const handleStartTask = (task: Task) => {
    startTask(task.id);
    setSessionNote('');
    toast(`开始专注：${task.title}`);
  };

  const handleComplete = () => {
    const mins = complete(sessionNote);
    setSessionNote('');
    if (mins > 0) toast(`已记录 ${mins} 分钟专注${selectedTask ? `到「${selectedTask.title}」` : ''}`);
    else toast('还没有进行中的计时；先点「开始专注」吧');
  };

  const jumpToNode = (nodeId: string) => {
    if (!nodes.some(n => n.id === nodeId)) return;
    selectNode(nodeId);
    setView('knowledge');
  };

  const pomoCard = (
    <section className="card pomo-timer">
      <div className="row-wrap pomo-mode-row" role="tablist" aria-label="计时模式">
        {FOCUS_MODES.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={mode === item.id}
            className={`btn btn-sm${mode === item.id ? ' btn-brand' : ''}`}
            data-focus-mode={item.id}
            onClick={() => setMode(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className={`pomo-ring ${mode}`}>
        <svg viewBox="0 0 220 220" width="220" height="220" aria-hidden="true">
          <circle cx="110" cy="110" r={ringRadius} className="pomo-ring-track" />
          {!isCountup && (
            <circle
              cx="110" cy="110" r={ringRadius} className="pomo-ring-value"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringCircumference * (1 - progress)}
            />
          )}
        </svg>
        <div className="pomo-ring-center">
          <div className="pomo-time">{fmtSec(remainingSec)}</div>
          <div className="t-cap">
            {isCountup ? '正计时（已进行）' : mode === 'focus' ? '专注倒计时' : mode === 'short' ? '短休倒计时' : '长休倒计时'}
          </div>
        </div>
      </div>

      <div className="focus-task-box section-inset">
        <div className="t-cap">当前绑定待办</div>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{selectedTask?.title ?? '自由专注'}</div>
        {selectedTask?.nodeId && nodes.some(n => n.id === selectedTask.nodeId) && (
          <button type="button" className="pill pill-info" style={{ border: 'none', marginTop: 4, cursor: 'pointer' }}
            onClick={() => { if (selectedTask.nodeId) jumpToNode(selectedTask.nodeId); }}>
            {nodes.find(n => n.id === selectedTask.nodeId)?.title}
          </button>
        )}
      </div>

      <div className="pomo-actions">
        <button type="button" id="pomo-toggle-btn" className="btn btn-brand" onClick={toggle}>
          <Icon icon={running ? Pause : Play} size={16} /> {running ? '暂停' : elapsedSec > 0 ? '继续' : '开始专注'}
        </button>
        <button type="button" className="btn btn-ok" disabled={!canComplete} onClick={handleComplete}>
          <Icon icon={Square} size={15} /> 完成
        </button>
        <button type="button" className="btn" onClick={reset}>
          <Icon icon={RotateCcw} size={15} /> 重置
        </button>
      </div>
      <input
        id="pomo-session-note"
        className="input"
        style={{ marginTop: 10 }}
        placeholder="这一轮的一句话收获（完成后记入专注记录，可留空）"
        value={sessionNote}
        onChange={e => setSessionNote(e.target.value)}
        aria-label="这一轮的一句话收获"
      />

      <details className="pomo-settings">
        <summary className="t-cap" style={{ fontWeight: 700, cursor: 'pointer' }}>计时参数与提醒设置</summary>
        <div className="pomo-settings-grid">
          <label className="field-lbl">专注(分)
            <input className="input" type="number" min={1} max={180} value={config.focusMin}
              onChange={e => updatePomo({ focusMin: Math.min(180, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
          </label>
          <label className="field-lbl">短休(分)
            <input className="input" type="number" min={1} max={60} value={config.shortMin}
              onChange={e => updatePomo({ shortMin: Math.min(60, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
          </label>
          <label className="field-lbl">长休(分)
            <input className="input" type="number" min={1} max={120} value={config.longMin}
              onChange={e => updatePomo({ longMin: Math.min(120, Math.max(1, Math.round(Number(e.target.value) || 1))) })} />
          </label>
          <label className="field-lbl">每日定时提醒
            <input className="input" type="time" value={config.reminderTime}
              onChange={e => updatePomo({ reminderTime: e.target.value })} />
          </label>
        </div>
        <div className="row-wrap" style={{ marginTop: 8 }}>
          <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={config.sound} onChange={e => updatePomo({ sound: e.target.checked })} />
            <span className="t-cap">计时结束/每日提醒时响铃</span>
          </label>
          <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={config.switchAlert} onChange={e => updatePomo({ switchAlert: e.target.checked })} />
            <span className="t-cap">专注期间切换窗口时提醒</span>
          </label>
        </div>
        <div className="t-cap" style={{ marginTop: 6 }}>
          提醒只在桌面应用开着时有效（Windows 桌面版关闭应用后不能发系统通知）。参数修改后请点「重置」或开始下一轮生效。
        </div>
      </details>
    </section>
  );

  return (
    <div>
      <div className="page-head" style={{ marginBottom: 14 }}>
        <div>
          <div className="eyebrow">专注 · 番茄工作法</div>
          <h1 className="t-title">番茄钟</h1>
          <div className="t-meta" style={{ maxWidth: '65ch', marginTop: 4 }}>
            待办清单、专注计时、日历时间轴和数据热力图都在这里；待办可绑定知识节点，专注结束会把投入时长累计到该节点。
          </div>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-brand" onClick={() => { setTab('todos'); setEditingId(null); }}>
            <Icon icon={Plus} size={15} /> 新增待办
          </button>
        </div>
      </div>

      <div className="pomo-layout">
        <aside className="card pomo-side">
          <div className="t-card" style={{ marginBottom: 8 }}>番茄钟板块</div>
          <button type="button" className={`pomo-side-item${tab === 'todos' ? ' active' : ''}`} onClick={() => setTab('todos')}>
            <Icon icon={ListTodo} size={15} /> 待办清单 ({tasks.filter(t => !t.done).length})
          </button>
          <button type="button" className={`pomo-side-item${tab === 'calendar' ? ' active' : ''}`} onClick={() => setTab('calendar')}>
            <Icon icon={Clock3} size={15} /> 日历与时间轴
          </button>
          <button type="button" className={`pomo-side-item${tab === 'heatmap' ? ' active' : ''}`} onClick={() => setTab('heatmap')}>
            <Icon icon={Flame} size={15} /> 数据统计热力图
          </button>

          <div className="section-label" style={{ marginTop: 16 }}>按分类筛选待办</div>
          <button type="button" className={`pomo-tag-item${tagFilter === 'all' ? ' active' : ''}`} onClick={() => { setTagFilter('all'); setTab('todos'); }}>
            全部标签
          </button>
          {tags.map(tag => (
            <button key={tag} type="button" className={`pomo-tag-item${tagFilter === tag ? ' active' : ''}`}
              onClick={() => { setTagFilter(tag); setTab('todos'); }}>
              # {tag}
            </button>
          ))}

          <div className="section-inset t-cap" style={{ marginTop: 16, lineHeight: 1.8 }}>
            提示：待办可绑定知识节点；专注结束在「完成」时自动累计该节点投入时长，并把这轮「一句话收获」记入专注记录。未完成的待办会保留在清单里。
          </div>
        </aside>

        <div className="pomo-main">
          {tab === 'todos' && (
            <div className="pomo-todos-layout">
              {pomoCard}

              <section className="card pomo-tasks">
                <div className="card-head" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <div className="t-card">待办清单</div>
                    <div className="t-cap">待完成 {tasks.filter(t => !t.done).length} 条 · 全部 {tasks.length} 条</div>
                  </div>
                  <select className="select" style={{ width: 140, minHeight: 32, fontSize: 12 }} value={sort}
                    onChange={e => setSort(e.target.value as TaskSort)} aria-label="排序方式">
                    <option value="order">排序：手动顺序</option>
                    <option value="priority">排序：优先级</option>
                    <option value="tag">排序：分类标签</option>
                    <option value="duration">排序：单次时长</option>
                  </select>
                </div>

                <div className="section-inset pomo-task-form">
                  <div className="pomo-task-form-top">
                    <label className="field-lbl grow">任务名称
                      <input
                        id="task-title-input" className="input" placeholder="例如：读完《线性代数》第 3 章并做笔记"
                        value={form.title} onChange={e => setForm({ ...form, title: e.target.value })}
                        onKeyDown={e => { if (e.key === 'Enter') saveTask(); }}
                      />
                    </label>
                    <button type="button" id="task-add-btn" className="btn btn-brand" onClick={saveTask}>
                      <Icon icon={editingId ? Check : Plus} size={15} /> {editingId ? '保存修改' : '添加待办'}
                    </button>
                  </div>
                  <div className="pomo-form-grid">
                    <label className="field-lbl">分类标签
                      <input id="task-tag-input" className="input" list="task-tag-suggestions" placeholder="学习 / AI / 设计…"
                        value={form.tag} onChange={e => setForm({ ...form, tag: e.target.value })} />
                    </label>
                    <label className="field-lbl">预计循环(轮)
                      <input id="task-est-input" className="input" type="number" min={1} max={50} value={form.est}
                        onChange={e => setForm({ ...form, est: e.target.value })} />
                    </label>
                    <label className="field-lbl">单次时长(分)
                      <input id="task-duration-input" className="input" type="number" min={1} max={240} value={form.duration}
                        onChange={e => setForm({ ...form, duration: e.target.value })} />
                    </label>
                    <label className="field-lbl">优先级
                      <select id="task-priority-input" className="select" value={form.priority}
                        onChange={e => setForm({ ...form, priority: e.target.value as Task['priority'] })}>
                        <option value="high">高优先级</option>
                        <option value="med">中优先级</option>
                        <option value="low">低优先级</option>
                      </select>
                    </label>
                    <label className="field-lbl">关联知识节点
                      <select id="task-node-input" className="select" value={form.nodeId}
                        onChange={e => setForm({ ...form, nodeId: e.target.value })}>
                        <option value="">不关联</option>
                        {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
                      </select>
                    </label>
                  </div>
                  <datalist id="task-tag-suggestions">
                    {['学习', 'AI', '设计', '数学', '方法论'].concat(tags).filter((v, i, a) => a.indexOf(v) === i).map(t => <option key={t} value={t} />)}
                  </datalist>
                  {editingId && (
                    <div className="row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
                      <button type="button" className="btn btn-sm btn-quiet" onClick={resetForm}>取消修改</button>
                    </div>
                  )}
                  <div className="t-cap" style={{ marginTop: 6 }}>
                    选「排序：优先级 / 标签 / 时长」只是临时查看；上移/下移需在手动顺序且无标签筛选时使用。
                  </div>
                </div>

                <div className="pomo-task-list">
                  {filteredTasks.map(task => {
                    const node = task.nodeId ? nodes.find(n => n.id === task.nodeId) : undefined;
                    const reorderDisabled = sort !== 'order' || tagFilter !== 'all';
                    return (
                      <div key={task.id} className={`pomo-task${task.done ? ' done' : ''}`} data-task-id={task.id}>
                        <input type="checkbox" checked={task.done} onChange={() => toggleTask(task.id)} aria-label={`完成待办 ${task.title}`} />
                        <div className="pomo-task-body">
                          <div className="pomo-task-title">{task.title}</div>
                          <div className="row-wrap pomo-task-badges">
                            <span className={`pill pomo-priority-${task.priority}`}>{PRIORITY_LABEL[task.priority]}</span>
                            <span className="pill">{task.tag}</span>
                            <span className="t-cap">循环 {Math.min(task.donePomo, task.est)}/{task.est} 轮 · {task.duration} 分</span>
                            {node && (
                              <button type="button" className="pill pill-info" style={{ border: 'none', cursor: 'pointer' }}
                                onClick={() => jumpToNode(node.id)} title="打开知识节点">
                                {node.title}
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="pomo-task-actions">
                          <button type="button" className="btn btn-sm btn-brand" title="绑定并开始专注" aria-label={`开始专注 ${task.title}`}
                            onClick={() => handleStartTask(task)}><Icon icon={Play} size={14} /></button>
                          <button type="button" className="btn btn-sm" title="上移" aria-label="上移" disabled={reorderDisabled}
                            onClick={() => moveTask(task.id, -1)}><Icon icon={ArrowUp} size={14} /></button>
                          <button type="button" className="btn btn-sm" title="下移" aria-label="下移" disabled={reorderDisabled}
                            onClick={() => moveTask(task.id, 1)}><Icon icon={ArrowDown} size={14} /></button>
                          <button type="button" className="btn btn-sm" title="编辑" aria-label={`编辑 ${task.title}`}
                            onClick={() => startEdit(task)}><Icon icon={Pencil} size={14} /></button>
                          <button type="button" className="btn btn-sm btn-quiet" title="删除（移入回收站）" aria-label={`删除 ${task.title}`}
                            onClick={() => { void handleDeleteTask(task); }}><Icon icon={Trash2} size={14} /></button>
                        </div>
                      </div>
                    );
                  })}
                  {!filteredTasks.length && (
                    <div className="empty">
                      {tasks.length ? '这个标签下暂无待办，换个标签或「全部标签」。' : '还没有待办：在上面的表单填好任务名称，点「添加待办」。'}
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {tab === 'calendar' && (
            <div className="pomo-cal-grid">
              <section className="card">
                <div className="between" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
                  <div className="t-card">{calendar.year} 年 {calendar.month + 1} 月</div>
                  <div className="row">
                    <button type="button" className="btn btn-sm" onClick={() => setMonthOffset(v => v - 1)} aria-label="上个月">‹ 上月</button>
                    <button type="button" className="btn btn-sm" onClick={() => { setMonthOffset(0); setSelectedDate(today); }}>今天</button>
                    <button type="button" className="btn btn-sm" onClick={() => setMonthOffset(v => v + 1)} aria-label="下个月">下月 ›</button>
                  </div>
                </div>
                <div className="pomo-cal-weekdays">
                  {WEEKDAYS.map(w => <span key={w} className="t-cap">{w}</span>)}
                </div>
                <div className="pomo-cal-grid-days">
                  {calendar.cells.map((cell, i) => cell.day === null
                    ? <span key={`blank-${i}`} className="pomo-cal-day blank" />
                    : (
                      <button key={cell.date} type="button"
                        className={`pomo-cal-day${cell.date === selectedDate ? ' selected' : ''}${cell.date === today ? ' today' : ''}${cell.minutes ? ' has-data' : ''}`}
                        onClick={() => setSelectedDate(cell.date)} title={cell.minutes ? `${cell.date} 专注 ${cell.minutes} 分钟` : cell.date}>
                        <span>{cell.day}</span>
                        {cell.minutes > 0 && <small>{cell.minutes}m</small>}
                      </button>
                    ))}
                </div>
                <div className="t-cap" style={{ marginTop: 8 }}>日历显示每天的专注分钟数（来自专注记录）；点日期看当天时间轴。</div>
              </section>

              <section className="card">
                <div className="card-head">
                  <div className="t-card">{relDate(selectedDate)} · {selectedDate} 时间轴</div>
                  <span className="pill pill-info">{dayLogs.reduce((sum, l) => sum + l.minutes, 0)} 分钟</span>
                </div>
                {dayLogs.map(log => (
                  <div key={log.id} className="pomo-timeline-row">
                    <span className="mono t-cap">{log.time}</span>
                    <div className="grow">
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{log.task} <span className="pill">{log.tag || '学习'}</span></div>
                      {log.note && <div className="t-cap">收获：{log.note}</div>}
                    </div>
                    <span className="pill pill-ok">{log.minutes} 分</span>
                  </div>
                ))}
                {!dayLogs.length && <div className="empty">这一天还没有专注记录。去「待办清单」开始一轮专注吧。</div>}
              </section>
            </div>
          )}

          {tab === 'heatmap' && (
            <div className="form-stack" style={{ gap: 16 }}>
              <div className="grid-3">
                <div className="card metric-card"><div className="metric-top"><span className="t-cap">今日专注</span><span className="metric-icon"><Icon icon={Clock3} /></span></div><div className="t-metric">{todayMin}<span style={{ fontSize: 14, fontWeight: 600 }}> 分钟</span></div></div>
                <div className="card metric-card"><div className="metric-top"><span className="t-cap">本周累计</span><span className="metric-icon"><Icon icon={Flame} /></span></div><div className="t-metric">{weekMin}<span style={{ fontSize: 14, fontWeight: 600 }}> 分钟</span></div></div>
                <div className="card metric-card"><div className="metric-top"><span className="t-cap">历史总计</span><span className="metric-icon"><Icon icon={ListTodo} /></span></div><div className="t-metric">{totalMinutes}<span style={{ fontSize: 14, fontWeight: 600 }}> 分钟</span></div></div>
              </div>
              <section className="card">
                <div className="card-head"><div className="t-card">专注热力图</div><span className="t-cap">每格一天 · 颜色越深专注越多</span></div>
                <Heatmap logs={focusLogs} weeks={16} />
              </section>
              <section className="card">
                <div className="card-head"><div className="t-card">按分类统计专注时长</div><span className="t-cap">{focusLogs.length} 条专注记录</span></div>
                {!tagTotals.length && <div className="empty">还没有专注记录；完成一轮专注后这里会出现统计。</div>}
                {tagTotals.map(([tag, minutes]) => {
                  const pct = totalMinutes ? Math.round((minutes / totalMinutes) * 100) : 0;
                  return (
                    <div key={tag} style={{ marginBottom: 10 }}>
                      <div className="between"><b style={{ fontSize: 13 }}>{tag}</b><span className="t-cap">{minutes} 分钟 · {pct}%</span></div>
                      <div style={{ height: 7, background: 'var(--surface)', borderRadius: 3, overflow: 'hidden', marginTop: 4 }}>
                        <div style={{ width: `${pct}%`, height: '100%', background: 'var(--brand)' }} />
                      </div>
                    </div>
                  );
                })}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
