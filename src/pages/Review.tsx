import { ReviewQueuePanel } from '../components/ReviewQueuePanel';

export function ReviewPage({ onAskAI }: { onAskAI: (nodeId: string) => void }) {
  return (
    <div>
      <div className="page-head" style={{ marginBottom: 14 }}>
        <div>
          <div className="eyebrow">复习 · 间隔重复</div>
          <h1 className="t-title">今日复习</h1>
          <div className="t-meta" style={{ maxWidth: '68ch', marginTop: 4 }}>
          到期先复习：翻面看答案，记住就延长间隔，答错今天再来。
          </div>
        </div>
      </div>
      <ReviewQueuePanel onAskAI={onAskAI} />
    </div>
  );
}
