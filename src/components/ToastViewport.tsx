import { X } from 'lucide-react';
import { useToastStore } from '../store/toastStore';
import { Icon } from './Icon';

export function ToastViewport() {
  const items = useToastStore(state => state.items);
  const dismiss = useToastStore(state => state.dismiss);

  return (
    <div className="toast-wrap" role="status" aria-live="polite">
      {items.map(item => (
        <div key={item.id} className={item.tone === 'danger' ? 'toast danger' : 'toast'}>
          <span>{item.message}</span>
          {item.actionLabel && item.onAction ? (
            <button
              type="button"
              onClick={() => {
                item.onAction?.();
                dismiss(item.id);
              }}
            >
              {item.actionLabel}
            </button>
          ) : item.tone === 'danger' ? (
            <button type="button" aria-label="关闭提示" onClick={() => dismiss(item.id)} style={{ padding: 2, border: 'none' }}>
              <Icon icon={X} size={14} />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
