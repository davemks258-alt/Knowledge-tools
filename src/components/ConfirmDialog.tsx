import { useEffect } from 'react';
import { ShieldAlert, Trash2, X } from 'lucide-react';
import { useConfirmStore } from '../store/confirmStore';
import { Icon } from './Icon';

/** Rendered once at app level. All confirmAction() calls resolve only from this themed dialog. */
export function ConfirmDialogHost() {
  const open = useConfirmStore(s => s.open);
  const options = useConfirmStore(s => s.options);
  const accept = useConfirmStore(s => s.accept);
  const cancel = useConfirmStore(s => s.cancel);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, cancel]);

  if (!open || !options) return null;
  const danger = options.tone === 'danger';
  return (
    <div className="modal-bg confirm-bg" onMouseDown={e => { if (e.target === e.currentTarget) cancel(); }}>
      <div className={`modal small confirm-modal${danger ? ' danger' : ''}`} role="alertdialog" aria-modal="true" aria-label={options.title || '确认操作'}>
        <div className="confirm-head">
          <span className="confirm-icon" aria-hidden="true"><Icon icon={danger ? Trash2 : ShieldAlert} size={22} /></span>
          <div className="grow">
            <div className="eyebrow" style={{ color: danger ? 'var(--sem-danger)' : 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>PLEASE CONFIRM</div>
            <h2 className="t-sec m-0">{options.title || '确认操作'}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={cancel} aria-label="关闭确认框"><Icon icon={X} /></button>
        </div>
        <div className="confirm-message">{options.message}</div>
        {options.detail && <div className="confirm-detail section-inset">{options.detail}</div>}
        <div className="confirm-actions">
          <button type="button" id="confirm-dialog-cancel" className="btn btn-quiet" onClick={cancel} autoFocus>
            {options.cancelLabel || '取消'}
          </button>
          <button type="button" id="confirm-dialog-accept" className={`btn ${danger ? 'btn-danger' : 'btn-brand'}`} onClick={accept}>
            {options.confirmLabel || '确认'}
          </button>
        </div>
        <div className="t-cap confirm-hint">按 Esc 取消；只有点右侧按钮才会执行，取消不会删除或修改任何内容。</div>
      </div>
    </div>
  );
}
