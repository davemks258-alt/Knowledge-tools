import { useState } from 'react';
import type { DragEvent } from 'react';
import { ChevronDown, ChevronUp, GripVertical, RotateCcw, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { Icon } from './Icon';
import type { ViewId } from '../types';
import { DEFAULT_NAV_ORDER, NAV_LABELS, resolveNavOrder } from '../lib/nav';

/**
 * Drag-and-drop (plus keyboard-accessible up/down buttons) priority editor for the 8 top-nav sections.
 * Saving stores prefs.navOrder; the topbar updates immediately and remembers across restarts.
 */
export function NavOrderDialog({ onClose }: { onClose: () => void }) {
  const savedOrder = useAppStore(s => s.prefs.navOrder);
  const setPref = useAppStore(s => s.setPref);
  const [items, setItems] = useState<ViewId[]>(() => resolveNavOrder(savedOrder));
  const [draggedId, setDraggedId] = useState<ViewId | null>(null);

  const moveByButton = (id: ViewId, direction: -1 | 1) => {
    setItems(prev => {
      const index = prev.indexOf(id);
      const swap = index + direction;
      if (index < 0 || swap < 0 || swap >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[swap]] = [next[swap], next[index]];
      return next;
    });
  };

  const onDragStart = (e: DragEvent<HTMLDivElement>, id: ViewId) => {
    setDraggedId(id);
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', id); } catch { /* ignore */ }
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>, targetId: ViewId) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!draggedId || draggedId === targetId) return;
    setItems(prev => {
      const from = prev.indexOf(draggedId);
      const to = prev.indexOf(targetId);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = [...prev];
      next.splice(from, 1);
      next.splice(to, 0, draggedId);
      return next;
    });
  };

  const save = () => {
    setPref('navOrder', items);
    toast('导航顺序已保存，之后每次打开都会记住');
    onClose();
  };

  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal small nav-order-modal" role="dialog" aria-modal="true" aria-label="调整导航顺序">
        <div className="modal-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>NAVIGATION PRIORITY</div>
            <h2 className="t-sec m-0">调整导航顺序</h2>
            <div className="t-meta">排在前面的板块在顶部导航更靠前。按住任意一行拖动，或点右侧 ↑ ↓ 微调；点「保存顺序」后立即生效并记住。</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭调整导航顺序"><Icon icon={X} /></button>
        </div>

        <div className="nav-order-list" aria-label="导航板块顺序">
          {items.map((id, index) => (
            <div
              key={id}
              className={`nav-order-item${draggedId === id ? ' dragging' : ''}`}
              draggable
              data-nav-order-item={id}
              onDragStart={e => onDragStart(e, id)}
              onDragOver={e => onDragOver(e, id)}
              onDrop={e => { e.preventDefault(); setDraggedId(null); }}
              onDragEnd={() => setDraggedId(null)}
            >
              <span className="nav-order-handle" title="按住拖动排序"><Icon icon={GripVertical} size={16} /></span>
              <span className="nav-order-index">{index + 1}</span>
              <span className="nav-order-label">{NAV_LABELS[id]}</span>
              <span className="nav-order-actions">
                <button type="button" className="btn btn-sm" disabled={index === 0} onClick={() => moveByButton(id, -1)}
                  aria-label={`上移 ${NAV_LABELS[id]}`} title="上移"><Icon icon={ChevronUp} size={14} /></button>
                <button type="button" className="btn btn-sm" disabled={index === items.length - 1} onClick={() => moveByButton(id, 1)}
                  aria-label={`下移 ${NAV_LABELS[id]}`} title="下移"><Icon icon={ChevronDown} size={14} /></button>
              </span>
            </div>
          ))}
        </div>

        <div className="row-wrap" style={{ justifyContent: 'space-between', marginTop: 12 }}>
          <button type="button" id="nav-order-reset" className="btn btn-sm btn-quiet" onClick={() => setItems([...DEFAULT_NAV_ORDER])}>
            <Icon icon={RotateCcw} size={13} /> 恢复默认顺序
          </button>
          <span className="t-cap">当前顺序会自动记为你的偏好；取消不会改动已保存顺序。</span>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>取消</button>
          <button type="button" id="nav-order-save" className="btn btn-brand" onClick={save}>保存顺序</button>
        </div>
      </div>
    </div>
  );
}
