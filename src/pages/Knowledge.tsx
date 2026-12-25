import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  BookMarked, Check, CircleHelp, GitBranch, Lightbulb, Link2, Map, Minus, Pin, Plus, Trash2, Wrench, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAppStore, type RoadmapImportItem } from '../store/useAppStore';
import { useReaderStore } from '../store/readerStore';
import { NODE_STATUS_META, NODE_TYPE_META } from '../types';
import type { KnowledgeNode, NodeStatus, NodeType } from '../types';
import { getEvidence } from '../lib/evidence';
import { isTauriRuntime } from '../db/sqlite';
import { listExtendedEvidenceForNode, listExtendedEvidenceCounts, type ExtendedEvidence } from '../db/library';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { Icon } from '../components/Icon';
import { KnowledgeMapBar, KnowledgeMapManager } from '../components/KnowledgeMapManager';

const TYPE_ICON: Record<NodeType, LucideIcon> = {
  concept: Lightbulb, skill: Wrench, fact: Pin, doubt: CircleHelp,
};
const STATUS_DOT: Record<NodeStatus, string> = {
  locked: '#8A8275', available: '#C27803', learning: '#1D5E96', mastered: '#216E4E', review: '#B42318',
};
const NODE_W = 178;

const ROADMAP_SAMPLES = {
  ai: `- Python 编程基础\n  - 数据分析与 NumPy\n    - 统计学基础\n  - 机器学习入门\n    - 监督学习与回归\n    - 神经网络直觉\n      - Transformer 原理`,
  book: `- 认知心理学导论\n  - 第1章 注意力与工作记忆\n  - 第2章 长期记忆与提取练习\n    - 间隔重复策略\n  - 第3章 概念理解与迁移`,
  custom: `- 我的学习目标\n  - 前置知识 A\n    - 核心子主题 A1\n  - 前置知识 B`,
};

function parseRoadmap(text: string): RoadmapImportItem[] {
  const stack: string[] = [];
  const items: RoadmapImportItem[] = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    const depth = Math.floor((raw.match(/^\s*/)?.[0].length ?? 0) / 2);
    const title = raw.replace(/^\s*[-*•]\s*/, '').trim();
    if (!title) continue;
    const parent = depth > 0 ? (stack[depth - 1] ?? null) : null;
    items.push({ title, depth, parent });
    stack[depth] = title;
  }
  return items;
}

function RoadmapModal({ onClose }: { onClose: () => void }) {
  const importRoadmap = useAppStore(s => s.importRoadmap);
  const [text, setText] = useState(ROADMAP_SAMPLES.ai);
  const items = useMemo(() => parseRoadmap(text), [text]);

  const copyPrompt = () => {
    const prompt = '我想系统学习【在这里填主题】。请帮我输出一条循序渐进的学习路线大纲，只输出 Markdown 缩进列表（每行 "- " 开头，下级依赖缩进 2 个空格，共 8~12 个节点，不要多余解释）。';
    void navigator.clipboard?.writeText(prompt);
    toast('已复制提问指令，粘贴给任意 AI 后把结果贴回来！');
  };

  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="导入学习路线或书本目录">
        <div className="modal-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>ROADMAP IMPORT</div>
            <h2 className="t-sec m-0">导入学习路线 / 书本目录</h2>
            <div className="t-meta">每行一个节点，每 2 个空格缩进代表上下级前置依赖。</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon icon={X} /></button>
        </div>

        <div className="chip-bar" style={{ marginBottom: 10 }}>
          <button type="button" className="chip" onClick={() => setText(ROADMAP_SAMPLES.ai)}>AI 路线示例</button>
          <button type="button" className="chip" onClick={() => setText(ROADMAP_SAMPLES.book)}>书本目录示例</button>
          <button type="button" className="chip" onClick={() => setText(ROADMAP_SAMPLES.custom)}>空白模板</button>
          <button type="button" className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={copyPrompt}>复制给 AI 的生成指令</button>
        </div>

        <div className="grid-2" style={{ gap: 12 }}>
          <label className="field-lbl">大纲文本
            <textarea className="textarea mono" style={{ minHeight: 200, fontSize: 12 }} value={text} onChange={e => setText(e.target.value)} />
          </label>
          <div className="section-inset" style={{ maxHeight: 230, overflowY: 'auto' }}>
            <div className="t-cap" style={{ fontWeight: 700, marginBottom: 6 }}>实时预览（{items.length} 个节点）</div>
            {items.map((it, idx) => (
              <div key={idx} style={{ padding: `2px 0 2px ${it.depth * 14}px`, fontSize: 12.5 }}>
                {it.depth === 0 ? '✨' : '↳'} <b>{it.title}</b>
                {it.parent && <span className="t-cap">（前置：{it.parent}）</span>}
              </div>
            ))}
          </div>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-brand" disabled={!items.length} onClick={() => {
            const count = importRoadmap(items);
            toast(`已导入 ${count} 个新节点并连好前置依赖`);
            onClose();
          }}>确认生成节点</button>
        </div>
      </div>
    </div>
  );
}

function AddNodeModal({ onClose }: { onClose: () => void }) {
  const addNode = useAppStore(s => s.addNode);
  const [title, setTitle] = useState('');
  const [type, setType] = useState<NodeType>('concept');
  const [status, setStatus] = useState<NodeStatus>('locked');
  const [tags, setTags] = useState('');

  const save = () => {
    if (!title.trim()) return;
    addNode({ title, type, status, tags: tags.split(/[,，]/).map(s => s.trim()).filter(Boolean) });
    toast('已新建知识节点');
    onClose();
  };

  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal small" role="dialog" aria-modal="true" aria-label="新建知识节点">
        <div className="modal-head">
          <h2 className="t-sec m-0">新建知识节点</h2>
          <button type="button" className="icon-btn" onClick={onClose}><Icon icon={X} /></button>
        </div>
        <div className="form-stack">
          <label className="field-lbl">节点名称<input className="input" autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="如：贝叶斯定理" onKeyDown={e => e.key === 'Enter' && save()} /></label>
          <div className="grid-2" style={{ gap: 10 }}>
            <label className="field-lbl">类型
              <select className="select" value={type} onChange={e => setType(e.target.value as NodeType)}>
                {Object.entries(NODE_TYPE_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label className="field-lbl">初始状态
              <select className="select" value={status} onChange={e => setStatus(e.target.value as NodeStatus)}>
                {Object.entries(NODE_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
          </div>
          <label className="field-lbl">标签（逗号分隔）<input className="input" value={tags} onChange={e => setTags(e.target.value)} placeholder="概率, AI" /></label>
          <div className="modal-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>取消</button>
            <button type="button" className="btn btn-brand" onClick={save} disabled={!title.trim()}>创建</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Knowledge() {
  const allNodes = useAppStore(s => s.nodes);
  const knowledgeMaps = useAppStore(s => s.knowledgeMaps);
  const activeMapId = useAppStore(s => s.activeMapId);
  const activeMap = knowledgeMaps.find(m => m.id === activeMapId);
  const nodes = useMemo(() => allNodes.filter(n => n.mapId === activeMapId), [allNodes, activeMapId]);
  const excerpts = useAppStore(s => s.excerpts);
  const selectedNodeId = useAppStore(s => s.selectedNodeId);
  const selectNode = useAppStore(s => s.selectNode);
  const setActiveKnowledgeMap = useAppStore(s => s.setActiveKnowledgeMap);
  const moveNodeToMap = useAppStore(s => s.moveNodeToMap);
  const setView = useAppStore(s => s.setView);
  const updateNode = useAppStore(s => s.updateNode);
  const moveNode = useAppStore(s => s.moveNode);
  const deleteNode = useAppStore(s => s.deleteNode);
  const setNodeStatus = useAppStore(s => s.setNodeStatus);
  const addPrereq = useAppStore(s => s.addPrereq);
  const removePrereq = useAppStore(s => s.removePrereq);
  const toggleRelated = useAppStore(s => s.toggleRelated);
  const addNodeSource = useAppStore(s => s.addNodeSource);
  const removeNodeSource = useAppStore(s => s.removeNodeSource);
  const addNodeQuiz = useAppStore(s => s.addNodeQuiz);
  const deleteNodeQuiz = useAppStore(s => s.deleteNodeQuiz);
  const markQuizResult = useAppStore(s => s.markQuizResult);
  const addTask = useAppStore(s => s.addTask);

  const openReader = useReaderStore(s => s.openReader);
  const desktop = isTauriRuntime();

  const [mode, setMode] = useState<'select' | 'prereq' | 'related'>('select');
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<'none' | 'noSource' | 'noSummary' | 'noQuiz' | 'unverified'>('none');
  const [dragPos, setDragPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const [addModal, setAddModal] = useState(false);
  const [roadmapOpen, setRoadmapOpen] = useState(false);
  const [mapManagerOpen, setMapManagerOpen] = useState(false);
  const [relatedA, setRelatedA] = useState('');
  const [relatedB, setRelatedB] = useState('');

  const [extEvidence, setExtEvidence] = useState<ExtendedEvidence[]>([]);
  const [extCounts, setExtCounts] = useState<Record<string, number>>({});
  const [manualSrc, setManualSrc] = useState('');
  const [quizQ, setQuizQ] = useState('');
  const [quizA, setQuizA] = useState('');
  const [showQuizForm, setShowQuizForm] = useState(false);

  const dragRef = useRef<{ type: 'node' | 'pan'; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const selected = nodes.find(n => n.id === selectedNodeId) ?? nodes[0] ?? null;

  useEffect(() => {
    setMode('select');
    setConnectFrom(null);
    setRelatedA('');
    setRelatedB('');
    setHighlight('none');
    setDragPos(null);
    setHoverId(null);
  }, [activeMapId]);

  // Related links are stored symmetrically in both nodes; show each pair once in the top related bar.
  const relatedPairs = useMemo(() => {
    const pairs: Array<{ key: string; a: KnowledgeNode; b: KnowledgeNode }> = [];
    const seen = new Set<string>();
    for (const n of nodes) {
      for (const rid of n.related) {
        const other = nodes.find(x => x.id === rid);
        if (!other) continue;
        const key = [n.id, rid].sort().join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ key, a: n, b: other });
      }
    }
    return pairs;
  }, [nodes]);
  const relatedAlready = !!relatedA && !!relatedB && !!nodes.find(n => n.id === relatedA)?.related.includes(relatedB);

  useEffect(() => {
    let cancelled = false;
    if (!desktop || !selected?.id) { setExtEvidence([]); return; }
    listExtendedEvidenceForNode(selected.id).then(rows => {
      if (!cancelled) setExtEvidence(rows);
    }).catch(() => { if (!cancelled) setExtEvidence([]); });
    return () => { cancelled = true; };
  }, [selected?.id, desktop]);

  useEffect(() => {
    let cancelled = false;
    if (!desktop) { setExtCounts({}); return; }
    listExtendedEvidenceCounts().then(rows => {
      if (!cancelled) setExtCounts(rows);
    }).catch(() => { if (!cancelled) setExtCounts({}); });
    return () => { cancelled = true; };
  }, [desktop, nodes.length, excerpts.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mode !== 'select') {
        setMode('select'); setConnectFrom(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  const posOf = (n: { id: string; x: number; y: number }) =>
    dragPos && dragPos.id === n.id ? { x: dragPos.x, y: dragPos.y } : { x: n.x, y: n.y };

  const focusSet = useMemo(() => {
    const set = new Set<string>();
    if (!hoverId || mode !== 'select') return set;
    set.add(hoverId);
    const up = (id: string) => {
      const n = nodes.find(x => x.id === id);
      n?.prereqs.forEach(p => { if (!set.has(p)) { set.add(p); up(p); } });
    };
    const dn = (id: string) => {
      nodes.filter(x => x.prereqs.includes(id)).forEach(c => { if (!set.has(c.id)) { set.add(c.id); dn(c.id); } });
    };
    up(hoverId); dn(hoverId);
    return set;
  }, [hoverId, mode, nodes]);

  const onNodePointerDown = (e: ReactPointerEvent<HTMLButtonElement>, nodeId: string, x: number, y: number) => {
    e.stopPropagation();
    if (mode !== 'select') {
      if (!connectFrom) { setConnectFrom(nodeId); return; }
      if (connectFrom === nodeId) { setConnectFrom(null); return; }
      if (mode === 'prereq') {
        if (addPrereq(nodeId, connectFrom)) toast('已添加前置依赖连线');
      } else {
        const had = !!nodes.find(n => n.id === connectFrom)?.related.includes(nodeId);
        toggleRelated(connectFrom, nodeId);
        toast(had ? '已移除相关关系' : '已添加相关虚线');
      }
      setMode('select'); setConnectFrom(null);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { type: 'node', id: nodeId, sx: e.clientX, sy: e.clientY, ox: x, oy: y, moved: false };
  };

  const onCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.graph-node')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { type: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y, moved: false };
  };

  const onCanvasPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.type === 'node' && d.id) {
      const dx = (e.clientX - d.sx) / zoom;
      const dy = (e.clientY - d.sy) / zoom;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      setDragPos({ id: d.id, x: Math.max(10, Math.round(d.ox + dx)), y: Math.max(10, Math.round(d.oy + dy)) });
    } else if (d.type === 'pan') {
      setPan({ x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) });
    }
  };

  const onCanvasPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.type === 'node' && d.id) {
      if (d.moved && dragPos && dragPos.id === d.id) moveNode(d.id, dragPos.x, dragPos.y);
      else selectNode(d.id);
      setDragPos(null);
    }
  };

  const edges = useMemo(() => {
    const result: React.ReactNode[] = [];
    nodes.forEach(target => {
      const tp = posOf(target);
      target.prereqs.forEach(pid => {
        const src = nodes.find(n => n.id === pid); if (!src) return;
        const sp = posOf(src);
        const x1 = sp.x + NODE_W, y1 = sp.y + 34, x2 = tp.x, y2 = tp.y + 34;
        const dx = Math.max(38, Math.abs(x2 - x1) * 0.48);
        const ok = src.status === 'mastered';
        const inPath = !hoverId || (focusSet.has(src.id) && focusSet.has(target.id));
        result.push(
          <path key={`p:${src.id}:${target.id}`}
            d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
            fill="none" stroke={ok ? 'var(--sem-ok)' : 'var(--ink-2)'} strokeWidth={ok ? 2.4 : 1.7}
            strokeDasharray={ok ? undefined : '5 5'} opacity={inPath ? 0.85 : 0.14}
            markerEnd={`url(#${ok ? 'arrow-ok' : 'arrow-def'})`} />,
        );
      });
      target.related.forEach(rid => {
        if (target.id >= rid) return;
        const src = nodes.find(n => n.id === rid); if (!src) return;
        const sp = posOf(src);
        const inPath = !hoverId || (focusSet.has(src.id) && focusSet.has(target.id));
        result.push(
          <line key={`r:${target.id}:${rid}`}
            x1={sp.x + NODE_W / 2} y1={sp.y + 34} x2={tp.x + NODE_W / 2} y2={tp.y + 34}
            stroke="var(--ink-muted)" strokeWidth={1.3} strokeDasharray="4 5" opacity={inPath ? 0.5 : 0.08} />,
        );
      });
    });
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, dragPos, hoverId, focusSet]);

  const handleDeleteNode = async () => {
    if (!selected) return;
    const title = selected.title;
    const ok = await confirmAction({
      title: '删除这个知识节点？',
      message: `确定删除节点「${title}」吗？`,
      detail: '与它有关的前置依赖、相关虚线、摘录/对话证据关联会一并清理；节点上的自测题也会删除。此操作不能撤销。',
      confirmLabel: '确认删除节点',
      tone: 'danger',
    });
    if (!ok) return;
    deleteNode(selected.id);
    toast(`已删除节点「${title}」`);
  };

  const handleMoveNode = async (targetMapId: string) => {
    if (!selected || !targetMapId) return;
    const target = knowledgeMaps.find(m => m.id === targetMapId);
    if (!target || target.id === selected.mapId) return;
    const removedEdges = selected.prereqs.length + selected.related.length
      + nodes.filter(n => n.id !== selected.id && n.prereqs.includes(selected.id)).length;
    const ok = await confirmAction({
      title: '移动节点到其他知识网？',
      message: `把「${selected.title}」移到「${target.name}」？`,
      detail: removedEdges > 0
        ? `它会带着总结、掌握状态、自测题、复习排期和摘录/待办关联一起过去。它与当前网其他节点之间的 ${removedEdges} 条前置/相关连线会被移除；移动后可在新网内重新连线。移动后会自动切到目标知识网。`
        : '它会带着总结、掌握状态、自测题、复习排期和摘录/待办关联一起过去，移过去后会自动切到目标知识网。',
      confirmLabel: '移动节点',
      tone: 'default',
    });
    if (!ok) return;
    const res = await moveNodeToMap(selected.id, targetMapId);
    if (!res.ok) {
      toast(res.error || '移动失败', { tone: 'danger' });
      return;
    }
    setActiveKnowledgeMap(targetMapId);
    toast(`已把「${selected.title}」移到「${target.name}」${res.removedEdges > 0 ? `，断开 ${res.removedEdges} 条旧连线` : ''}`);
  };

  const addRelatedFromBar = () => {
    if (!relatedA || !relatedB || relatedA === relatedB) return;
    const a = nodes.find(n => n.id === relatedA);
    const b = nodes.find(n => n.id === relatedB);
    if (!a || !b) return;
    if (a.related.includes(relatedB)) { toast('这两个节点已经是相关关系'); return; }
    toggleRelated(relatedA, relatedB);
    toast(`已添加相关虚线：${a.title} ↔ ${b.title}`);
    setRelatedA('');
    setRelatedB('');
  };

  const lodSimple = zoom < 0.65;

  return (
    <div>
      <div className="page-head" style={{ marginBottom: 14 }}>
        <div>
          <div className="eyebrow">知识 · 多领域知识网</div>
          <h1 className="t-title">知识{activeMap ? ` · ${activeMap.name}` : ''}</h1>
          <div className="t-meta" style={{ marginTop: 4 }}>每片网独立保存节点、连线、掌握度、自测题与复习排期；拖动排版、连前置、做自测，三项证据全满自动点亮「已掌握」。</div>
        </div>
        <div className="chip-bar">
          <span className="pill pill-info">当前网知识节点 {nodes.length} 个</span>
          <button type="button" className="chip" onClick={() => setView('reflect')}>去「复盘与疑惑」记问题 ↗</button>
        </div>
      </div>

      <KnowledgeMapBar onCreate={() => setMapManagerOpen(true)} />

      <div className="graph-layout">
        <div className="card graph-frame">
          <div className="graph-toolbar">
            <div className="row-wrap" style={{ gap: 6 }}>
              <button type="button" className="btn btn-sm btn-brand" onClick={() => setAddModal(true)}><Icon icon={Plus} size={14} /> 新建节点</button>
              <button type="button" className={`btn btn-sm${mode === 'prereq' ? ' btn-ok' : ''}`} onClick={() => { setMode(mode === 'prereq' ? 'select' : 'prereq'); setConnectFrom(null); }}><Icon icon={GitBranch} size={14} /> 前置连线</button>
              <button type="button" className={`btn btn-sm${mode === 'related' ? ' btn-ok' : ''}`} onClick={() => { setMode(mode === 'related' ? 'select' : 'related'); setConnectFrom(null); }}><Icon icon={Link2} size={14} /> 相关虚线</button>
              <button type="button" className="btn btn-sm" onClick={() => setRoadmapOpen(true)}><Icon icon={Map} size={14} /> 导入路线/目录</button>
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <select className="select" style={{ width: 'auto', minHeight: 30, padding: '0 8px', fontSize: 12 }} value={highlight} onChange={e => setHighlight(e.target.value as typeof highlight)}>
                <option value="none">高亮检查：关</option>
                <option value="noSource">缺出处</option>
                <option value="noSummary">缺总结</option>
                <option value="noQuiz">缺自测</option>
                <option value="unverified">未验掌握</option>
              </select>
              <button type="button" className="icon-btn" onClick={() => setZoom(z => Math.max(0.45, Number((z - 0.15).toFixed(2))))}><Icon icon={Minus} size={14} /></button>
              <span className="mono t-cap" style={{ minWidth: 38, textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
              <button type="button" className="icon-btn" onClick={() => setZoom(z => Math.min(1.8, Number((z + 0.15).toFixed(2))))}><Icon icon={Plus} size={14} /></button>
              <button type="button" className="btn btn-sm btn-quiet" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>居中</button>
            </div>
          </div>

          {!nodes.length && (
            <div className="empty knowledge-map-empty" id="knowledge-map-empty">
              这片知识网还没有节点。点上面的「新建节点」添加；也可以在顶部切换或新建其它知识网。
            </div>
          )}

          {mode === 'prereq' && (
            <div className="between" style={{ padding: '7px 14px', background: 'var(--sem-warn-bg)', color: 'var(--sem-warn)', fontSize: 12.5, fontWeight: 700, borderBottom: '1px solid var(--sem-warn)' }}>
              <span>{connectFrom ? '前置连线：请再点击「目标节点」' : '前置连线：请先点击「前置节点」'}</span>
              <button type="button" className="btn btn-sm" onClick={() => { setMode('select'); setConnectFrom(null); }}>退出 (Esc)</button>
            </div>
          )}

          {mode === 'related' && (
            <div className="related-manage-bar" id="related-manage-bar">
              <div className="related-manage-head">
                <div>
                  <b>相关虚线管理</b>
                  <span className="t-cap"> · {connectFrom ? `已选「${nodes.find(n => n.id === connectFrom)?.title ?? ''}」，再点另一个节点可新建` : '可直接点 × 移除下面已有的虚线；或在画布上点两个节点新建相关'}</span>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => { setMode('select'); setConnectFrom(null); }}>退出相关虚线 (Esc)</button>
              </div>
              <div className="related-edge-list" id="related-edge-list">
                {relatedPairs.map(({ key, a, b }) => (
                  <span key={key} className="related-edge-chip" data-related-pair={key}>
                    <span>{a.title}</span><span className="related-arrow">↔</span><span>{b.title}</span>
                    <button
                      type="button" className="related-remove-btn"
                      aria-label={`移除相关虚线 ${a.title} ↔ ${b.title}`} title="移除这条相关虚线"
                      onClick={() => { toggleRelated(a.id, b.id); toast(`已移除相关虚线：${a.title} ↔ ${b.title}`); }}
                    >×</button>
                  </span>
                ))}
                {!relatedPairs.length && <span className="t-cap">暂时没有任何相关虚线。</span>}
              </div>
              <div className="related-add-row">
                <span className="t-cap" style={{ fontWeight: 700 }}>添加相关虚线：</span>
                <select id="related-add-left" className="select" aria-label="选择相关节点 A" value={relatedA} onChange={e => setRelatedA(e.target.value)}>
                  <option value="">节点 A…</option>
                  {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
                </select>
                <span className="related-arrow">↔</span>
                <select id="related-add-right" className="select" aria-label="选择相关节点 B" value={relatedB} onChange={e => setRelatedB(e.target.value)}>
                  <option value="">节点 B…</option>
                  {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
                </select>
                <button type="button" id="related-add-btn" className="btn btn-sm btn-brand" disabled={!relatedA || !relatedB || relatedA === relatedB || relatedAlready} onClick={addRelatedFromBar}>
                  {relatedAlready ? '已经是相关关系' : '+ 添加相关虚线'}
                </button>
              </div>
            </div>
          )}

          <div
            className="graph-canvas"
            style={{ cursor: mode !== 'select' ? 'crosshair' : 'grab', touchAction: 'none' }}
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={onCanvasPointerUp}
          >
            <div className="graph-world" style={{ width: 2000, height: 1200, transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: '0 0' }}>
              <svg className="graph-svg" viewBox="0 0 2000 1200" aria-hidden="true">
                <defs>
                  <marker id="arrow-def" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9z" fill="var(--ink-2)" /></marker>
                  <marker id="arrow-ok" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9z" fill="var(--sem-ok)" /></marker>
                </defs>
                {edges}
              </svg>
              {nodes.map(n => {
                const ev = getEvidence(n, excerpts, extCounts[n.id] ?? 0);
                const status = NODE_STATUS_META[n.status] ?? NODE_STATUS_META.locked;
                const p = posOf(n);
                const dim = hoverId && mode === 'select' && !focusSet.has(n.id);
                const warn = (highlight === 'noSource' && n.status !== 'locked' && !ev.hasSource)
                  || (highlight === 'noSummary' && n.status !== 'locked' && !ev.hasSummary)
                  || (highlight === 'noQuiz' && n.status !== 'locked' && !ev.hasQuiz)
                  || (highlight === 'unverified' && !!n.manualUnverified);
                return (
                  <button
                    key={n.id} type="button" data-node-id={n.id}
                    className={`graph-node ${n.status === 'locked' ? 'locked' : ''} ${n.status === 'mastered' ? 'mastered' : ''} ${selected?.id === n.id ? 'selected' : ''}`}
                    style={{
                      left: p.x, top: p.y, width: NODE_W,
                      opacity: dim ? 0.22 : undefined,
                      outline: warn ? '2.5px dashed var(--sem-warn)' : undefined,
                    }}
                    onPointerDown={e => onNodePointerDown(e, n.id, p.x, p.y)}
                    onMouseEnter={() => setHoverId(n.id)}
                    onMouseLeave={() => setHoverId(null)}
                  >
                    <span className="graph-node-top">
                      <span className="row" style={{ gap: 5 }}>
                        <span className="legend-dot" style={{ background: STATUS_DOT[n.status] }} />
                        {!lodSimple && NODE_TYPE_META[n.type].label}
                      </span>
                      {!lodSimple && <span>{status.label}</span>}
                    </span>
                    <span className="graph-node-title" style={{ display: 'block' }}>{n.title}</span>
                    {!lodSimple && (
                      <span className="graph-node-meta">
                        <span className={`pill ${ev.hasSource ? 'pill-ok' : ''}`}>{ev.hasSource ? '✓' : '·'}出处</span>
                        <span className={`pill ${ev.hasSummary ? 'pill-ok' : ''}`}>{ev.hasSummary ? '✓' : '·'}总结</span>
                        <span className={`pill ${ev.hasQuiz ? 'pill-ok' : ''}`}>{ev.hasQuiz ? '✓' : '·'}自测</span>
                        {n.manualUnverified && <span className="pill pill-warn">未验</span>}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="graph-legend">
            {Object.entries(NODE_STATUS_META).map(([k, m]) => (
              <span key={k}><span className="legend-dot" style={{ background: STATUS_DOT[k as NodeStatus] }} /> {m.label}</span>
            ))}
            <span className="t-cap">｜拖拽空白平移 · 悬停高亮依赖路径</span>
          </div>
        </div>

        <aside className="card inspector" aria-label="节点详情">
          {selected ? (() => {
            const ev = getEvidence(selected, excerpts, extEvidence.length);
            const TypeIcon = TYPE_ICON[selected.type] ?? Lightbulb;
            const candidates = nodes.filter(x => x.id !== selected.id && !selected.prereqs.includes(x.id));
            return (
              <>
                <div className="between" style={{ gap: 8 }}>
                  <div className="t-cap row" style={{ gap: 5 }}><Icon icon={TypeIcon} size={14} /> 节点编辑</div>
                  <button type="button" className="btn btn-sm btn-quiet" style={{ color: 'var(--sem-danger)' }} onClick={() => { void handleDeleteNode(); }}>
                    <Icon icon={Trash2} size={14} /> 删除
                  </button>
                </div>

                <input className="input" style={{ fontWeight: 700, fontSize: 15 }} value={selected.title} onChange={e => updateNode(selected.id, { title: e.target.value })} />
                <div className="grid-2" style={{ gap: 8 }}>
                  <select className="select" value={selected.type} onChange={e => updateNode(selected.id, { type: e.target.value as NodeType })}>
                    {Object.entries(NODE_TYPE_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </select>
                  <select className="select" value={selected.status} onChange={e => {
                    const res = setNodeStatus(selected.id, e.target.value as NodeStatus, extEvidence.length);
                    if (res.unverified) toast('已手动标记已掌握（未通过三重验证，挂「未验」标记）');
                  }}>
                    {Object.entries(NODE_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </select>
                </div>
                {selected.manualUnverified && <span className="pill pill-warn">手动覆盖已掌握（未完成三重验证）</span>}

                {knowledgeMaps.length > 1 && (
                  <label className="field-lbl" style={{ fontSize: 12 }}>
                    移动到其他知识网
                    <select
                      id="move-node-map"
                      className="select"
                      style={{ minHeight: 32, fontSize: 12 }}
                      value=""
                      onChange={e => { const target = e.target.value; e.target.value = ''; if (target) void handleMoveNode(target); }}
                    >
                      <option value="">选择目标知识网…</option>
                      {knowledgeMaps.filter(m => m.id !== activeMapId).map(m => (
                        <option key={m.id} value={m.id}>→ {m.name}</option>
                      ))}
                    </select>
                  </label>
                )}

                <div className="section-inset" style={{ fontSize: 13 }}>
                  <div className="between" style={{ marginBottom: 4 }}>
                    <span className="t-cap" style={{ fontWeight: 700 }}>费曼总结（{ev.hasSummary ? '已达标 ✓' : `${selected.summary.trim().length}/20 字`}）</span>
                  </div>
                  <textarea className="textarea" style={{ minHeight: 72, fontSize: 12.5 }} placeholder="用自己的话讲清楚这个概念…"
                    value={selected.summary} onChange={e => updateNode(selected.id, { summary: e.target.value })} />
                </div>

                <div>
                  <div className="between" style={{ marginBottom: 7 }}>
                    <div className="t-card">出处证据</div>
                    <span className={`pill ${ev.hasSource ? 'pill-ok' : ''}`}>{ev.totalSources} 条</span>
                  </div>
                  <div className="evidence-list">
                    {ev.excerpts.map(ex => (
                      <div className="evidence-item" key={ex.id}>
                        <div className="grow">
                          <div className="evidence-tag">摘录 · {ex.sourceTitle}{ex.locator ? ` · ${ex.locator}` : ''}</div>
                          <div>“{ex.quote}”</div>
                          {ex.sourceId && desktop && (
                            <button type="button" className="btn btn-sm evidence-jump" onClick={() => { openReader(ex.sourceId!, ex.locator); setView('library'); }}>回原文 ↗</button>
                          )}
                        </div>
                      </div>
                    ))}
                    {extEvidence.map(item => (
                      <div className="evidence-item source" key={item.id}>
                        <div className="grow">
                          <div className="evidence-tag">{item.type === 'video_ts' ? '网课时间戳' : 'AI 对话'}</div>
                          <div className="evidence-ref">{item.title}</div>
                          {item.type === 'video_ts' && item.sourceId && desktop && (
                            <button type="button" className="btn btn-sm evidence-jump" onClick={() => { openReader(item.sourceId, item.locator); setView('library'); }}>回看 {item.locator} ↗</button>
                          )}
                        </div>
                      </div>
                    ))}
                    {ev.manualSources.map((s, i) => (
                      <div className="evidence-item source" key={`${s.title}-${i}`}>
                        <div className="between grow">
                          <span>{s.title}</span>
                          <button type="button" className="icon-btn" onClick={() => removeNodeSource(selected.id, i)}><X size={12} /></button>
                        </div>
                      </div>
                    ))}
                    <div className="row" style={{ gap: 6 }}>
                      <input className="input" style={{ minHeight: 30, fontSize: 12 }} placeholder="手动补一条出处…" value={manualSrc} onChange={e => setManualSrc(e.target.value)} />
                      <button type="button" className="btn btn-sm" onClick={() => { if (manualSrc.trim()) { addNodeSource(selected.id, manualSrc); setManualSrc(''); } }}>添加</button>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="between" style={{ marginBottom: 6 }}>
                    <div className="t-card">自测题（{ev.passedQuizCount}/{ev.quizCount}）</div>
                    <button type="button" className="btn btn-sm" onClick={() => setShowQuizForm(v => !v)}>{showQuizForm ? '收起' : '+ 出题'}</button>
                  </div>
                  {showQuizForm && (
                    <div className="section-inset form-stack" style={{ marginBottom: 8 }}>
                      <input className="input" placeholder="问题（考察理解而非死记）" value={quizQ} onChange={e => setQuizQ(e.target.value)} />
                      <textarea className="textarea" style={{ minHeight: 54 }} placeholder="参考答案 / 评分标准" value={quizA} onChange={e => setQuizA(e.target.value)} />
                      <button type="button" className="btn btn-sm btn-brand" onClick={() => { if (quizQ.trim()) { addNodeQuiz(selected.id, quizQ, quizA); setQuizQ(''); setQuizA(''); setShowQuizForm(false); } }}>保存题目</button>
                    </div>
                  )}
                  <div className="form-stack" style={{ gap: 6 }}>
                    {(selected.quizzes ?? []).map(q => (
                      <div key={q.id} className="section-inset" style={{ fontSize: 12 }}>
                        <div className="between"><b>问：{q.q}</b><button type="button" className="icon-btn" onClick={() => deleteNodeQuiz(selected.id, q.id)}><X size={12} /></button></div>
                        {q.a && <div className="t-cap" style={{ margin: '3px 0' }}>答：{q.a}</div>}
                        <div className="row-wrap" style={{ marginTop: 5 }}>
                          <button type="button" className={`btn btn-sm${q.passed ? ' btn-ok' : ''}`} onClick={() => markQuizResult(selected.id, q.id, true, extEvidence.length)}>
                            <Icon icon={Check} size={13} /> {q.passed ? '再次答对（复习）' : '答对了'}
                          </button>
                          <button type="button" className="btn btn-sm btn-quiet" onClick={() => markQuizResult(selected.id, q.id, false, extEvidence.length)}>答错→待复习</button>
                          {q.nextReviewAt && <span className="t-cap mono">下次复习：{q.nextReviewAt.slice(5)}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="t-cap" style={{ fontWeight: 700, marginBottom: 5 }}>前置依赖（全部掌握自动解锁）</div>
                  <div className="row-wrap" style={{ gap: 5, marginBottom: 6 }}>
                    {selected.prereqs.map(pid => {
                      const p = nodes.find(x => x.id === pid);
                      return p ? <span key={pid} className="pill">{p.title} <button type="button" style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer' }} onClick={() => removePrereq(selected.id, pid)}>×</button></span> : null;
                    })}
                  </div>
                  <select className="select" style={{ minHeight: 30, fontSize: 12 }} value="" onChange={e => { if (e.target.value) addPrereq(selected.id, e.target.value); }}>
                    <option value="">+ 添加前置节点…</option>
                    {candidates.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                </div>

                <div id="related-nodes-panel">
                  <div className="t-cap" style={{ fontWeight: 700, marginBottom: 5 }}>相关节点（只读，虚线增删请到顶部「相关虚线」）</div>
                  <div className="row-wrap" style={{ gap: 5, marginBottom: 14 }}>
                    {selected.related.map(rid => {
                      const r = nodes.find(x => x.id === rid);
                      return r ? <span key={rid} className="pill" data-related-node={rid}>{r.title}</span> : null;
                    })}
                    {!selected.related.length && <span className="t-cap">暂无相关节点。</span>}
                  </div>
                </div>

                <button type="button" className="btn btn-sm" onClick={() => { addTask({ title: `学习：${selected.title}`, nodeId: selected.id }); toast('已生成绑定待办，去「番茄钟」待办清单查看'); }}>
                  <Icon icon={BookMarked} size={14} /> 生成待办去专注
                </button>
              </>
            );
          })() : <div className="empty">{nodes.length ? '点击左侧节点开始编辑。' : '这片知识网还没有节点，点上方「新建节点」开始。'}</div>}
        </aside>
      </div>

      {addModal && <AddNodeModal onClose={() => setAddModal(false)} />}
      {roadmapOpen && <RoadmapModal onClose={() => setRoadmapOpen(false)} />}
      {mapManagerOpen && <KnowledgeMapManager onClose={() => setMapManagerOpen(false)} />}
    </div>
  );
}
