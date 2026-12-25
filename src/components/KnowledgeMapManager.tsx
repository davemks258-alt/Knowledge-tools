import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { THEMES } from '../types';
import type { KnowledgeMapTheme } from '../types';
import {
  KNOWLEDGE_MAP_COLORS, KNOWLEDGE_MAP_COLOR_NAMES, knowledgeMapThemeLabel, nextMapColor,
} from '../lib/knowledgeMaps';
import { confirmAction } from '../store/confirmStore';
import { toast } from '../store/toastStore';
import { Icon } from './Icon';

interface KnowledgeMapManagerProps {
  onClose: () => void;
}

/** Manage the "backpacks": create / rename / recolor / theme / delete empty maps. Each map has the same capabilities. */
export function KnowledgeMapManager({ onClose }: KnowledgeMapManagerProps) {
  const maps = useAppStore(s => s.knowledgeMaps);
  const activeMapId = useAppStore(s => s.activeMapId);
  const nodes = useAppStore(s => s.nodes);
  const addKnowledgeMap = useAppStore(s => s.addKnowledgeMap);
  const updateKnowledgeMap = useAppStore(s => s.updateKnowledgeMap);
  const deleteKnowledgeMap = useAppStore(s => s.deleteKnowledgeMap);
  const setActiveKnowledgeMap = useAppStore(s => s.setActiveKnowledgeMap);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(KNOWLEDGE_MAP_COLORS[0]);
  const [theme, setTheme] = useState<KnowledgeMapTheme>('inherit');
  const [error, setError] = useState('');

  const resetForm = (forCreate = true) => {
    setEditingId(null);
    setName('');
    setColor(nextMapColor(maps));
    setTheme('inherit');
    setError('');
    if (!forCreate) { /* keep palette default */ }
  };

  useEffect(() => {
    setName('');
    setColor(nextMapColor(maps));
    setTheme('inherit');
    setError('');
    setEditingId(null);
    // Run once on mount; later updates are handled by resetForm.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const startCreate = () => {
    resetForm(true);
  };

  const startEdit = (id: string) => {
    const map = maps.find(m => m.id === id);
    if (!map) return;
    setEditingId(id);
    setName(map.name);
    setColor(map.color);
    setTheme(map.theme);
    setError('');
  };

  const save = () => {
    setError('');
    const clean = name.trim();
    if (!clean) {
      setError('请给知识网起一个名字。');
      return;
    }
    if (editingId) {
      const res = updateKnowledgeMap(editingId, { name: clean, color, theme });
      if (!res.ok) { setError(res.error || '保存失败'); return; }
      toast(`已保存知识网「${clean}」`);
      onClose();
      return;
    }
    const id = addKnowledgeMap(clean, color, theme);
    if (!id) {
      setError('知识网名称为空，或已经有一张同名的知识网了，请换个名字。');
      return;
    }
    setActiveKnowledgeMap(id);
    toast(`已创建并切换到「${clean}」`);
    onClose();
  };

  const remove = async (id: string) => {
    const map = maps.find(m => m.id === id);
    if (!map) return;
    const count = nodes.filter(n => n.mapId === id).length;
    if (count > 0) {
      setError(`「${map.name}」里还有 ${count} 个节点，请先把节点移到别的知识网或删除节点，再删除这张知识网。`);
      return;
    }
    const ok = await confirmAction({
      title: '删除这张知识网？',
      message: `确定删除空知识网「${map.name}」吗？`,
      detail: '这张网没有节点，删除不会丢失知识节点；它的名称、颜色和独立主题设置会被移除。至少会保留一张知识网。',
      confirmLabel: '删除知识网',
      tone: 'danger',
    });
    if (!ok) return;
    const res = await deleteKnowledgeMap(id);
    if (!res.ok) { setError(res.error || '删除失败'); return; }
    toast(`已删除知识网「${map.name}」`);
    if (editingId === id) resetForm(true);
  };

  return createPortal(
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal knowledge-map-modal" id="knowledge-map-modal" role="dialog" aria-modal="true" aria-label="管理知识网">
        <div className="modal-head">
          <div>
            <div className="eyebrow">KNOWLEDGE MAPS</div>
            <h2 className="t-sec m-0">管理知识网</h2>
            <div className="t-cap" style={{ marginTop: 4 }}>每片知识网都有自己的节点、连线、自测题、复习排期、颜色和主题；功能与容量完全一样。</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭知识网管理"><Icon icon={X} /></button>
        </div>

        <div className="map-manager-list" id="map-manager-list">
          {maps.map(m => {
            const count = nodes.filter(n => n.mapId === m.id).length;
            const active = m.id === activeMapId;
            return (
              <div key={m.id} className={`map-manager-row${active ? ' active' : ''}${editingId === m.id ? ' editing' : ''}`} data-map-id={m.id}>
                <span className="knowledge-map-dot" style={{ background: m.color }} aria-hidden="true" />
                <div className="grow">
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <b>{m.name}</b>
                    {active && <span className="pill pill-info">当前</span>}
                    <span className="t-cap">{count} 个节点</span>
                  </div>
                  <div className="t-cap">{knowledgeMapThemeLabel(m.theme)}</div>
                </div>
                <div className="row-wrap" style={{ gap: 5 }}>
                  {!active && (
                    <button type="button" className="btn btn-sm" data-map-activate={m.id} onClick={() => { setActiveKnowledgeMap(m.id); toast(`已切换到「${m.name}」`); }}>切换</button>
                  )}
                  <button type="button" className="btn btn-sm" data-map-edit={m.id} onClick={() => startEdit(m.id)}><Icon icon={Pencil} size={13} /> 编辑</button>
                  <button type="button" className="btn btn-sm btn-quiet" data-map-delete={m.id} onClick={() => { void remove(m.id); }}><Icon icon={Trash2} size={13} /> 删除</button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="map-manager-form section-inset">
          <div className="between" style={{ marginBottom: 8 }}>
            <div className="t-card">{editingId ? '编辑知识网' : '新建知识网'}</div>
            {editingId && (
              <button type="button" className="btn btn-sm btn-quiet" id="map-manager-cancel-edit" onClick={startCreate}>取消编辑，改为新建</button>
            )}
          </div>
          <div className="form-stack">
            <label className="field-lbl">
              知识网名称
              <input
                id="map-manager-name"
                className="input"
                maxLength={40}
                placeholder="例如：心理学、线性代数、英语…"
                value={name}
                onChange={e => { setName(e.target.value); setError(''); }}
                autoFocus
              />
            </label>
            <div>
              <div className="t-cap" style={{ fontWeight: 700, marginBottom: 5 }}>颜色标签（只是识别色，不改整个软件主题）</div>
              <div className="map-color-row" role="group" aria-label="选择知识网颜色">
                {KNOWLEDGE_MAP_COLORS.map((c, i) => (
                  <button
                    key={c}
                    type="button"
                    className={`map-color-swatch${color.toLowerCase() === c.toLowerCase() ? ' active' : ''}`}
                    style={{ background: c }}
                    title={KNOWLEDGE_MAP_COLOR_NAMES[i]}
                    aria-label={`${KNOWLEDGE_MAP_COLOR_NAMES[i]}色`}
                    aria-pressed={color.toLowerCase() === c.toLowerCase()}
                    data-map-color={c}
                    onClick={() => { setColor(c); setError(''); }}
                  >
                    {color.toLowerCase() === c.toLowerCase() && <Icon icon={Check} size={14} />}
                  </button>
                ))}
              </div>
            </div>
            <label className="field-lbl">
              这片网的主题
              <select id="map-manager-theme" className="select" value={theme} onChange={e => { setTheme(e.target.value as KnowledgeMapTheme); setError(''); }}>
                <option value="inherit">跟随全局主题</option>
                {THEMES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <div className="t-cap">选“跟随全局主题”会使用个人中心的全局主题；选其它主题后，在「知识」页打开这片网时整个窗口会切到该主题，离开知识页恢复全局主题。</div>
            {error && <div id="map-manager-error" className="quiz-editor-error" role="alert">{error}</div>}
            <div className="modal-actions" style={{ marginTop: 4 }}>
              {editingId && <button type="button" className="btn btn-quiet" id="map-manager-cancel" onClick={startCreate}>取消编辑</button>}
              <button type="button" className="btn btn-brand" id="map-manager-save" onClick={save}>
                <Icon icon={editingId ? Check : Plus} size={15} /> {editingId ? '保存修改' : '创建并切换'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Top bar shown on the Knowledge page: one active "backpack" at a time, plus manager button. */
export function KnowledgeMapBar({ onCreate }: { onCreate: () => void }) {
  const maps = useAppStore(s => s.knowledgeMaps);
  const activeMapId = useAppStore(s => s.activeMapId);
  const nodes = useAppStore(s => s.nodes);
  const setActiveKnowledgeMap = useAppStore(s => s.setActiveKnowledgeMap);

  return (
    <div className="knowledge-map-bar" id="knowledge-map-bar" aria-label="知识网切换">
      <div className="knowledge-map-chips">
        {maps.map(m => {
          const count = nodes.filter(n => n.mapId === m.id).length;
          const active = m.id === activeMapId;
          return (
            <button
              key={m.id}
              type="button"
              className={`knowledge-map-chip${active ? ' active' : ''}`}
              data-map-switch={m.id}
              aria-pressed={active}
              title={`${m.name} · ${count} 个节点`}
              onClick={() => { if (!active) { setActiveKnowledgeMap(m.id); toast(`已切换到「${m.name}」`); } }}
            >
              <span className="knowledge-map-dot" style={{ background: m.color }} />
              <span>{m.name}</span>
              <span className="knowledge-map-count">{count}</span>
            </button>
          );
        })}
      </div>
      <button type="button" id="knowledge-map-manage" className="btn btn-sm" onClick={onCreate}>
        <Icon icon={Plus} size={14} /> 新建 / 管理知识网
      </button>
    </div>
  );
}
