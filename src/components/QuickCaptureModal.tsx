import { useState } from 'react';
import { FileText, Quote, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { Icon } from './Icon';
import { ExcerptDialog } from './ExcerptDialog';

/**
 * The global "+" / N shortcut opens a choice first: 便利签 or 摘录卡.
 * Both are first-class capture types, not hidden inside separate tabs.
 */
export function QuickCaptureModal({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'choose' | 'note' | 'excerpt'>('choose');
  const [text, setText] = useState('');
  const [tag, setTag] = useState('灵感');
  const addNote = useAppStore(s => s.addNote);

  const save = () => {
    if (!text.trim()) return;
    const id = addNote(text, tag);
    if (!id) return;
    toast('已存入收集箱 · 便利签');
    onClose();
  };

  if (mode === 'excerpt') return <ExcerptDialog onClose={onClose} />;
  if (mode === 'note') {
    return (
      <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="modal" role="dialog" aria-modal="true" aria-label="新建便利签">
          <div className="modal-head">
            <div>
              <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>NOTE</div>
              <h2 className="t-sec m-0">新建便利签</h2>
              <div className="t-meta">写下来就存进本地收件箱，用 <span className="mono">[[概念名]]</span> 会自动生成待填充节点。</div>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon icon={X} /></button>
          </div>
          <div className="form-stack">
            <textarea
              id="quick-capture-text"
              className="textarea"
              autoFocus
              style={{ minHeight: 132 }}
              placeholder="灵感、摘抄、待查问题……"
              value={text}
              onChange={e => setText(e.target.value)}
              onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') save(); }}
            />
            <div className="between">
              <label className="row">
                <span className="t-cap">标签</span>
                <select className="select" style={{ width: 124 }} value={tag} onChange={e => setTag(e.target.value)} aria-label="标签">
                  {['灵感', '待学', '方法论', '摘抄'].map(t => <option key={t}>{t}</option>)}
                </select>
              </label>
              <div className="row">
                <button type="button" className="btn btn-quiet" onClick={() => setMode('choose')}>返回选择</button>
                <button type="button" className="btn btn-brand" onClick={save} disabled={!text.trim()}>存入收集箱</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal small" role="dialog" aria-modal="true" aria-label="新建：便利签或摘录卡">
        <div className="modal-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>QUICK CAPTURE</div>
            <h2 className="t-sec m-0">新建什么？</h2>
            <div className="t-meta">便利签记录想法和待学；摘录卡记录原文、出处和你的转述，两者同等重要。</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon icon={X} /></button>
        </div>
        <div className="quick-add-options">
          <button type="button" id="quick-add-note" className="quick-add-option" onClick={() => setMode('note')}>
            <span className="quick-add-icon"><Icon icon={FileText} size={26} /></span>
            <span>
              <strong>便利签</strong>
              <small>随手想法、灵感碎片、待学问题；支持 [[双链]] 自动建点。</small>
            </span>
          </button>
          <button type="button" id="quick-add-excerpt" className="quick-add-option" onClick={() => setMode('excerpt')}>
            <span className="quick-add-icon"><Icon icon={Quote} size={26} /></span>
            <span>
              <strong>摘录卡</strong>
              <small>原文摘录 + 我的转述 + 出处标题/位置 + 关联知识节点。</small>
            </span>
          </button>
        </div>
        <div className="t-cap" style={{ marginTop: 10 }}>选好后进入对应表单，保存位置仍在「收集」对应标签里。</div>
      </div>
    </div>
  );
}
