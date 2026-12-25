import { useMemo, useState } from 'react';
import { CalendarDays, Check, Eye, Pencil, Plus, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { dateStr, daysUntil, isValidDateStr } from '../lib/date';
import { confirmAction } from '../store/confirmStore';
import { toast } from '../store/toastStore';
import { Icon } from './Icon';
import { QuizEditorModal } from './QuizEditorModal';

interface QuizItem {
  nodeId: string;
  nodeTitle: string;
  mapId: string;
  mapName: string;
  mapColor: string;
  quizId: string;
  q: string;
  a: string;
  nextReviewAt?: string;
  intervalDays: number;
  passed: boolean;
}

function scheduleInfo(date?: string): { label: string; cls: string } {
  if (!date) return { label: '未排期（今天到期）', cls: 'pill-warn' };
  if (!isValidDateStr(date)) return { label: `日期无效（${date}），按今天到期处理`, cls: 'pill-danger' };
  const delta = daysUntil(date);
  if (delta < 0) return { label: `已到期 ${date} · 逾期 ${-delta} 天`, cls: 'pill-danger' };
  if (delta === 0) return { label: `今天到期 · ${date}`, cls: 'pill-warn' };
  return { label: `${delta} 天后 · ${date}`, cls: 'pill-info' };
}

export function ReviewQueuePanel({ onAskAI }: { onAskAI: (nodeId: string) => void }) {
  const nodes = useAppStore(s => s.nodes);
  const maps = useAppStore(s => s.knowledgeMaps);
  const activeMapId = useAppStore(s => s.activeMapId);
  const setActiveKnowledgeMap = useAppStore(s => s.setActiveKnowledgeMap);
  const markQuizResult = useAppStore(s => s.markQuizResult);
  const deleteNodeQuiz = useAppStore(s => s.deleteNodeQuiz);
  const setView = useAppStore(s => s.setView);
  const selectNode = useAppStore(s => s.selectNode);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [editor, setEditor] = useState<{ mode: 'add' | 'edit'; nodeId?: string; quizId?: string } | null>(null);
  const [mapFilter, setMapFilter] = useState('all');

  const today = dateStr(0);

  const allQuizzes = useMemo(() => {
    const list: QuizItem[] = [];
    const mapById = new Map(maps.map(m => [m.id, m]));
    for (const n of nodes) {
      const map = mapById.get(n.mapId ?? '') ?? maps[0];
      for (const q of n.quizzes ?? []) {
        list.push({
          nodeId: n.id, nodeTitle: n.title, mapId: map?.id ?? '', mapName: map?.name ?? '我的知识网', mapColor: map?.color ?? '#888888', quizId: q.id,
          q: q.q, a: q.a, nextReviewAt: q.nextReviewAt, intervalDays: q.intervalDays ?? 0, passed: !!q.passed,
        });
      }
    }
    return list.sort((a, b) => {
      const da = a.nextReviewAt && isValidDateStr(a.nextReviewAt) ? a.nextReviewAt : '9999-12-31';
      const db = b.nextReviewAt && isValidDateStr(b.nextReviewAt) ? b.nextReviewAt : '9999-12-31';
      return da.localeCompare(db) || a.nodeTitle.localeCompare(b.nodeTitle, 'zh-Hans-CN') || a.quizId.localeCompare(b.quizId);
    });
  }, [nodes, maps]);

  const effectiveFilter = mapFilter === 'all' || maps.some(m => m.id === mapFilter) ? mapFilter : 'all';
  const visibleQuizzes = useMemo(
    () => effectiveFilter === 'all' ? allQuizzes : allQuizzes.filter(item => item.mapId === effectiveFilter),
    [allQuizzes, effectiveFilter],
  );

  // A quiz appears in today's queue when it has no schedule or its scheduled date has arrived.
  // passed=false alone no longer forces a manually future-scheduled quiz back into today's queue.
  const dueQuizzes = useMemo(
    () => visibleQuizzes.filter(item => !item.nextReviewAt || !isValidDateStr(item.nextReviewAt) || item.nextReviewAt <= today),
    [visibleQuizzes, today],
  );

  const reviewNodes = useMemo(
    () => nodes.filter(n => n.status === 'review' && !(n.quizzes ?? []).length && (effectiveFilter === 'all' || n.mapId === effectiveFilter)),
    [nodes, effectiveFilter],
  );

  const handleDelete = async (item: QuizItem) => {
    const preview = item.q.length > 60 ? `${item.q.slice(0, 60)}…` : item.q;
    const ok = await confirmAction({
      title: '删除这道自测题？',
      message: `确定删除「${preview}」吗？`,
      detail: '删除后无法恢复；如果只是不想今天复习，可以用「编辑 / 改期」把日期排到以后。',
      confirmLabel: '删除题目',
      tone: 'danger',
    });
    if (!ok) return;
    deleteNodeQuiz(item.nodeId, item.quizId);
    setRevealed(r => ({ ...r, [`${item.nodeId}:${item.quizId}`]: false }));
    toast('已删除自测题');
  };

  return (
    <div className="form-stack" style={{ gap: 16 }}>
      <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div className="t-card">今日待复习队列</div>
          <div className="t-cap">答对自动拉长间隔（1 → 3 → 7 → 14 … 天，最长 60 天）；答错自动排回今天。题目和排期都可以在下面新增或编辑。</div>
        </div>
        <div className="row-wrap">
          <select id="review-map-filter" className="select" aria-label="按知识网筛选今日复习" style={{ width: 'auto', minHeight: 34, fontSize: 12 }} value={effectiveFilter} onChange={e => setMapFilter(e.target.value)}>
            <option value="all">全部知识网</option>
            {maps.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <span className="pill pill-info">今日待复习 {dueQuizzes.length} 道 · 待补题节点 {reviewNodes.length} 个 · 全部自测题 {allQuizzes.length} 道</span>
          <button
            type="button"
            id="review-add-quiz"
            className="btn btn-brand"
            disabled={!nodes.length}
            title={!nodes.length ? '请先到知识图新建知识节点，再回来添加自测题' : '新增自测题并设置复习日期'}
            onClick={() => setEditor({ mode: 'add', nodeId: nodes.find(n => n.mapId === activeMapId)?.id ?? nodes[0]?.id })}
          >
            <Icon icon={Plus} size={15} /> 新增自测题
          </button>
        </div>
      </div>

      {!dueQuizzes.length && !reviewNodes.length && (
        <div className="empty">
          {allQuizzes.length
            ? '今天没有到期的自测题；后续排期都列在下面的「全部题目与复习排期」里。'
            : nodes.length
              ? '还没有自测题：点右上角「新增自测题」手动添加；也可以去 AI 学伴自动出题。'
              : '知识图里还没有知识节点：先到「知识」页新建节点，再回来添加自测题。'}
        </div>
      )}

      {dueQuizzes.map(item => {
        const revealKey = `${item.nodeId}:${item.quizId}`;
        const show = !!revealed[revealKey];
        return (
          <article key={revealKey} className="card" data-quiz-id={item.quizId} data-node-id={item.nodeId} data-due-quiz="1">
            <div className="between" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
              <div className="row-wrap" style={{ gap: 5 }}>
                <span className="knowledge-map-dot" style={{ background: item.mapColor }} aria-hidden="true" />
                <button
                  type="button"
                  className="pill pill-info"
                  style={{ border: 'none', cursor: 'pointer' }}
                  title="去知识图查看这个节点"
                  onClick={() => { setActiveKnowledgeMap(item.mapId); selectNode(item.nodeId); setView('knowledge'); }}
                >
                  {item.nodeTitle}
                </button>
                <span className="pill" style={{ borderLeft: `3px solid ${item.mapColor}` }}>{item.mapName}</span>
              </div>
              <span className="t-cap mono">
                {item.passed ? (item.nextReviewAt ? (item.nextReviewAt === today ? `今天到期 · ${item.nextReviewAt}` : `已到期 · 原定 ${item.nextReviewAt}`) : '已答对，待安排复习') : '尚未通过'}
                {item.intervalDays > 0 ? ` · 当前间隔 ${item.intervalDays} 天` : ''}
              </span>
            </div>
            <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 12, overflowWrap: 'anywhere' }}>问：{item.q}</div>
            {show ? (
              <div className="section-inset" style={{ marginBottom: 12, borderLeft: '3px solid var(--sem-ok)', overflowWrap: 'anywhere' }}>
                <b>参考答案：</b>{item.a || '（未填写参考答案）'}
              </div>
            ) : null}
            <div className="row-wrap">
              {!show ? (
                <button
                  type="button"
                  className="btn btn-brand"
                  onClick={() => setRevealed(r => ({ ...r, [revealKey]: true }))}
                >
                  <Icon icon={Eye} size={15} /> 显示参考答案
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-ok"
                    onClick={() => {
                      markQuizResult(item.nodeId, item.quizId, true);
                      setRevealed(r => ({ ...r, [revealKey]: false }));
                    }}
                  >
                    <Icon icon={Check} size={15} /> 记住了（延长间隔）
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => {
                      markQuizResult(item.nodeId, item.quizId, false);
                      setRevealed(r => ({ ...r, [revealKey]: false }));
                    }}
                  >
                    <Icon icon={RotateCcw} size={15} /> 模糊/答错（重排今日）
                  </button>
                </>
              )}
            </div>
            <div className="row-wrap review-quiz-manage">
              <button
                type="button"
                className="btn btn-sm"
                data-quiz-edit={item.quizId}
                data-node-id={item.nodeId}
                onClick={() => setEditor({ mode: 'edit', nodeId: item.nodeId, quizId: item.quizId })}
              >
                <Icon icon={Pencil} size={14} /> 编辑 / 改期
              </button>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                data-quiz-delete={item.quizId}
                data-node-id={item.nodeId}
                onClick={() => { void handleDelete(item); }}
              >
                <Icon icon={Trash2} size={14} /> 删除
              </button>
            </div>
          </article>
        );
      })}

      <section className="card" id="review-schedule">
        <div className="card-head">
          <div>
            <div className="t-card">全部题目与复习排期（{visibleQuizzes.length}）</div>
            <div className="t-cap" style={{ marginTop: 4 }}>按下次复习日期从早到晚排列。未到期的题目不会出现在上面的今日队列；点「编辑 / 改期」可以改题目、答案和日期。</div>
          </div>
        </div>
        {!visibleQuizzes.length ? (
          <div className="empty">还没有自测题；点上方「新增自测题」或给下面待补题的节点手动出题。</div>
        ) : (
          <div className="review-schedule-list">
            {visibleQuizzes.map(item => {
              const info = scheduleInfo(item.nextReviewAt);
              return (
                <div className="review-schedule-row" key={`${item.nodeId}:${item.quizId}`} data-schedule-quiz-id={item.quizId} data-node-id={item.nodeId}>
                  <div className="review-schedule-main">
                    <div className="row-wrap" style={{ gap: 6 }}>
                      <span className="knowledge-map-dot" style={{ background: item.mapColor }} aria-hidden="true" />
                      <span className="pill pill-info">{item.nodeTitle}</span>
                      <span className="pill" style={{ borderLeft: `3px solid ${item.mapColor}` }}>{item.mapName}</span>
                      <span className={`pill ${info.cls}`}>{info.label}</span>
                      <span className="t-cap">{item.passed ? `已通过 · 间隔 ${item.intervalDays} 天` : '尚未通过'}</span>
                    </div>
                    <div className="review-schedule-q">问：{item.q}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-quiz-schedule-edit={item.quizId}
                    data-node-id={item.nodeId}
                    onClick={() => setEditor({ mode: 'edit', nodeId: item.nodeId, quizId: item.quizId })}
                  >
                    <Icon icon={Pencil} size={14} /> 编辑 / 改期
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {reviewNodes.length > 0 && (
        <section className="card">
          <div className="card-head"><div className="t-card">处于「待复习」但还没有自测题的节点</div></div>
          {reviewNodes.map(n => (
            <div key={n.id} className="between section-inset" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600 }}>
                <span className="knowledge-map-dot" style={{ background: maps.find(m => m.id === n.mapId)?.color ?? '#888888', display: 'inline-block', marginRight: 6 }} />
                {n.title}
                <span className="t-cap" style={{ marginLeft: 6 }}>（{maps.find(m => m.id === n.mapId)?.name ?? '我的知识网'}）</span>
              </span>
              <div className="row-wrap">
                <button
                  type="button"
                  className="btn btn-sm"
                  data-add-quiz-for-node={n.id}
                  onClick={() => setEditor({ mode: 'add', nodeId: n.id })}
                >
                  <Icon icon={Plus} size={14} /> 手动出题
                </button>
                <button type="button" className="btn btn-sm btn-brand" onClick={() => onAskAI(n.id)}>
                  <Icon icon={Sparkles} size={14} /> 去 AI 工作台自动出题
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {editor && (
        <QuizEditorModal
          mode={editor.mode}
          initialNodeId={editor.nodeId}
          quizId={editor.quizId}
          onClose={() => setEditor(null)}
        />
      )}
    </div>
  );
}
