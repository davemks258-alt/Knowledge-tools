import { AIWorkbench } from '../components/AIWorkbench';

export function AIPage({ initialNodeId }: { initialNodeId?: string | null }) {
  return (
    <div>
      <div className="page-head" style={{ marginBottom: 14 }}>
        <div>
          <div className="eyebrow">AI 学伴 · 基于你的资料</div>
          <h1 className="t-title">AI 学伴</h1>
          <div className="t-meta" style={{ maxWidth: '68ch', marginTop: 4 }}>
            把摘录、便签、节点总结和旧对话组成专题资料集，选好导师角色再提问；回答可以存成对话卡、便利签，或一键导入成自测题。API Key 只保存在这台电脑上。
          </div>
        </div>
      </div>
      <AIWorkbench initialNodeId={initialNodeId} />
    </div>
  );
}
