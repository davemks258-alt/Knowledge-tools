import { useState } from 'react';
import { X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { Icon } from './Icon';
import { RichTextEditor } from './RichTextEditor';
import type { Excerpt } from '../types';

/** Shared by the Collect page and the global "+" chooser (new note / new excerpt). */
export function ExcerptDialog({ editing = null, onClose }: { editing?: Excerpt | null; onClose: () => void }) {
  const nodes = useAppStore(s => s.nodes);
  const addExcerpt = useAppStore(s => s.addExcerpt);
  const updateExcerpt = useAppStore(s => s.updateExcerpt);
  const [quote, setQuote] = useState(editing?.quote ?? '');
  const [paraphrase, setParaphrase] = useState(editing?.paraphrase ?? '');
  const [showParaphrase, setShowParaphrase] = useState(editing?.showParaphrase !== false);
  const [sourceTitle, setSourceTitle] = useState(editing?.sourceTitle ?? '');
  const [locator, setLocator] = useState(editing?.locator ?? '');
  const [nodeId, setNodeId] = useState(editing?.nodeId ?? '');
  const [error, setError] = useState('');

  const save = () => {
    if (!quote.trim()) {
      setError('请填写原文摘录');
      return;
    }
    if (editing) {
      updateExcerpt(editing.id, {
        quote: quote.trim(),
        paraphrase: paraphrase.trim(),
        showParaphrase,
        sourceTitle: sourceTitle.trim() || '未标出处',
        locator: locator.trim(),
        nodeId,
      });
      toast('已更新摘录卡');
    } else {
      addExcerpt({
        quote: quote.trim(),
        paraphrase: paraphrase.trim(),
        showParaphrase,
        sourceTitle: sourceTitle.trim() || '未标出处',
        locator: locator.trim(),
        nodeId,
        sourceId: undefined,
      });
      toast('已创建摘录卡');
    }
    onClose();
  };

  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={editing ? '编辑摘录卡' : '新建摘录卡'}>
        <div className="modal-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>EXCERPT CARD</div>
            <h2 className="t-sec m-0">{editing ? '编辑摘录卡' : '新建摘录卡'}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon icon={X} /></button>
        </div>
        <div className="form-stack">
          <label className="field-lbl">原文摘录
            <textarea id="excerpt-quote" className="textarea" autoFocus placeholder="复制或划选书本 / 视频 / 对话中的原话…" value={quote} onChange={e => setQuote(e.target.value)} />
          </label>
          <label className="row" style={{ gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
            <input id="excerpt-show-paraphrase" type="checkbox" checked={showParaphrase} onChange={e => setShowParaphrase(e.target.checked)} />
            在卡片上显示「我的转述」栏
          </label>
          {showParaphrase ? (
            <div className="field-lbl">我的转述（支持粗体 / 斜体 / 颜色 / 字号 / 字体与 [[自动建点]]）
              <RichTextEditor id="excerpt-paraphrase" value={paraphrase} onChange={setParaphrase} placeholder="这句话对我有什么启发？核心意思是什么？" />
            </div>
          ) : (
            <div className="t-cap">已关闭「我的转述」栏；已写的内容会保留，不会显示在卡片上。</div>
          )}
          <div className="grid-2" style={{ gap: 10 }}>
            <label className="field-lbl">出处标题
              <input id="excerpt-source" className="input" placeholder="如：设计中的几何秩序" value={sourceTitle} onChange={e => setSourceTitle(e.target.value)} />
            </label>
            <label className="field-lbl">位置定位
              <input id="excerpt-locator" className="input" placeholder="如：第一章 / 04:12" value={locator} onChange={e => setLocator(e.target.value)} />
            </label>
          </div>
          <label className="field-lbl">关联知识节点（自动计入该节点“出处”证据）
            <select id="excerpt-node" className="select" value={nodeId} onChange={e => setNodeId(e.target.value)}>
              <option value="">暂不关联</option>
              {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
            </select>
          </label>
          {error && <div className="t-cap" style={{ color: 'var(--sem-danger)' }}>{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>取消</button>
            <button type="button" id="excerpt-save" className="btn btn-brand" onClick={save}>保存摘录卡</button>
          </div>
        </div>
      </div>
    </div>
  );
}
