import { useMemo, useState } from 'react';
import { Check, Eye, RotateCcw, Sparkles } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { dateStr } from '../lib/date';
import { Icon } from './Icon';

export function ReviewQueuePanel({ onAskAI }: { onAskAI: (nodeId: string) => void }) {
  const nodes = useAppStore(s => s.nodes);
  const markQuizResult = useAppStore(s => s.markQuizResult);
  const setView = useAppStore(s => s.setView);
  const selectNode = useAppStore(s => s.selectNode);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const today = dateStr(0);

  const dueQuizzes = useMemo(() => {
    const list: Array<{ nodeId: string; nodeTitle: string; quizId: string; q: string; a: string; nextReviewAt?: string; intervalDays: number; passed: boolean }> = [];
    for (const n of nodes) {
      for (const q of n.quizzes ?? []) {
        const isDue = !q.passed || !q.nextReviewAt || q.nextReviewAt <= today;
        if (isDue) {
          list.push({
            nodeId: n.id, nodeTitle: n.title, quizId: q.id,
            q: q.q, a: q.a, nextReviewAt: q.nextReviewAt, intervalDays: q.intervalDays ?? 0, passed: !!q.passed,
          });
        }
      }
    }
    return list;
  }, [nodes, today]);

  const reviewNodes = useMemo(
    () => nodes.filter(n => n.status === 'review' && !(n.quizzes ?? []).length),
    [nodes],
  );

  return (
    <div className="form-stack" style={{ gap: 16 }}>
      <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div className="t-card">今日待复习队列</div>
          <div className="t-cap">答对自动拉长间隔（1 → 3 → 7 → 14 … 天，最长 60 天）；答错自动排回今天。</div>
        </div>
        <span className="pill pill-info">待测题目 {dueQuizzes.length} 道 · 待补题节点 {reviewNodes.length} 个</span>
      </div>

      {!dueQuizzes.length && !reviewNodes.length && (
        <div className="empty">今日复习队列已全部清空！去知识图或 AI 工作台给新节点添几道自测题吧。</div>
      )}

      {dueQuizzes.map(item => {
        const revealKey = `${item.nodeId}:${item.quizId}`;
        const show = !!revealed[revealKey];
        return (
          <article key={revealKey} className="card" data-quiz-id={item.quizId} data-node-id={item.nodeId}>
            <div className="between" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="pill pill-info"
                style={{ border: 'none', cursor: 'pointer' }}
                title="去知识图查看这个节点"
                onClick={() => { selectNode(item.nodeId); setView('knowledge'); }}
              >
                {item.nodeTitle}
              </button>
              <span className="t-cap mono">
                {item.passed ? (item.nextReviewAt ? `已到期 · 原定 ${item.nextReviewAt}` : '已答对，待安排复习') : '尚未通过'}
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
          </article>
        );
      })}

      {reviewNodes.length > 0 && (
        <section className="card">
          <div className="card-head"><div className="t-card">处于「待复习」但还没有自测题的节点</div></div>
          {reviewNodes.map(n => (
            <div key={n.id} className="between section-inset" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600 }}>{n.title}</span>
              <button type="button" className="btn btn-sm btn-brand" onClick={() => onAskAI(n.id)}>
                <Icon icon={Sparkles} size={14} /> 去 AI 工作台自动出题
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
