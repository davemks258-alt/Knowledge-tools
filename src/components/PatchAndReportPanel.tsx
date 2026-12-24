import { useCallback, useEffect, useRef, useState } from 'react';
import { Award, Check, Copy, Download, GitPullRequest, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { getEvidence } from '../lib/evidence';
import { dateStr } from '../lib/date';
import { downloadBlob } from '../lib/misc';
import { toast } from '../store/toastStore';
import { Icon } from './Icon';
import { isTauriRuntime } from '../db/sqlite';
import {
  buildPatchDiff, enqueuePatch, loadEventSummary, loadPatchQueue, setPatchStatus,
  type EventSummary, type GraphPatchProposal,
} from '../db/m4';

const SAMPLE_PATCH = JSON.stringify({
  reason: '为机器学习补齐概率论前置与 1 道自测题',
  addNodes: [
    { title: '贝叶斯定理', type: 'concept', status: 'locked', prereqs: ['微积分基础'], tags: ['概率'] },
  ],
  addNotes: [
    { text: '建议结合 [[贝叶斯定理]] 理解垃圾邮件分类。', tag: 'AI建议' },
  ],
  addQuizzes: [
    { nodeTitle: '机器学习基础', q: '为什么学习率过大会导致模型不收敛？', a: '每次更新步子太大，会越过谷底来回震荡甚至发散。' },
  ],
}, null, 2);

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function normTitle(value: string): string {
  return value.trim().toLowerCase();
}

export function PatchQueuePanel() {
  const nodes = useAppStore(s => s.nodes);
  const notes = useAppStore(s => s.notes);
  const [queue, setQueue] = useState<GraphPatchProposal[]>([]);
  const [raw, setRaw] = useState(SAMPLE_PATCH);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const busyRef = useRef(false);

  const refresh = useCallback(async (showToast = false) => {
    try {
      const list = await loadPatchQueue();
      setQueue(list);
      setError('');
      if (showToast) toast('已刷新待审批队列（读取到最新 MCP 提案）');
    } catch (e) {
      if (showToast) toast(`读取队列失败：${errorText(e)}`, { tone: 'danger' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // MCP Server writes proposals into the same settings row from another process; poll while the panel is open.
  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (busyRef.current) return;
      try {
        const latest = await loadPatchQueue();
        setQueue(prev => (JSON.stringify(prev) === JSON.stringify(latest) ? prev : latest));
      } catch { /* transient read error */ }
    }, 4000);
    return () => window.clearInterval(timer);
  }, []);

  const submitDraft = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const patch = await enqueuePatch(raw, '手动粘贴 / 外部 Agent');
      await refresh();
      setRaw('');
      toast(`已加入待审批队列：${patch.reason}`);
    } catch (e) {
      const message = errorText(e);
      setError(message);
      toast(message, { tone: 'danger' });
    } finally {
      setSubmitting(false);
    }
  };

  const approvePatch = async (patch: GraphPatchProposal) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(patch.id);
    try {
      // Re-read right before applying so a status change / new MCP proposal elsewhere isn't overwritten.
      const latest = await loadPatchQueue();
      const current = latest.find(p => p.id === patch.id);
      if (!current || current.status !== 'pending') {
        setQueue(latest);
        toast('这个补丁已经被处理过了');
        return;
      }

      const store = knoState();
      const previousSelected = store.selectedNodeId;
      let addedNodes = 0;
      let addedEdges = 0;
      let addedNotes = 0;
      let addedQuizzes = 0;

      // 1) create missing nodes first
      for (const item of current.addNodes ?? []) {
        const exists = knoState().nodes.some(n => normTitle(n.title) === normTitle(item.title));
        if (exists) continue;
        const id = store.addNode({
          title: item.title,
          type: item.type ?? 'concept',
          status: item.status ?? 'locked',
          tags: item.tags ?? ['Agent'],
        });
        if (id) addedNodes++;
      }
      // 2) attach prerequisite edges (cycle-safe, duplicate-safe)
      for (const item of current.addNodes ?? []) {
        const target = knoState().nodes.find(n => normTitle(n.title) === normTitle(item.title));
        if (!target) continue;
        for (const preTitle of item.prereqs ?? []) {
          const pre = knoState().nodes.find(n => normTitle(n.title) === normTitle(preTitle));
          if (pre && knoState().addPrereq(target.id, pre.id)) addedEdges++;
        }
      }
      // 3) add notes (skip exact duplicates so a retry cannot duplicate content)
      for (const nt of current.addNotes ?? []) {
        const text = nt.text.trim();
        if (!text) continue;
        if (knoState().notes.some(n => n.text.trim() === text)) continue;
        const id = knoState().addNote(text, nt.tag || 'AI建议');
        if (id) addedNotes++;
      }
      // 4) add quizzes (addNodeQuiz is idempotent by q+a)
      for (const qz of current.addQuizzes ?? []) {
        const target = knoState().nodes.find(n => normTitle(n.title) === normTitle(qz.nodeTitle));
        if (!target || !qz.q.trim()) continue;
        if (knoState().addNodeQuiz(target.id, qz.q, qz.a || '')) addedQuizzes++;
      }
      // Don't steal the user's current graph selection just because a patch added nodes.
      if (knoState().selectedNodeId !== previousSelected) knoState().selectNode(previousSelected);

      try {
        const next = await setPatchStatus(patch.id, 'approved');
        setQueue(next);
        const summary = `已应用：+${addedNodes} 节点 · +${addedEdges} 连线 · +${addedNotes} 便签 · +${addedQuizzes} 自测题`;
        toast(addedNodes + addedEdges + addedNotes + addedQuizzes > 0 ? summary : '没有新的改动（相同内容可能已经写入过）');
      } catch (e) {
        setQueue(await loadPatchQueue().catch(() => latest));
        toast(`内容已写入，但审批状态保存失败：${errorText(e)}。补丁仍在待审批队列，重试不会重复写入。`, { tone: 'danger' });
      }
    } catch (e) {
      toast(`应用补丁失败：${errorText(e)}`, { tone: 'danger' });
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  const rejectPatch = async (id: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(id);
    try {
      const latest = await loadPatchQueue();
      const current = latest.find(p => p.id === id);
      if (!current || current.status !== 'pending') {
        setQueue(latest);
        toast('这个补丁已经被处理过了');
        return;
      }
      const next = await setPatchStatus(id, 'rejected');
      setQueue(next);
      toast('已拒绝该补丁（未写入任何数据）');
    } catch (e) {
      toast(`拒绝补丁失败：${errorText(e)}`, { tone: 'danger' });
      await refresh();
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  const pending = queue.filter(p => p.status === 'pending');
  const history = queue.filter(p => p.status !== 'pending').slice(0, 12);
  const diffs = pending.map(p => ({ id: p.id, diff: buildPatchDiff(p, nodes, notes) }));

  return (
    <div className="form-stack" style={{ gap: 14 }}>
      <section className="card" style={{ padding: 15 }}>
        <div className="card-head">
          <div className="t-card row"><Icon icon={GitPullRequest} /> 提交 / 预览图谱补丁（Diff 审批）</div>
          <span className="pill pill-info">安全写入 · 先审后写</span>
        </div>
        <p className="t-cap" style={{ margin: '0 0 8px', lineHeight: 1.75 }}>
          外部 MCP Agent 提交的图谱修改，或你从 AI 那里得到的补丁 JSON，都只会先进入下方队列，绝不会直接改你的知识图。把补丁粘贴到这里加入队列后，下方会显示绿色（新增）/ 黄色（修改或跳过）/ 红色（会被忽略）的 Diff 预览，点「批准写入」才会真正保存。
        </p>
        <textarea
          id="patch-raw-input"
          className="textarea mono"
          style={{ minHeight: 150, fontSize: 11.5 }}
          value={raw}
          onChange={e => { setRaw(e.target.value); setError(''); }}
          placeholder={'粘贴 JSON：{"reason":"...","addNodes":[...],"addNotes":[...],"addQuizzes":[...]}'}
          aria-label="图谱补丁 JSON"
        />
        {error && <div className="t-cap" style={{ color: 'var(--sem-danger)', marginTop: 6 }}>{error}</div>}
        <div className="row-wrap" style={{ marginTop: 8 }}>
          <button type="button" id="patch-submit-btn" className="btn btn-sm btn-brand" disabled={submitting || !raw.trim()} onClick={() => { void submitDraft(); }}>
            {submitting ? '校验中…' : '加入待审批队列'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => { void refresh(true); }}><Icon icon={RefreshCw} size={14} /> 刷新队列（读取 MCP 提案）</button>
          <button type="button" className="btn btn-sm btn-quiet" onClick={() => { setRaw(SAMPLE_PATCH); setError(''); }}><Icon icon={RotateCcw} size={14} /> 填入示例补丁</button>
        </div>
        <div className="t-cap" style={{ marginTop: 6 }}>支持 addNodes / addNotes / addQuizzes；字段不合法、补丁为空或超出大小会直接提示，不会进入队列。</div>
      </section>

      <section className="card" style={{ padding: 15 }}>
        <div className="card-head">
          <div className="t-card">待审批补丁（{pending.length}）</div>
          <span className="t-cap">绿色=新增 · 黄色=修改/跳过 · 红色=会被忽略</span>
        </div>
        {loading && <div className="t-cap">正在读取补丁队列…</div>}
        {!loading && !pending.length && <div className="t-cap">暂无待审批的补丁。MCP 提案写入后这里会自动出现，也可以点上方「刷新队列」。</div>}
        {pending.map(patch => {
          const diff = diffs.find(d => d.id === patch.id)?.diff;
          const busy = busyId === patch.id;
          return (
            <div key={patch.id} className="section-inset" data-patch-card={patch.id} style={{ marginBottom: 10 }}>
              <div className="between" style={{ marginBottom: 6, flexWrap: 'wrap' }}>
                <b style={{ overflowWrap: 'anywhere' }}>{patch.reason}</b>
                <span className="t-cap mono">{patch.source} · {patch.createdAt}</span>
              </div>
              {diff && (
                <>
                  <div className="patch-diff">
                    {diff.lines.map((line, i) => (
                      <div key={i} className={`patch-diff-line ${line.tone}`}>{line.text}</div>
                    ))}
                  </div>
                  <div className="t-cap" style={{ marginBottom: 4 }}>
                    预计本补丁：+{diff.counts.nodes} 节点 · +{diff.counts.edges} 连线 · +{diff.counts.notes} 便签 · +{diff.counts.quizzes} 自测题{diff.counts.skipped ? ` · 跳过 ${diff.counts.skipped} 项` : ''}
                  </div>
                </>
              )}
              <div className="row" style={{ marginTop: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm btn-quiet" disabled={busy} data-patch-reject={patch.id} onClick={() => { void rejectPatch(patch.id); }}>
                  <Icon icon={X} size={14} /> 拒绝
                </button>
                <button type="button" className="btn btn-sm btn-ok" disabled={busy} data-patch-approve={patch.id} onClick={() => { void approvePatch(patch); }}>
                  <Icon icon={Check} size={14} /> {busy ? '写入中…' : '批准写入'}
                </button>
              </div>
            </div>
          );
        })}
        {history.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary className="t-card" style={{ cursor: 'pointer', fontSize: 13 }}>已处理记录（{history.length}）</summary>
            <div className="form-stack" style={{ marginTop: 8, gap: 4 }}>
              {history.map(p => (
                <div key={p.id} className="between section-inset" style={{ padding: '7px 10px', fontSize: 12, flexWrap: 'wrap' }}>
                  <span style={{ overflowWrap: 'anywhere' }}>{p.reason}</span>
                  <span className={`pill ${p.status === 'approved' ? 'pill-ok' : 'pill-warn'}`}>{p.status === 'approved' ? '已批准' : '已拒绝'} · {p.createdAt}</span>
                </div>
              ))}
            </div>
          </details>
        )}
      </section>
    </div>
  );
}

function knoState() {
  return useAppStore.getState();
}

const EVENT_LABELS: Record<string, string> = {
  ai_call: 'AI 调用',
  quiz_pass: '自测通过',
  master_node: '掌握节点',
  note_created: '记录便签',
  excerpt_created: '创建摘录',
  node_summary: '费曼总结',
  node_source: '挂载出处',
  reflection: '复盘',
  solve_doubt: '解开疑惑',
  manual_override: '手动标记',
};

function emptySummary(): EventSummary {
  return { totalXp: 0, weekXp: 0, aiCalls: 0, weekAiCalls: 0, totalEvents: 0, rows: [] };
}

export function AchievementsAndReportPanel() {
  const nodes = useAppStore(s => s.nodes);
  const excerpts = useAppStore(s => s.excerpts);
  const doubts = useAppStore(s => s.doubts);
  const reflections = useAppStore(s => s.reflections);
  const focusLogs = useAppStore(s => s.focusLogs);
  const [summary, setSummary] = useState<EventSummary>(emptySummary);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const desktop = isTauriRuntime();

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await loadEventSummary();
      setSummary(next);
      setError('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const weekCut = dateStr(-6);
  const weekFocus = focusLogs.filter(l => l.date >= weekCut).reduce((a, b) => a + b.minutes, 0);
  const masteredVerified = nodes.filter(n => n.status === 'mastered' && !n.manualUnverified).length;
  const solvedDoubts = doubts.filter(d => d.status === 'solved').length;
  const passedQuizzes = nodes.reduce((a, n) => a + (n.quizzes ?? []).filter(q => q.passed).length, 0);
  const reviewList = nodes.filter(n => n.status === 'review' || (n.status !== 'locked' && !getEvidence(n, excerpts).allPassed));
  const level = Math.floor(summary.totalXp / 200) + 1;

  const achievements = [
    { name: '三重验证者', cur: masteredVerified, target: 3, desc: '点亮 3 个经验证的已掌握节点' },
    { name: '摘录践行者', cur: excerpts.length, target: 3, desc: '沉淀 3 张带出处的摘录卡' },
    { name: '疑难终结者', cur: solvedDoubts, target: 2, desc: '亲手解开 2 个疑惑' },
    { name: '自测通关', cur: passedQuizzes, target: 3, desc: '首次通过 3 道不同自测题' },
    { name: '每日三省', cur: reflections.length, target: 3, desc: '写下 3 篇复盘记录' },
  ];

  const weeklyMarkdown = () => [
    `# 知工周报（${weekCut} ~ ${dateStr(0)}）`,
    '',
    `- 本周专注：${weekFocus} 分钟`,
    `- 本周产出经验：+${summary.weekXp} XP（累计 ${summary.totalXp} XP，LV.${level}）`,
    `- 本周 AI 调用：${summary.weekAiCalls} 次（累计 ${summary.aiCalls} 次）`,
    `- 已验证掌握节点：${masteredVerified} / ${nodes.length}`,
    `- 摘录卡总数：${excerpts.length} 张 · 已解疑惑：${solvedDoubts} 条`,
    `- 本周已解锁成就：${achievements.filter(a => a.cur >= a.target).map(a => a.name).join('、') || '暂无，继续积累'}`,
    `- 下周建议复习：${reviewList.slice(0, 6).map(n => n.title).join('、') || '无'}`,
    '',
  ].join('\n');

  const copyWeeklyReport = async () => {
    try {
      if (!navigator.clipboard) throw new Error('当前窗口不支持剪贴板');
      await navigator.clipboard.writeText(weeklyMarkdown());
      toast('已复制本周学习周报 Markdown');
    } catch (e) {
      toast(`复制周报失败：${errorText(e)}`, { tone: 'danger' });
    }
  };

  const downloadWeeklyReport = () => {
    downloadBlob(`kno-os-weekly-${dateStr(0)}.md`, weeklyMarkdown(), 'text/markdown;charset=utf-8');
    toast('已导出本周学习周报 Markdown');
  };

  return (
    <div className="form-stack" style={{ gap: 14 }}>
      <section className="card" style={{ padding: 15 }}>
        <div className="card-head" style={{ flexWrap: 'wrap' }}>
          <div className="t-card row"><Icon icon={Award} /> 学习周报（{weekCut.slice(5)} ~ {dateStr(0).slice(5)}）</div>
          <div className="row-wrap" style={{ gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => { void copyWeeklyReport(); }}><Icon icon={Copy} size={14} /> 复制周报</button>
            <button type="button" className="btn btn-sm" onClick={downloadWeeklyReport}><Icon icon={Download} size={14} /> 下载周报</button>
          </div>
        </div>
        <div className="grid-3" style={{ gap: 10 }}>
          <div className="section-inset"><div className="t-cap">等级 / 累计 XP</div><div style={{ fontWeight: 800, fontSize: 18 }}>LV.{level} · {summary.totalXp}</div></div>
          <div className="section-inset"><div className="t-cap">本周专注</div><div style={{ fontWeight: 800, fontSize: 18 }}>{weekFocus} 分钟</div></div>
          <div className="section-inset"><div className="t-cap">待复习节点</div><div style={{ fontWeight: 800, fontSize: 18 }}>{reviewList.length} 个</div></div>
        </div>
        <div className="t-cap" style={{ marginTop: 8, lineHeight: 1.8 }}>
          本周经验 +{summary.weekXp} XP · 本周 AI 调用 {summary.weekAiCalls} 次（累计 {summary.aiCalls} 次） · 全部事件 {summary.totalEvents} 条
          {!desktop ? ' · 浏览器预览不读取 SQLite events，统计为 0' : ''}
          {error ? ` · 读取失败：${error}` : ''}
        </div>
        {loading && <div className="t-cap" style={{ marginTop: 4 }}>正在汇总 SQLite events 流水…</div>}
        <div className="row-wrap" style={{ marginTop: 6 }}>
          <button type="button" className="btn btn-sm btn-quiet" onClick={() => { void refresh(); }}><Icon icon={RefreshCw} size={14} /> 刷新统计</button>
          <span className="t-cap">累计/本周数值由 SQLite 全量 events 聚合得出，不是只加下方最近几条。</span>
        </div>
      </section>

      <section className="card" style={{ padding: 15 }}>
        <div className="card-head">
          <div className="t-card">产出型成就徽章</div>
          <span className="pill pill-ok">不奖励刷时长</span>
        </div>
        <div className="form-stack" style={{ gap: 8 }}>
          {achievements.map(a => {
            const done = a.cur >= a.target;
            const pct = Math.max(0, Math.min(100, Math.round((a.cur / a.target) * 100)));
            return (
              <div key={a.name} className="section-inset">
                <div className="between">
                  <b>{a.name}</b>
                  <span className={`pill ${done ? 'pill-ok' : ''}`}>{done ? '已达成' : `${a.cur}/${a.target}`}</span>
                </div>
                <div className="t-cap">{a.desc}</div>
                <div style={{ height: 5, background: 'var(--surface)', borderRadius: 3, overflow: 'hidden', marginTop: 6 }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: done ? 'var(--sem-ok)' : 'var(--brand)' }} />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card" style={{ padding: 15 }}>
        <div className="card-head">
          <div className="t-card">最近事件流水（events）</div>
          <span className="t-cap">显示最近 {Math.min(8, summary.rows.length)} 条 / 共 {summary.totalEvents} 条</span>
        </div>
        {summary.rows.slice(0, 8).map(ev => (
          <div key={ev.id} className="between" style={{ padding: '5px 0', borderBottom: '1px solid var(--border-soft)', fontSize: 12, gap: 6, alignItems: 'flex-start' }}>
            <div className="grow">
              <span className="pill">{EVENT_LABELS[ev.eventType] ?? ev.eventType}</span>{' '}
              <span className="t-cap" style={{ overflowWrap: 'anywhere' }}>{ev.detail.slice(0, 90)}{ev.detail.length > 90 ? '…' : ''}</span>
            </div>
            <div className="mono t-cap" style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
              {ev.xpDelta ? <span style={{ color: 'var(--sem-ok)', fontWeight: 700 }}>+{ev.xpDelta} XP </span> : null}
              {ev.createdAt}
            </div>
          </div>
        ))}
        {!summary.rows.length && <div className="t-cap">还没有 events 记录。完成一次专注、便签、摘录、自测或 AI 调用后就会出现（浏览器预览不显示）。</div>}
      </section>
    </div>
  );
}
