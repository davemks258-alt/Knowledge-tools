import { useState } from 'react';
import { Check, Copy, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { Icon } from '../components/Icon';
import { relDate } from '../lib/date';

export function ReflectPage() {
  const reflections = useAppStore(s => s.reflections);
  const doubts = useAppStore(s => s.doubts);
  const addReflection = useAppStore(s => s.addReflection);
  const updateReflection = useAppStore(s => s.updateReflection);
  const deleteReflection = useAppStore(s => s.deleteReflection);
  const addDoubt = useAppStore(s => s.addDoubt);
  const solveDoubt = useAppStore(s => s.solveDoubt);
  const deleteDoubt = useAppStore(s => s.deleteDoubt);
  const doubtToNode = useAppStore(s => s.doubtToNode);
  const setView = useAppStore(s => s.setView);

  const [period, setPeriod] = useState('日复盘');
  const [good, setGood] = useState('');
  const [stuck, setStuck] = useState('');
  const [next, setNext] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const [doubtText, setDoubtText] = useState('');
  const [solvingId, setSolvingId] = useState<string | null>(null);
  const [solveAns, setSolveAns] = useState('');

  const resetReflectionForm = () => {
    setEditingId(null);
    setPeriod('日复盘');
    setGood('');
    setStuck('');
    setNext('');
  };

  const saveReflection = () => {
    if (!good.trim() && !stuck.trim() && !next.trim()) {
      toast('至少写一条复盘内容再保存', { tone: 'danger' });
      return;
    }
    const input = { period, good: good.trim(), stuck: stuck.trim(), next: next.trim() };
    if (editingId) {
      updateReflection(editingId, input);
      toast('已保存复盘修改');
    } else {
      addReflection(input);
      toast('已保存复盘日记');
    }
    resetReflectionForm();
  };

  const startEditReflection = (id: string) => {
    const item = reflections.find(r => r.id === id);
    if (!item) return;
    setEditingId(id);
    setPeriod(item.period || '日复盘');
    setGood(item.good);
    setStuck(item.stuck);
    setNext(item.next);
  };

  const removeReflection = async (id: string) => {
    const item = reflections.find(r => r.id === id);
    const ok = await confirmAction({
      title: '删除这篇复盘？',
      message: `确定删除${item ? ` ${item.date} 的「${item.period}」` : '这篇复盘'}吗？`,
      detail: '删除后无法恢复；已记录的经验事件不会回退。',
      confirmLabel: '确认删除复盘',
      tone: 'danger',
    });
    if (!ok) return;
    deleteReflection(id);
    if (editingId === id) resetReflectionForm();
    toast('已删除复盘');
  };

  const removeDoubt = async (id: string, question: string) => {
    const ok = await confirmAction({
      title: '删除这条疑惑？',
      message: `确定删除疑惑「${question}」吗？`,
      detail: '删除后无法恢复；如果已经挂成了知识节点，那个节点会保留。',
      confirmLabel: '确认删除疑惑',
      tone: 'danger',
    });
    if (!ok) return;
    deleteDoubt(id);
    toast('已删除疑惑');
  };

  const submitDoubt = () => {
    const q = doubtText.trim();
    if (!q) return;
    const id = addDoubt(q);
    if (id) { setDoubtText(''); toast('已记入疑惑清单'); }
  };

  const copySocratic = async (question: string) => {
    const text = `我想弄明白这个问题：「${question}」。请用苏格拉底式提问引导我，每次只问一个关键问题，不要直接给答案。`;
    try {
      if (!navigator.clipboard) throw new Error('当前窗口不支持剪贴板');
      await navigator.clipboard.writeText(text);
      toast('已复制苏格拉底式提问，可粘贴给 AI');
    } catch (e) {
      toast(`复制失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    }
  };

  const attachDoubt = (id: string) => {
    const nodeId = doubtToNode(id);
    if (!nodeId) return;
    setView('knowledge');
    toast('已挂到知识图并打开对应节点');
  };

  return (
    <div>
      <div className="page-head" style={{ marginBottom: 14 }}>
        <div>
          <div className="eyebrow">复盘 · 疑惑追踪</div>
          <h1 className="t-title">复盘与疑惑</h1>
          <div className="t-meta" style={{ maxWidth: '65ch', marginTop: 4 }}>
            每天/每周写下做对了什么、卡在哪里、下一步做什么；暂时想不通的问题先放进疑惑清单，之后再解开或挂到知识图。
          </div>
        </div>
      </div>

      <div className="grid-2 reflect-grid" style={{ alignItems: 'start' }}>
        <div className="form-stack" style={{ gap: 16 }}>
          <section className="card" id="reflection-editor">
            <div className="card-head">
              <div className="t-card">{editingId ? '编辑复盘日记' : '复盘日记（日 / 周）'}</div>
              {editingId && <span className="pill pill-info">正在编辑</span>}
            </div>
            <div className="form-stack">
              <label className="field-lbl">复盘周期
                <select id="reflection-period" className="select" style={{ width: 160 }} value={period} onChange={e => setPeriod(e.target.value)}>
                  <option value="日复盘">日复盘</option>
                  <option value="周复盘">周复盘</option>
                </select>
              </label>
              <label className="field-lbl">今天/本周做对了什么？
                <textarea id="reflection-good" className="textarea" style={{ minHeight: 64 }} placeholder="哪些做法有效？哪些理解了？" value={good} onChange={e => setGood(e.target.value)} />
              </label>
              <label className="field-lbl">卡在哪里？有什么疑惑？
                <textarea id="reflection-stuck" className="textarea" style={{ minHeight: 64 }} placeholder="哪里还没想通？哪里效率低？" value={stuck} onChange={e => setStuck(e.target.value)} />
              </label>
              <label className="field-lbl">下一步具体行动？
                <textarea id="reflection-next" className="textarea" style={{ minHeight: 64 }} placeholder="明天/下周先做哪一件具体的事？" value={next} onChange={e => setNext(e.target.value)} />
              </label>
              <div className="row-wrap">
                <button type="button" id="reflection-save" className="btn btn-brand" onClick={saveReflection}>
                  <Icon icon={editingId ? Check : Plus} size={15} /> {editingId ? '保存修改' : '保存复盘'}
                </button>
                {editingId && (
                  <button type="button" className="btn btn-quiet" onClick={resetReflectionForm}><Icon icon={X} size={14} /> 取消编辑</button>
                )}
                <span className="t-cap">保存复盘会记录一条经验事件（首次 +20 XP）；支持 [[双链]] 自动建点。</span>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <div className="t-card">复盘历史（{reflections.length}）</div>
              <span className="t-cap">最新在前</span>
            </div>
            {reflections.map(item => (
              <div key={item.id} className="section-inset" style={{ marginBottom: 10 }} data-reflection-id={item.id}>
                <div className="between" style={{ marginBottom: 6, flexWrap: 'wrap' }}>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="pill pill-info">{item.period}</span>
                    <span className="t-cap mono">{item.date} · {relDate(item.date)}</span>
                  </span>
                  <span className="row" style={{ gap: 4 }}>
                    <button type="button" className="btn btn-sm btn-quiet" aria-label="编辑复盘" onClick={() => startEditReflection(item.id)}><Icon icon={Pencil} size={13} /></button>
                    <button type="button" className="btn btn-sm btn-quiet" aria-label="删除复盘" onClick={() => { void removeReflection(item.id); }}><Icon icon={Trash2} size={13} /></button>
                  </span>
                </div>
                {item.good && <div style={{ fontSize: 13.5, marginBottom: 3 }}><b>做对了：</b>{item.good}</div>}
                {item.stuck && <div style={{ fontSize: 13.5, marginBottom: 3 }}><b>卡点：</b>{item.stuck}</div>}
                {item.next && <div style={{ fontSize: 13.5 }}><b>下一步：</b>{item.next}</div>}
              </div>
            ))}
            {!reflections.length && <div className="empty">还没有复盘记录，从上面的表单开始写第一篇吧。</div>}
          </section>
        </div>

        <section className="card" id="doubt-panel">
          <div className="card-head">
            <div className="t-card">疑惑清单（待解 {doubts.filter(d => d.status !== 'solved').length} / 全部 {doubts.length}）</div>
            <span className="pill pill-info">想不通先记下来</span>
          </div>
          <div className="row-wrap" style={{ marginBottom: 10 }}>
            <input
              id="doubt-input" className="input grow" placeholder="写下暂时没想明白的问题…"
              value={doubtText} onChange={e => setDoubtText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') submitDoubt(); }}
            />
            <button type="button" id="doubt-add-btn" className="btn btn-brand" disabled={!doubtText.trim()} onClick={submitDoubt}>
              <Icon icon={Plus} size={15} /> 记疑惑
            </button>
          </div>
          <div className="t-cap" style={{ marginBottom: 10 }}>可写答案、挂到知识图、复制苏格拉底式提问给 AI 导师；已解决的疑惑也可以回来复习。</div>

          {doubts.map(d => {
            const solving = solvingId === d.id;
            return (
              <article key={d.id} className="section-inset" style={{ marginBottom: 10 }} data-doubt-id={d.id}>
                <div className="between" style={{ marginBottom: 6 }}>
                  <span className={`pill ${d.status === 'solved' ? 'pill-ok' : 'pill-warn'}`}>{d.status === 'solved' ? '已醒悟' : '待解'}</span>
                  <span className="t-cap mono">{d.date}</span>
                </div>
                <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 6, overflowWrap: 'anywhere' }}>{d.question}</div>
                {d.status === 'solved' && d.answer && (
                  <div className="section-inset" style={{ marginBottom: 8, borderLeft: '3px solid var(--sem-ok)', background: 'var(--surface)', fontSize: 13 }}>
                    <b>我的答案：</b>{d.answer}
                  </div>
                )}
                {solving ? (
                  <div className="form-stack" style={{ marginBottom: 8 }}>
                    <textarea
                      id="doubt-answer-input" className="textarea" style={{ minHeight: 64 }} autoFocus
                      placeholder="写下你的答案/理解…" value={solveAns} onChange={e => setSolveAns(e.target.value)}
                    />
                    <div className="row-wrap">
                      <button type="button" id="doubt-answer-save" className="btn btn-sm btn-ok" disabled={!solveAns.trim()}
                        onClick={() => { solveDoubt(d.id, solveAns); setSolvingId(null); setSolveAns(''); toast('已标记解决并记录经验'); }}>
                        <Icon icon={Check} size={14} /> 保存答案
                      </button>
                      <button type="button" className="btn btn-sm btn-quiet" onClick={() => { setSolvingId(null); setSolveAns(''); }}>取消</button>
                    </div>
                  </div>
                ) : (
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-sm btn-ok" onClick={() => { setSolvingId(d.id); setSolveAns(d.answer || ''); }}>
                      {d.status === 'solved' ? '修改答案' : '写下答案'}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => { attachDoubt(d.id); }}>挂到知识图</button>
                    <button type="button" className="btn btn-sm" onClick={() => { void copySocratic(d.question); }}><Icon icon={Copy} size={13} /> 苏格拉底提问</button>
                    <button type="button" className="btn btn-sm btn-quiet" style={{ marginLeft: 'auto' }} aria-label={`删除疑惑 ${d.question}`}
                      onClick={() => { void removeDoubt(d.id, d.question); }}>
                      <Icon icon={Trash2} size={13} />
                    </button>
                  </div>
                )}
              </article>
            );
          })}
          {!doubts.length && <div className="empty">暂无疑惑，学习状态很顺畅！遇到卡点就记下来。</div>}
        </section>
      </div>
    </div>
  );
}
