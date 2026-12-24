import { ReviewQueuePanel } from '../components/ReviewQueuePanel';

export function ReviewPage({ onAskAI }: { onAskAI: (nodeId: string) => void }) {
  return (
    <div>
      <div className="page-head" style={{ marginBottom: 14 }}>
        <div>
          <div className="eyebrow">复习 · 间隔重复</div>
          <h1 className="t-title">今日复习</h1>
          <div className="t-meta" style={{ maxWidth: '68ch', marginTop: 4 }}>
            每天先清空到期的自测题：翻面看参考答案，记住了就延长间隔，答错就排回今天。到期的题目和「待补题节点」都会列在下面。
          </div>
        </div>
      </div>
      <ReviewQueuePanel onAskAI={onAskAI} />
    </div>
  );
}
