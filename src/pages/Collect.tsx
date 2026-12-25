import { useEffect, useMemo, useState } from 'react';
import {
  Lightbulb, ListTodo, MoreHorizontal, Pencil, Pin, PinOff, Plus, RotateCcw, Search, Trash2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { relDate } from '../lib/date';
import { prettyLocator } from '../lib/locator';
import { Icon } from '../components/Icon';
import { WikiText } from '../lib/WikiText';
import { RichText } from '../lib/richText';
import { DialoguePanel } from '../components/DialoguePanel';
import { ExcerptDialog } from '../components/ExcerptDialog';
import { listDialogueCards } from '../db/dialogues';
import type { CollectTab, Excerpt } from '../types';

const TABS: { id: CollectTab; label: string }[] = [
  { id: 'notes', label: '便利签' },
  { id: 'excerpts', label: '摘录卡' },
  { id: 'aichat', label: '对话导入' },
  { id: 'trash', label: '回收站' },
];

function NoteMoreMenu({ noteId, pinned }: { noteId: string; pinned: boolean }) {
  const togglePin = useAppStore(s => s.togglePinNote);
  const noteToTask = useAppStore(s => s.noteToTask);
  const noteToNode = useAppStore(s => s.noteToNode);
  const deleteNote = useAppStore(s => s.deleteNote);
  const restoreTrash = useAppStore(s => s.restoreTrash);

  return (
    <>
      <button type="button" className="menu-item" onClick={() => { togglePin(noteId); toast(pinned ? '已取消置顶' : '已置顶'); }}>
        {pinned ? <PinOff size={14} strokeWidth={1.65} /> : <Pin size={14} strokeWidth={1.65} />} {pinned ? '取消置顶' : '置顶卡片'}
      </button>
      <button type="button" className="menu-item" onClick={() => { noteToTask(noteId); toast('已转为待办任务'); }}>
        <Icon icon={ListTodo} size={14} /> 转为待办
      </button>
      <button type="button" className="menu-item" onClick={() => { noteToNode(noteId); toast('已升为知识节点'); }}>
        <Icon icon={Lightbulb} size={14} /> 升为知识节点
      </button>
      <button
        type="button"
        className="menu-item danger"
        onClick={() => {
          const trashId = deleteNote(noteId);
          if (trashId) {
            toast('已移入回收站', { actionLabel: '撤销', onAction: () => { restoreTrash(trashId); toast('已恢复便签'); } });
          }
        }}
      >
        <Icon icon={Trash2} size={14} /> 移入回收站
      </button>
    </>
  );
}

export function Collect() {
  const tab = useAppStore(s => s.collectTab);
  const setTab = useAppStore(s => s.setCollectTab);
  const notes = useAppStore(s => s.notes);
  const excerpts = useAppStore(s => s.excerpts);
  const trash = useAppStore(s => s.trash);
  const nodes = useAppStore(s => s.nodes);
  const addNote = useAppStore(s => s.addNote);
  const setView = useAppStore(s => s.setView);
  const selectNode = useAppStore(s => s.selectNode);
  const openWiki = useAppStore(s => s.openWiki);
  const noteToTask = useAppStore(s => s.noteToTask);
  const noteToNode = useAppStore(s => s.noteToNode);
  const deleteNote = useAppStore(s => s.deleteNote);
  const deleteExcerpt = useAppStore(s => s.deleteExcerpt);
  const restoreTrash = useAppStore(s => s.restoreTrash);
  const purgeTrash = useAppStore(s => s.purgeTrash);
  const emptyTrash = useAppStore(s => s.emptyTrash);
  const togglePinNote = useAppStore(s => s.togglePinNote);

  const [noteText, setNoteText] = useState('');
  const [noteTag, setNoteTag] = useState('灵感');
  const [noteQuery, setNoteQuery] = useState('');
  const [noteTagFilter, setNoteTagFilter] = useState('all');
  const [excerptQuery, setExcerptQuery] = useState('');
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [excerptDialog, setExcerptDialog] = useState<{ editing: Excerpt | null } | null>(null);
  const [dialogueCount, setDialogueCount] = useState(0);

  useEffect(() => {
    const close = () => setOpenMenu(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  useEffect(() => {
    listDialogueCards().then(list => setDialogueCount(list.length)).catch(() => setDialogueCount(0));
  }, []);

  const tags = useMemo(() => Array.from(new Set(notes.map(n => n.tag).filter(Boolean))), [notes]);
  const filteredNotes = useMemo(() => {
    const q = noteQuery.trim().toLowerCase();
    return notes
      .filter(n => noteTagFilter === 'all' || n.tag === noteTagFilter)
      .filter(n => !q || n.text.toLowerCase().includes(q))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [notes, noteTagFilter, noteQuery]);
  const filteredExcerpts = useMemo(() => {
    const q = excerptQuery.trim().toLowerCase();
    return excerpts.filter(e => !q || `${e.quote} ${e.showParaphrase !== false ? e.paraphrase : ''} ${e.sourceTitle}`.toLowerCase().includes(q));
  }, [excerpts, excerptQuery]);

  const submitNote = () => {
    const trimmed = noteText.trim();
    if (!trimmed) return;
    const id = addNote(trimmed, noteTag);
    if (id) {
      setNoteText('');
      toast('已存入收集箱');
    }
  };

  const undoableDeleteNote = (id: string) => {
    const trashId = deleteNote(id);
    if (!trashId) return;
    toast('已移入回收站', { actionLabel: '撤销', onAction: () => { restoreTrash(trashId); toast('已恢复便签'); } });
  };

  const undoableDeleteExcerpt = (id: string) => {
    const trashId = deleteExcerpt(id);
    if (!trashId) return;
    toast('已移入回收站', { actionLabel: '撤销', onAction: () => { restoreTrash(trashId); toast('已恢复摘录卡'); } });
  };

  const counts: Record<CollectTab, number> = {
    notes: notes.length,
    excerpts: excerpts.length,
    aichat: dialogueCount,
    trash: trash.length,
  };

  return (
    <div>
      <div className="page-head" style={{ marginBottom: 14 }}>
        <div>
          <div className="eyebrow">收集 · 输入层</div>
          <h1 className="t-title">收集</h1>
          <div className="t-meta" style={{ marginTop: 4 }}>先把碎片、原文与 AI 对话收进来，再决定哪一条值得成为知识证据。</div>
        </div>
        <div className="chip-bar" role="tablist" aria-label="收集子板块">
          {TABS.map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`chip${tab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label} ({counts[t.id]})
            </button>
          ))}
        </div>
      </div>

      {tab === 'notes' && (
        <>
          <div className="card inline-add-card">
            <div className="inline-add-row">
              <input
                id="note-input"
                className="input"
                placeholder="记下想法，回车存入（用 [[概念名]] 自动建未解锁节点）…"
                value={noteText}
                onChange={e => setNoteText(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submitNote(); }}
              />
              <select id="note-tag" className="select" value={noteTag} onChange={e => setNoteTag(e.target.value)} aria-label="便签标签">
                {['灵感', '待学', '方法论', '摘抄'].map(t => <option key={t}>{t}</option>)}
              </select>
              <button type="button" className="btn btn-brand" onClick={submitNote} disabled={!noteText.trim()}>存入</button>
            </div>
          </div>

          <div className="filter-row">
            <div className="chip-bar">
              <button type="button" className={`chip${noteTagFilter === 'all' ? ' active' : ''}`} onClick={() => setNoteTagFilter('all')}>全部</button>
              {tags.map(tag => (
                <button key={tag} type="button" className={`chip${noteTagFilter === tag ? ' active' : ''}`} onClick={() => setNoteTagFilter(tag)}>{tag}</button>
              ))}
            </div>
            <label className="search-box">
              <Icon icon={Search} className="search-ico" />
              <input id="note-search" className="input" aria-label="搜索便签" placeholder="搜索便签关键词…" value={noteQuery} onChange={e => setNoteQuery(e.target.value)} />
            </label>
          </div>

          <div className="grid-auto" id="notes-grid">
            {filteredNotes.map(n => (
              <article key={n.id} className={`card note-card${n.pinned ? ' featured' : ''}`}>
                <div className="between">
                  <span className="pill">{n.tag}</span>
                  <span className="t-cap mono">{relDate(n.date)}</span>
                </div>
                <div className="note-text"><WikiText text={n.text} onOpen={openWiki} /></div>
                <div className="note-foot between">
                  {n.tag === '待学' ? (
                    <button type="button" className="btn btn-sm" onClick={() => { noteToTask(n.id); toast('已转为待办任务'); }}>
                      <Icon icon={ListTodo} size={14} /> 转待办
                    </button>
                  ) : (
                    <button type="button" className="btn btn-sm" onClick={() => { noteToNode(n.id); toast('已升为知识节点'); }}>
                      <Icon icon={Lightbulb} size={14} /> 升为节点
                    </button>
                  )}
                  <div className={`more-wrap${openMenu === `note:${n.id}` ? ' open' : ''}`}>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="更多操作"
                      onClick={e => { e.stopPropagation(); setOpenMenu(openMenu === `note:${n.id}` ? null : `note:${n.id}`); }}
                    >
                      <Icon icon={MoreHorizontal} />
                    </button>
                    <div className="more-menu">
                      <NoteMoreMenu noteId={n.id} pinned={n.pinned} />
                    </div>
                  </div>
                </div>
              </article>
            ))}
            {!filteredNotes.length && <div className="empty" style={{ gridColumn: '1 / -1' }}>没有匹配的便利签。换个关键词，或者记下第一条想法。</div>}
          </div>
        </>
      )}

      {tab === 'excerpts' && (
        <>
          <div className="between" style={{ marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className="btn btn-brand" onClick={() => setExcerptDialog({ editing: null })}>
              <Icon icon={Plus} /> 新建摘录卡
            </button>
            <div className="row-wrap">
              <span className="t-cap hide-sm">把原文、转述、出处和节点放在一张卡上，以后复习时能找回原处。</span>
              <label className="search-box">
                <Icon icon={Search} className="search-ico" />
                <input id="excerpt-search" className="input" aria-label="搜索摘录卡" placeholder="搜索原文 / 转述 / 出处…" value={excerptQuery} onChange={e => setExcerptQuery(e.target.value)} />
              </label>
            </div>
          </div>
          <div className="grid-auto" id="excerpts-grid">
            {filteredExcerpts.map(ex => {
              const node = nodes.find(n => n.id === ex.nodeId);
              return (
                <article key={ex.id} className="card excerpt-card">
                  <div className="between">
                    <span className="pill pill-info excerpt-meta-source">{ex.sourceTitle || '未标出处'}{ex.locator ? ` · ${prettyLocator(ex.locator)}` : ''}</span>
                    <span className="t-cap mono">{relDate(ex.date)}</span>
                  </div>
                  <blockquote className="excerpt-quote"><WikiText text={ex.quote} onOpen={openWiki} /></blockquote>
                  {ex.showParaphrase !== false && ex.paraphrase.trim() && (
                    <div className="excerpt-body"><b>我的转述：</b><RichText text={ex.paraphrase} onOpen={openWiki} /></div>
                  )}
                  <div className="note-foot between">
                    {node ? (
                      <button type="button" className="btn btn-sm" onClick={() => { selectNode(node.id); setView('knowledge'); }}>
                        <Icon icon={Lightbulb} size={14} /> {node.title}
                      </button>
                    ) : <span className="pill pill-warn">未关联节点</span>}
                    <div className={`more-wrap${openMenu === `ex:${ex.id}` ? ' open' : ''}`}>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="更多操作"
                        onClick={e => { e.stopPropagation(); setOpenMenu(openMenu === `ex:${ex.id}` ? null : `ex:${ex.id}`); }}
                      >
                        <Icon icon={MoreHorizontal} />
                      </button>
                      <div className="more-menu">
                        <button type="button" className="menu-item" onClick={() => setExcerptDialog({ editing: ex })}>
                          <Icon icon={Pencil} size={14} /> 编辑摘录
                        </button>
                        <button type="button" className="menu-item danger" onClick={() => undoableDeleteExcerpt(ex.id)}>
                          <Icon icon={Trash2} size={14} /> 移入回收站
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
            {!filteredExcerpts.length && (
              <div className="empty" style={{ gridColumn: '1 / -1' }}>
                {excerpts.length ? '没有匹配的摘录卡。' : '还没有摘录卡。资料库接入阅读器后，你可以直接在书里划选；现在也可以先手动新建一张。'}
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'aichat' && <DialoguePanel onCountChange={setDialogueCount} />}

      {tab === 'trash' && (
        <div className="card">
          <div className="card-head">
            <div className="t-card">回收站（软删除保护）</div>
            {trash.length > 0 ? (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  const ok = await confirmAction({
                    title: '永久清空回收站？',
                    message: '确定永久清空回收站吗？',
                    detail: '回收站里的便签、摘录和待办会被永久删除，清空后无法恢复。',
                    confirmLabel: '永久清空',
                    tone: 'danger',
                  });
                  if (!ok) return;
                  emptyTrash();
                  toast('回收站已清空');
                }}
              >
                <Icon icon={Trash2} size={14} /> 清空回收站
              </button>
            ) : null}
          </div>
          {trash.map(entry => {
            const title = entry.kind === 'note'
              ? (entry.item as { text: string }).text
              : entry.kind === 'excerpt'
                ? (entry.item as { quote: string }).quote
                : (entry.item as { title: string }).title;
            const kindLabel = entry.kind === 'note' ? '便签' : entry.kind === 'excerpt' ? '摘录' : '待办';
            return (
              <div className="between section-inset trash-row" key={entry.id}>
                <div className="grow">
                  <span className="pill trash-kind">{kindLabel}</span>
                  <span className="trash-title">{title.slice(0, 56)}</span>
                  <span className="t-cap mono" style={{ marginLeft: 8 }}>删除于 {relDate(entry.deletedAt.slice(0, 10))}</span>
                </div>
                <div className="row">
                  <button type="button" className="btn btn-sm" onClick={() => { restoreTrash(entry.id); toast('已恢复'); }}>
                    <Icon icon={RotateCcw} size={14} /> 恢复
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    style={{ color: 'var(--sem-danger)' }}
                    onClick={() => { purgeTrash(entry.id); toast('已彻底删除'); }}
                  >
                    彻底删除
                  </button>
                </div>
              </div>
            );
          })}
          {!trash.length && (
            <div className="empty">
              <Icon icon={Trash2} size={24} style={{ opacity: 0.55, marginBottom: 4 }} /><br />
              回收站是空的。删除便利签或摘录卡后，可以先在这里反悔。
            </div>
          )}
        </div>
      )}

      {excerptDialog && <ExcerptDialog editing={excerptDialog.editing} onClose={() => setExcerptDialog(null)} />}
    </div>
  );
}
