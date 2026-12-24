import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Lightbulb, MessageSquarePlus, Search, Trash2 } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { relDate } from '../lib/date';
import { WikiText } from '../lib/WikiText';
import { Icon } from './Icon';
import {
  createDialogueCard,
  deleteDialogueCard,
  listDialogueCards,
  parseRawDialogue,
  updateDialogueNodeLink,
  type DialogueCard,
  type DialogueTurn,
} from '../db/dialogues';

const APPS = ['DeepSeek', 'Gemini', 'ChatGPT', 'Claude', 'Cherry Studio', '其他'];

export function DialoguePanel({ onCountChange }: { onCountChange?: (count: number) => void }) {
  const nodes = useAppStore(s => s.nodes);
  const openWiki = useAppStore(s => s.openWiki);
  const selectNode = useAppStore(s => s.selectNode);
  const setView = useAppStore(s => s.setView);

  const [cards, setCards] = useState<DialogueCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [sourceApp, setSourceApp] = useState('DeepSeek');
  const [nodeId, setNodeId] = useState('');
  const [raw, setRaw] = useState('');
  const [previewTurns, setPreviewTurns] = useState<DialogueTurn[]>([]);
  const [selectedTurns, setSelectedTurns] = useState<boolean[]>([]);
  const [saving, setSaving] = useState(false);

  const reload = async () => {
    try {
      const list = await listDialogueCards();
      setCards(list);
      onCountChange?.(list.length);
      if (list.length && !expandedId) setExpandedId(list[0].id);
    } catch (e) {
      toast(`读取 AI 对话失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePreview = () => {
    const parsed = parseRawDialogue(raw);
    if (!parsed.length) {
      toast('没有识别到对话内容，请先粘贴', { tone: 'danger' });
      return;
    }
    setPreviewTurns(parsed);
    setSelectedTurns(parsed.map(() => true));
  };

  const handleSave = async () => {
    const baseTurns = previewTurns.length ? previewTurns : parseRawDialogue(raw);
    const chosen = previewTurns.length
      ? baseTurns.filter((_, i) => selectedTurns[i] !== false)
      : baseTurns;
    if (!chosen.length) {
      toast('请至少保留一轮对话再保存', { tone: 'danger' });
      return;
    }
    setSaving(true);
    try {
      const created = await createDialogueCard({ title, sourceApp, nodeId, turns: chosen });
      const next = [created, ...cards];
      setCards(next);
      onCountChange?.(next.length);
      setExpandedId(created.id);
      setTitle('');
      setRaw('');
      setNodeId('');
      setPreviewTurns([]);
      setSelectedTurns([]);
      toast(created.nodeId ? '已保存对话并挂为知识节点出处' : '已保存 AI 对话卡');
    } catch (e) {
      toast(`保存失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const handleRelink = async (cardId: string, nextNodeId: string) => {
    try {
      await updateDialogueNodeLink(cardId, nextNodeId);
      setCards(prev => prev.map(c => (c.id === cardId ? { ...c, nodeId: nextNodeId } : c)));
      toast(nextNodeId ? '已更新关联知识节点' : '已取消节点关联');
    } catch (e) {
      toast(`更新关联失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    }
  };

  const handleDelete = async (card: DialogueCard) => {
    const ok = await confirmAction({
      title: '删除这条 AI 对话？',
      message: `确定删除对话「${card.title}」吗？`,
      detail: '对话会从「收集 → 对话导入」移除；如果它关联了知识节点，对应的出处证据也会一并移除。此操作不能撤销。',
      confirmLabel: '确认删除对话',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteDialogueCard(card.id);
      const next = cards.filter(c => c.id !== card.id);
      setCards(next);
      onCountChange?.(next.length);
      toast('已删除对话记录');
    } catch (e) {
      toast(`删除失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cards;
    return cards.filter(c => `${c.title} ${c.sourceApp} ${c.body}`.toLowerCase().includes(q));
  }, [cards, query]);

  return (
    <div className="form-stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card-head">
          <div className="t-card row"><Icon icon={MessageSquarePlus} /> 导入 AI 学习对话</div>
          <span className="t-cap">单条写入 SQLite · 支持去噪勾选</span>
        </div>

        <div className="grid-3" style={{ gap: 10, marginBottom: 10 }}>
          <label className="field-lbl">
            对话标题（可留空自动截取）
            <input id="dialogue-title" className="input" placeholder="如：理解梯度下降的直觉" value={title} onChange={e => setTitle(e.target.value)} />
          </label>
          <label className="field-lbl">
            来源平台
            <select id="dialogue-app" className="select" value={sourceApp} onChange={e => setSourceApp(e.target.value)}>
              {APPS.map(app => <option key={app} value={app}>{app}</option>)}
            </select>
          </label>
          <label className="field-lbl">
            关联知识节点（计入出处证据）
            <select id="dialogue-node" className="select" value={nodeId} onChange={e => setNodeId(e.target.value)}>
              <option value="">暂不关联</option>
              {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
            </select>
          </label>
        </div>

        <label className="field-lbl">
          粘贴对话文本（识别 我 / User / You 与 AI / DeepSeek / Gemini / ChatGPT / Claude）
          <textarea
            id="dialogue-raw"
            className="textarea mono"
            style={{ minHeight: 112, fontSize: 12 }}
            placeholder={'我：请用生活例子解释梯度下降？\nAI：想象你蒙着眼往山谷走，梯度是最陡方向，学习率是每步迈多大…'}
            value={raw}
            onChange={e => { setRaw(e.target.value); setPreviewTurns([]); }}
          />
        </label>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <button type="button" id="dialogue-preview-btn" className="btn" onClick={handlePreview} disabled={!raw.trim()}>
            解析去噪预览
          </button>
          <button type="button" id="dialogue-save-btn" className="btn btn-brand" onClick={handleSave} disabled={saving || !raw.trim()}>
            <Icon icon={Check} /> {saving ? '保存中…' : '保存对话卡'}
          </button>
        </div>

        {previewTurns.length > 0 && (
          <div className="section-inset" style={{ marginTop: 12 }}>
            <div className="t-cap" style={{ marginBottom: 8 }}>
              识别到 <b>{previewTurns.length}</b> 轮发言，取消勾选即可丢掉多余寒暄：
            </div>
            <div className="form-stack" style={{ gap: 6 }}>
              {previewTurns.map((t, i) => (
                <label key={i} className="row" style={{ alignItems: 'flex-start', padding: '7px 9px', background: 'var(--surface)', borderRadius: 'var(--radius)', cursor: 'pointer', fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={selectedTurns[i] !== false}
                    onChange={e => setSelectedTurns(prev => prev.map((v, idx) => (idx === i ? e.target.checked : v)))}
                    style={{ marginTop: 4 }}
                  />
                  <span>
                    <b style={{ color: t.role === 'user' ? 'var(--brand)' : 'var(--sem-ok)' }}>{t.role === 'user' ? '我' : 'AI'}：</b>
                    {t.text.length > 260 ? `${t.text.slice(0, 260)}…` : t.text}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="t-card">已保存的对话 ({filtered.length})</div>
        <label className="search-box">
          <Icon icon={Search} className="search-ico" />
          <input id="dialogue-search" className="input" placeholder="搜索对话标题或正文…" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
      </div>

      {loading && <div className="empty">正在读取 SQLite 对话记录…</div>}

      {!loading && filtered.map(card => {
        const open = expandedId === card.id;
        const linkedNode = nodes.find(n => n.id === card.nodeId);
        return (
          <article key={card.id} className="card">
            <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="node-link-btn grow"
                onClick={() => setExpandedId(open ? null : card.id)}
                style={{ fontSize: 15, fontWeight: 700 }}
              >
                <span className="pill pill-info">{card.sourceApp}</span>
                <span>{card.title}</span>
                <span className="t-cap mono">{card.turns.length} 轮 · {relDate(card.date)}</span>
              </button>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="icon-btn" onClick={() => setExpandedId(open ? null : card.id)} aria-label={open ? '收起对话' : '展开对话'}>
                  <Icon icon={open ? ChevronUp : ChevronDown} />
                </button>
                <button type="button" className="icon-btn" onClick={() => handleDelete(card)} aria-label="删除对话">
                  <Icon icon={Trash2} size={15} />
                </button>
              </div>
            </div>

            {open && (
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border-soft)' }}>
                <div className="form-stack" style={{ gap: 8, marginBottom: 12 }}>
                  {card.turns.map((t, idx) => (
                    <div
                      key={idx}
                      className="section-inset"
                      style={{
                        borderLeft: `3px solid ${t.role === 'user' ? 'var(--brand)' : 'var(--sem-ok)'}`,
                        whiteSpace: 'pre-wrap',
                        fontSize: 13.5,
                      }}
                    >
                      <b style={{ color: t.role === 'user' ? 'var(--brand)' : 'var(--sem-ok)' }}>{t.role === 'user' ? '我' : 'AI'}：</b>
                      <WikiText text={t.text} onOpen={openWiki} />
                    </div>
                  ))}
                </div>
                <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <label className="row" style={{ gap: 6 }}>
                    <span className="t-cap">关联节点：</span>
                    <select className="select" style={{ width: 200, minHeight: 32 }} value={card.nodeId} onChange={e => handleRelink(card.id, e.target.value)}>
                      <option value="">暂不关联</option>
                      {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
                    </select>
                  </label>
                  {linkedNode && (
                    <button type="button" className="btn btn-sm" onClick={() => { selectNode(linkedNode.id); setView('knowledge'); }}>
                      <Icon icon={Lightbulb} size={14} /> 查看「{linkedNode.title}」证据
                    </button>
                  )}
                </div>
              </div>
            )}
          </article>
        );
      })}

      {!loading && !filtered.length && (
        <div className="empty">还没有匹配的 AI 对话。把上面输入框贴一段聊天记录试一试。</div>
      )}
    </div>
  );
}
