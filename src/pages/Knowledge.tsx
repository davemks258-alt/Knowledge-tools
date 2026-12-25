import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  BookMarked, Check, CircleHelp, GitBranch, Lightbulb, Link2, Map, Minus, Pin, Plus, Trash2, Wrench, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAppStore, type RoadmapImportItem } from '../store/useAppStore';
import { useReaderStore } from '../store/readerStore';
import { NODE_STATUS_META, NODE_TYPE_META } from '../types';
import type { KnowledgeContainer, KnowledgeImage, KnowledgeNode, NodeStatus, NodeType } from '../types';
import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { getEvidence } from '../lib/evidence';
import { isTauriRuntime } from '../db/sqlite';
import { listExtendedEvidenceForNode, listExtendedEvidenceCounts, readStoredSource, type ExtendedEvidence } from '../db/library';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { KNOWLEDGE_WORLD_W, KNOWLEDGE_WORLD_H, KNOWLEDGE_WORLD_PAD } from '../lib/knowledgeCanvas';
import { Icon } from '../components/Icon';
import { KnowledgeMapBar, KnowledgeMapManager } from '../components/KnowledgeMapManager';

const TYPE_ICON: Record<NodeType, LucideIcon> = {
  concept: Lightbulb, skill: Wrench, fact: Pin, doubt: CircleHelp,
};
const STATUS_DOT: Record<NodeStatus, string> = {
  locked: '#8A8275', available: '#C27803', learning: '#1D5E96', mastered: '#216E4E', review: '#B42318',
};
const NODE_W = 178;
const COMPACT_GROUP_H = 44;
/** Group title bars grow horizontally with the title (CJK chars count wider); they never wrap or get a fixed 260px width. */
function compactGroupWidth(title: string): number {
  let px = 0;
  for (const ch of Array.from(title || '')) px += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 13.5 : 7.2;
  return Math.max(180, Math.ceil(150 + px));
}

function KnowledgeImageCard({ image, zoom, nodes, onMove, onResize, onDelete, onToggleLink }: {
  image: KnowledgeImage; zoom: number; nodes: KnowledgeNode[];
  onMove: (id: string, x: number, y: number) => void; onResize: (id: string, width: number, height: number) => void; onDelete: (id: string) => void; onToggleLink: (imageId: string, nodeId: string) => void;
}) {
  const [src, setSrc] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const posRef = useRef<{ x: number; y: number } | null>(null);
  const sizeRef = useRef<{ w: number; h: number } | null>(null);
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  useEffect(() => {
    let alive = true; let url = '';
    readStoredSource(image.hash).then(buf => {
      if (!alive) return;
      url = URL.createObjectURL(new Blob([buf], { type: image.mime || 'image/png' }));
      setSrc(url);
    }).catch(() => { if (alive) setSrc(''); });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [image.hash, image.mime]);
  return (
    <div className="graph-image-card" data-image-id={image.id}
      style={{ left: pos?.x ?? image.x, top: pos?.y ?? image.y, width: size?.w ?? image.width, height: size?.h ?? image.height }}
      onPointerDown={e => {
        if ((e.target as HTMLElement).closest('button,select')) return;
        e.preventDefault();
        posRef.current = null;
        const d = { sx: e.clientX, sy: e.clientY, ox: image.x, oy: image.y, moved: false };
        dragRef.current = d;
        const onMoveWindow = (ev: PointerEvent) => {
          const dx = (ev.clientX - d.sx) / zoom, dy = (ev.clientY - d.sy) / zoom;
          if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
          const nextPos = { x: Math.max(10, Math.round(d.ox + dx)), y: Math.max(10, Math.round(d.oy + dy)) };
          posRef.current = nextPos; setPos(nextPos);
        };
        const onUpWindow = () => {
          window.removeEventListener('pointermove', onMoveWindow);
          dragRef.current = null;
          if (d.moved && posRef.current) onMove(image.id, posRef.current.x, posRef.current.y);
          setPos(null); posRef.current = null;
        };
        window.addEventListener('pointermove', onMoveWindow);
        window.addEventListener('pointerup', onUpWindow, { once: true });
      }}>
      <div className="graph-image-head"><span className="graph-image-title" title={image.fileName}>{image.title}</span><span className="t-cap">{image.linkedNodeIds.length} 链接</span><button type="button" className="graph-image-btn danger" title="删除图片卡（不删除节点）" onClick={() => onDelete(image.id)}>×</button></div>
      <div className="graph-image-body">{src ? <img src={src} alt={image.title} draggable={false} /> : <span className="t-cap">图片加载中…</span>}</div>
      <div className="graph-image-foot"><select className="select" aria-label={`把图片 ${image.title} 链接到节点`} value="" onPointerDown={e => e.stopPropagation()} onChange={e => { if (e.target.value) onToggleLink(image.id, e.target.value); }}><option value="">链接到节点…（已连 {image.linkedNodeIds.length}）</option>{nodes.map(n => <option key={n.id} value={n.id}>{image.linkedNodeIds.includes(n.id) ? '✓ ' : ''}{n.title}</option>)}</select></div>
      <button type="button" className="graph-image-resize" title="拖动缩放图片卡" aria-label={`拖动缩放图片卡 ${image.title}`}
        onPointerDown={e => {
          e.preventDefault(); e.stopPropagation();
          const d = { sx: e.clientX, sy: e.clientY, ow: image.width, oh: image.height };
          const onMoveWindow = (ev: PointerEvent) => {
            const w = Math.min(640, Math.max(120, Math.round(d.ow + (ev.clientX - d.sx) / zoom)));
            const h = Math.min(480, Math.max(80, Math.round(d.oh + (ev.clientY - d.sy) / zoom)));
            const next = { w, h }; sizeRef.current = next; setSize(next);
          };
          const onUpWindow = () => {
            window.removeEventListener('pointermove', onMoveWindow);
            if (sizeRef.current) onResize(image.id, sizeRef.current.w, sizeRef.current.h);
            setSize(null); sizeRef.current = null;
          };
          window.addEventListener('pointermove', onMoveWindow);
          window.addEventListener('pointerup', onUpWindow, { once: true });
        }} />
    </div>
  );
}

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
            <div className="t-meta">每行一个节点，每 2 个空格缩进代表层级。层级较多时：一级→领域分组，二级→主题分组，第三级起→知识节点；不足三级的目录自动按普通节点导入。</div>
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
            <div className="t-cap" style={{ fontWeight: 700, marginBottom: 6 }}>实时预览（{items.length} 行）</div>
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
            toast(`已导入 ${count} 个新节点，并自动建好分组与前置依赖`);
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
  const moveNodes = useAppStore(s => s.moveNodes);
  const deleteNode = useAppStore(s => s.deleteNode);
  const setNodeStatus = useAppStore(s => s.setNodeStatus);
  const setNodeUnlockRule = useAppStore(s => s.setNodeUnlockRule);
  const addPrereq = useAppStore(s => s.addPrereq);
  const removePrereq = useAppStore(s => s.removePrereq);
  const setPrereqNote = useAppStore(s => s.setPrereqNote);
  const toggleRelated = useAppStore(s => s.toggleRelated);
  const addNodeSource = useAppStore(s => s.addNodeSource);
  const removeNodeSource = useAppStore(s => s.removeNodeSource);
  const addNodeQuiz = useAppStore(s => s.addNodeQuiz);
  const deleteNodeQuiz = useAppStore(s => s.deleteNodeQuiz);
  const markQuizResult = useAppStore(s => s.markQuizResult);
  const addTask = useAppStore(s => s.addTask);
  const containers = useAppStore(s => s.containers) ?? [];
  const addKnowledgeContainer = useAppStore(s => s.addKnowledgeContainer);
  const renameKnowledgeContainer = useAppStore(s => s.renameKnowledgeContainer);
  const toggleKnowledgeContainerCollapsed = useAppStore(s => s.toggleKnowledgeContainerCollapsed);
  const deleteKnowledgeContainer = useAppStore(s => s.deleteKnowledgeContainer);
  const moveKnowledgeContainer = useAppStore(s => s.moveKnowledgeContainer);
  const assignNodeToContainer = useAppStore(s => s.assignNodeToContainer);
  const knowledgeImages = useAppStore(s => s.knowledgeImages) ?? [];
  const addKnowledgeImage = useAppStore(s => s.addKnowledgeImage);
  const moveKnowledgeImage = useAppStore(s => s.moveKnowledgeImage);
  const resizeKnowledgeImage = useAppStore(s => s.resizeKnowledgeImage);
  const toggleImageNodeLink = useAppStore(s => s.toggleImageNodeLink);
  const deleteKnowledgeImage = useAppStore(s => s.deleteKnowledgeImage);
  const junctionOffsets = useAppStore(s => s.junctionOffsets) ?? {};
  const setJunctionOffset = useAppStore(s => s.setJunctionOffset);
  const resetJunctionOffset = useAppStore(s => s.resetJunctionOffset);

  const openReader = useReaderStore(s => s.openReader);
  const desktop = isTauriRuntime();

  const [mode, setMode] = useState<'select' | 'prereq' | 'related'>('select');
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<'none' | 'noSource' | 'noSummary' | 'noQuiz' | 'unverified'>('none');
  const [viewMode, setViewMode] = useState<'graph' | 'outline'>('graph');
  const [dragPos, setDragPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const [dragGroup, setDragGroup] = useState<Record<string, { x: number; y: number }>>({});
  const [junctionDrag, setJunctionDrag] = useState<{ nodeId: string; x: number; y: number } | null>(null);
  const [containerDragPos, setContainerDragPos] = useState<{ id: string; x: number; y: number } | null>(null);
  const [edgeNoteEditor, setEdgeNoteEditor] = useState<{ targetId: string; prereqId: string; value: string; x: number; y: number; existing: boolean } | null>(null);
  const [renamingContainer, setRenamingContainer] = useState<{ id: string; value: string } | null>(null);
  const [multiMode, setMultiMode] = useState(false);
  const [bulkIds, setBulkIds] = useState<string[]>([]);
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

  const dragRef = useRef<{ type: 'node' | 'pan'; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean; groupIds?: string[]; origins?: Record<string, { x: number; y: number }>; multiClick?: boolean } | null>(null);
  const selected = nodes.find(n => n.id === selectedNodeId) ?? nodes[0] ?? null;

  useEffect(() => {
    setMode('select');
    setConnectFrom(null);
    setRelatedA('');
    setRelatedB('');
    setHighlight('none');
    setDragPos(null);
    setDragGroup({});
    setJunctionDrag(null);
    setContainerDragPos(null);
    setEdgeNoteEditor(null);
    setRenamingContainer(null);
    setMultiMode(false);
    setBulkIds([]);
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

  const posOf = (n: { id: string; x: number; y: number }) => {
    const gp = dragGroup[n.id];
    if (gp) return gp;
    return dragPos && dragPos.id === n.id ? { x: dragPos.x, y: dragPos.y } : { x: n.x, y: n.y };
  };

  const mapContainers = useMemo(() => containers.filter(c => c.mapId === activeMapId), [containers, activeMapId]);
  const activeMapImages = useMemo(() => knowledgeImages.filter(i => i.mapId === activeMapId), [knowledgeImages, activeMapId]);

  const handlePickImage = async () => {
    if (!isTauriRuntime()) { toast('上传图片卡需要在桌面版使用', { tone: 'danger' }); return; }
    try {
      const selected = await open({ multiple: false, directory: false, title: '选择一张图片', filters: [{ name: '图片（PNG / JPG / WebP / GIF）', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
      if (!selected || Array.isArray(selected)) return;
      const stored = await invoke<{ hash: string; originalName: string; size: number }>('store_source_file', { sourcePath: selected });
      if (stored.size > 15 * 1024 * 1024) { toast('图片太大：最多 15 MB', { tone: 'danger' }); return; }
      const bytes = new Uint8Array(await readStoredSource(stored.hash));
      const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47;
      const isJpg = bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF;
      const isGif = bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
      const isWebp = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
      if (!isPng && !isJpg && !isGif && !isWebp) { toast('文件内容不是受支持的图片（PNG / JPG / WebP / GIF）', { tone: 'danger' }); return; }
      const ext = (stored.originalName.split('.').pop() ?? 'png').toLowerCase();
      const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/png';
      const id = addKnowledgeImage({ title: stored.originalName.replace(/\.[^.]+$/, '') || '图片', fileName: stored.originalName, mime, hash: stored.hash });
      if (id) toast('已添加图片卡（只作画布视觉对象，不参与解锁）');
      else toast('图片保存结果无效，未添加', { tone: 'danger' });
    } catch (e) {
      toast(`添加图片失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    }
  };
  const hiddenNodeIds = useMemo(() => {
    const byId = new globalThis.Map(mapContainers.map(c => [c.id, c]));
    const hidden = new globalThis.Set<string>();
    for (const c of mapContainers) {
      let collapsed = false;
      let cur: typeof c | undefined = c;
      while (cur) {
        if (cur.collapsed) { collapsed = true; break; }
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      if (collapsed) c.nodeIds.forEach(id => hidden.add(id));
    }
    return hidden;
  }, [mapContainers]);
  const visibleNodes = useMemo(() => nodes.filter(n => !hiddenNodeIds.has(n.id)), [nodes, hiddenNodeIds]);
  // Directory-card containers have their own position/size. They never auto-fit around nodes and never move nodes.
  const containerBoxes = useMemo(() => {
    const allIdsFor = (cid: string, seen = new globalThis.Set<string>()): string[] => {
      if (seen.has(cid)) return [];
      seen.add(cid);
      const c = mapContainers.find(x => x.id === cid);
      if (!c) return [];
      const ids = c.nodeIds.slice();
      for (const child of mapContainers.filter(x => x.parentId === cid)) ids.push(...allIdsFor(child.id, seen));
      return ids;
    };
    return mapContainers.map((c, idx) => {
      const idsArr = Array.from(new globalThis.Set(allIdsFor(c.id)));
      const fallbackX = 720 + (idx % 3) * 380, fallbackY = 420 + Math.floor((idx % 9) / 3) * 270;
      const livePos = containerDragPos?.id === c.id ? containerDragPos : null;
      const mastered = nodes.filter(n => idsArr.includes(n.id) && n.status === 'mastered').length;
      const label = renamingContainer?.id === c.id ? renamingContainer.value : c.title;
      return {
        c, x: livePos ? livePos.x : (c.x ?? fallbackX), y: livePos ? livePos.y : (c.y ?? fallbackY),
        w: compactGroupWidth(label), h: COMPACT_GROUP_H,
        total: idsArr.length, mastered, nodeIds: idsArr,
      };
    });
  }, [mapContainers, nodes, containerDragPos, renamingContainer]);

  const visibleContainerBoxes = useMemo(() => containerBoxes.filter(({ c }) => {
    let cur = c.parentId ? mapContainers.find(x => x.id === c.parentId) : undefined;
    while (cur) {
      if (cur.collapsed) return false;
      cur = cur.parentId ? mapContainers.find(x => x.id === cur!.parentId) : undefined;
    }
    return true;
  }), [containerBoxes, mapContainers]);

  const startContainerDrag = (e: React.PointerEvent, c: KnowledgeContainer) => {
    e.preventDefault(); e.stopPropagation(); setHoverId(null);
    const live = containerDragPos?.id === c.id ? containerDragPos : null;
    const ox = live ? live.x : (c.x ?? 90), oy = live ? live.y : (c.y ?? 80);
    const w = compactGroupWidth(c.title), h = COMPACT_GROUP_H;
    let last = { x: ox, y: oy };
    const onMove = (ev: PointerEvent) => {
      const nx = Math.min(KNOWLEDGE_WORLD_W - w - 10, Math.max(10, Math.round(ox + (ev.clientX - e.clientX) / zoom)));
      const ny = Math.min(KNOWLEDGE_WORLD_H - h - 10, Math.max(10, Math.round(oy + (ev.clientY - e.clientY) / zoom)));
      last = { x: nx, y: ny }; setContainerDragPos({ id: c.id, x: nx, y: ny });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      setContainerDragPos(null);
      if (last.x !== ox || last.y !== oy) moveKnowledgeContainer(c.id, last.x, last.y);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  };


  const openEdgeNoteEditor = (targetId: string, prereqId: string, x: number, y: number) => {
    const target = nodes.find(n => n.id === targetId);
    if (!target) return;
    const value = target.edgeNotes?.[prereqId] ?? '';
    setEdgeNoteEditor({ targetId, prereqId, value, x, y, existing: !!value });
  };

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
    // 与依赖链直接相关（related）的节点也一起点亮，仍然只是视觉高亮，不改任何数据/解锁。
    nodes.forEach(n => {
      if (!set.has(n.id)) return;
      n.related.forEach(rid => {
        if (nodes.some(x => x.id === rid)) set.add(rid);
      });
    });
    return set;
  }, [hoverId, mode, nodes]);

  // 大纲视图：同一份节点/前置数据换一种树状看法；多前置节点放在第一个访问到的父节点下游，不重复渲染。
  const outlineRows = useMemo(() => {
    const byId = new globalThis.Map(nodes.map(n => [n.id, n]));
    const children = new globalThis.Map<string, KnowledgeNode[]>();
    const hasParent = new globalThis.Set<string>();
    for (const n of nodes) {
      for (const pid of n.prereqs ?? []) {
        if (pid === n.id || !byId.has(pid)) continue;
        const list = children.get(pid) ?? [];
        list.push(n); children.set(pid, list); hasParent.add(n.id);
      }
    }
    const rows: Array<{ node: KnowledgeNode; depth: number }> = [];
    const visited = new globalThis.Set<string>();
    const walk = (n: KnowledgeNode, depth: number) => {
      if (visited.has(n.id)) return;
      visited.add(n.id); rows.push({ node: n, depth });
      const kids = (children.get(n.id) ?? []).slice().sort((a, b) => a.y - b.y || a.x - b.x || a.title.localeCompare(b.title, 'zh-CN'));
      kids.forEach(k => walk(k, depth + 1));
    };
    nodes.filter(n => !hasParent.has(n.id)).sort((a, b) => a.y - b.y || a.x - b.x || a.title.localeCompare(b.title, 'zh-CN')).forEach(n => walk(n, 0));
    nodes.filter(n => !visited.has(n.id)).forEach(n => walk(n, 0));
    return rows;
  }, [nodes]);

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
    if (multiMode && mode === 'select') {
      const groupIds = bulkIds.includes(nodeId) ? bulkIds.slice() : [nodeId];
      const origins: Record<string, { x: number; y: number }> = {};
      for (const id of groupIds) {
        const n = nodes.find(x => x.id === id);
        if (n) { const p = posOf(n); origins[id] = { x: p.x, y: p.y }; }
      }
      dragRef.current = { type: 'node', id: nodeId, sx: e.clientX, sy: e.clientY, ox: x, oy: y, moved: false, groupIds, origins, multiClick: true };
      return;
    }
    dragRef.current = { type: 'node', id: nodeId, sx: e.clientX, sy: e.clientY, ox: x, oy: y, moved: false };
  };

  const onCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return; // only the left mouse button may start a canvas drag
    if ((e.target as HTMLElement).closest('.graph-node, .graph-image-card, .graph-container, .junction-handle')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { type: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y, moved: false };
  };

  const onCanvasPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    // If the left button is no longer held (e.g. mouseup happened outside the window), stop immediately.
    // Moving the pointer without holding left must never pan or drag a node.
    if ((e.buttons & 1) === 0) { dragRef.current = null; setDragPos(null); setDragGroup({}); return; }
    if (d.type === 'node' && d.id) {
      const dx = (e.clientX - d.sx) / zoom;
      const dy = (e.clientY - d.sy) / zoom;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      if (d.multiClick && d.origins) {
        const next: Record<string, { x: number; y: number }> = {};
        for (const [id, p] of Object.entries(d.origins)) next[id] = { x: Math.max(10, Math.round(p.x + dx)), y: Math.max(10, Math.round(p.y + dy)) };
        setDragGroup(next);
      } else {
        setDragPos({ id: d.id, x: Math.max(10, Math.round(d.ox + dx)), y: Math.max(10, Math.round(d.oy + dy)) });
      }
    } else if (d.type === 'pan') {
      setPan({ x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) });
    }
  };

  const onCanvasPointerUp = (e?: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.type === 'node' && d.id) {
      if (d.multiClick) {
        if (d.moved) {
          const ids = Object.keys(dragGroup);
          if (ids.length > 1) {
            moveNodes(ids.map(id => ({ id, x: dragGroup[id].x, y: dragGroup[id].y })));
            toast(`已一起移动 ${ids.length} 个节点`);
          } else if (ids.length === 1) {
            moveNode(ids[0], dragGroup[ids[0]].x, dragGroup[ids[0]].y);
          }
        } else {
          setBulkIds(prev => prev.includes(d.id!) ? prev.filter(x => x !== d.id) : [...prev, d.id!]);
          selectNode(d.id);
        }
        setDragGroup({});
      } else if (d.moved && dragPos && dragPos.id === d.id) {
        // Dropping a node on a directory card only registers membership; the node snaps back to its original spot.
        let dropContainerId: string | null = null;
        if (e) {
          for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
            const ownNode = el.closest('.graph-node');
            if (ownNode && ownNode.getAttribute('data-node-id') === d.id) continue;
            const holder = el.closest('[data-container-id]');
            const cid = holder?.getAttribute('data-container-id');
            if (cid && mapContainers.some(c => c.id === cid)) { dropContainerId = cid; break; }
          }
        }
        if (dropContainerId) {
          assignNodeToContainer(d.id, dropContainerId);
          selectNode(d.id);
          const group = mapContainers.find(c => c.id === dropContainerId);
          toast(`已归入「${group?.title ?? '分组'}」，节点保持原位`);
        } else {
          moveNode(d.id, dragPos.x, dragPos.y);
        }
      } else {
        selectNode(d.id);
        setBulkIds([]);
      }
      setDragPos(null);
    }
  };

  useEffect(() => {
    const cancelDrag = () => { dragRef.current = null; setDragPos(null); setDragGroup({}); };
    window.addEventListener('pointerup', cancelDrag);
    window.addEventListener('pointercancel', cancelDrag);
    window.addEventListener('blur', cancelDrag);
    return () => {
      window.removeEventListener('pointerup', cancelDrag);
      window.removeEventListener('pointercancel', cancelDrag);
      window.removeEventListener('blur', cancelDrag);
    };
  }, []);

  const edges = useMemo(() => {
    const result: React.ReactNode[] = [];
    const JUNCTION_GAP = 44;
    nodes.filter(n => !hiddenNodeIds.has(n.id)).forEach(target => {
      const tp = posOf(target);
      const ty = tp.y + 34;
      const prereqNodes = Array.from(new Set(target.prereqs ?? []))
        .map(pid => nodes.find(n => n.id === pid))
        .filter((n): n is KnowledgeNode => Boolean(n) && !hiddenNodeIds.has(n!.id));

      // 纯视觉汇合点：2 条及以上真实前置线先汇到一个菱形标记，再由一条主干箭头进入目标。
      // 它不创建节点、不写入数据库、不参与解锁；target.prereqs 与解锁算法完全不变。
      if (prereqNodes.length >= 2) {
        // Default junction sits 44px left of the target. A per-node visual offset lets the user drag it
        // up/down/left/right like a zipper pull; it is clamped to the canvas and kept outside the target card.
        const baseJx = tp.x - JUNCTION_GAP;
        const baseJy = ty;
        const savedOffset = junctionOffsets[target.id] ?? { x: 0, y: 0 };
        const liveDrag = junctionDrag?.nodeId === target.id ? junctionDrag : null;
        let jx = liveDrag ? liveDrag.x : baseJx + savedOffset.x;
        let jy = liveDrag ? liveDrag.y : baseJy + savedOffset.y;
        jx = Math.min(KNOWLEDGE_WORLD_W - KNOWLEDGE_WORLD_PAD, Math.max(KNOWLEDGE_WORLD_PAD, Math.round(jx)));
        jy = Math.min(KNOWLEDGE_WORLD_H - KNOWLEDGE_WORLD_PAD, Math.max(KNOWLEDGE_WORLD_PAD, Math.round(jy)));
        const hitPad = 12;
        const tl = tp.x - hitPad, tr = tp.x + NODE_W + hitPad, tt = tp.y - hitPad, tb = tp.y + 104 + hitPad;
        if (jx > tl && jx < tr && jy > tt && jy < tb) {
          const dl = jx - tl, dr = tr - jx, dt = jy - tt, db = tb - jy;
          const nearest = Math.min(dl, dr, dt, db);
          if (nearest === dl) jx = tl; else if (nearest === dr) jx = tr; else if (nearest === dt) jy = tt; else jy = tb;
        }
        const allOk = prereqNodes.every(src => src.status === 'mastered');
        const trunkColor = allOk ? 'var(--sem-ok)' : 'var(--ink-2)';
        const trunkVisible = !hoverId || focusSet.has(target.id);

        prereqNodes.forEach(src => {
          const sp = posOf(src);
          const x1 = sp.x + NODE_W, y1 = sp.y + 34;
          const ok = src.status === 'mastered';
          const dx = Math.max(28, Math.abs(jx - x1) * 0.42);
          const dir = jx >= x1 ? 1 : -1;
          const inPath = !hoverId || (focusSet.has(src.id) && focusSet.has(target.id));
          result.push(
            <path key={`p-in:${src.id}:${target.id}`}
              data-edge-kind="prereq-in" data-source-id={src.id} data-target-id={target.id}
              d={`M ${x1} ${y1} C ${x1 + dir * dx} ${y1}, ${jx - dir * dx} ${jy}, ${jx} ${jy}`}
              fill="none" stroke={ok ? 'var(--sem-ok)' : 'var(--ink-2)'} strokeWidth={ok ? 2.2 : 1.7}
              strokeDasharray={ok ? undefined : '5 5'} opacity={inPath ? 0.85 : 0.14} />,
          );
          result.push(
            <path key={`p-in-hit:${src.id}:${target.id}`} data-edge-note-hit-to={target.id} data-edge-note-hit-from={src.id} d={`M ${x1} ${y1} C ${x1 + dir * dx} ${y1}, ${jx - dir * dx} ${jy}, ${jx} ${jy}`}
              fill="none" stroke="transparent" strokeWidth={14} style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
              onClick={e => { e.stopPropagation(); openEdgeNoteEditor(target.id, src.id, Math.round((x1 + jx) / 2), Math.round((y1 + jy) / 2) + 4); }}>
              <title>点击编辑这条前置边的条件 / 公式</title>
            </path>,
          );
          const note = target.edgeNotes?.[src.id]?.trim();
          if (note) {
            const chars = Array.from(note); const shown = chars.slice(0, 22).join('') + (chars.length > 22 ? '…' : '');
            result.push(<text key={`note:${src.id}:${target.id}`} data-edge-note-to={target.id} data-edge-note-from={src.id} x={Math.round((x1 + jx) / 2)} y={Math.round((y1 + jy) / 2) - 7} textAnchor="middle" fill="var(--ink)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke" fontSize={11} fontWeight={700} fontFamily="var(--sans)" style={{ pointerEvents: 'auto', cursor: 'pointer', userSelect: 'none' }} onClick={e => { e.stopPropagation(); openEdgeNoteEditor(target.id, src.id, Math.round((x1 + jx) / 2), Math.round((y1 + jy) / 2) + 4); }}>{shown}<title>{`${src.title} → ${target.title}：${note}（点击编辑，可删除；不自动参与解锁）`}</title></text>);
          }
        });

        const TH = 104;
        const tcx = tp.x + NODE_W / 2, tcy = ty;
        const dxT = jx - tcx, dyT = jy - tcy;
        let ex: number, ey: number; let horizontalSide: boolean;
        if (Math.abs(dxT) / (NODE_W / 2) >= Math.abs(dyT) / (TH / 2)) {
          horizontalSide = true; ex = dxT < 0 ? tp.x : tp.x + NODE_W; ey = tcy;
        } else {
          horizontalSide = false; ex = tcx; ey = dyT < 0 ? tp.y : tp.y + TH;
        }
        const trunkHandle = Math.min(120, Math.max(18, Math.hypot(ex - jx, ey - jy) * 0.42));
        let trunkD: string;
        if (horizontalSide) {
          const s = ex >= jx ? 1 : -1;
          trunkD = `M ${jx} ${jy} C ${jx + s * trunkHandle} ${jy}, ${ex - s * trunkHandle} ${ey}, ${ex} ${ey}`;
        } else {
          const s = ey >= jy ? 1 : -1;
          trunkD = `M ${jx} ${jy} C ${jx} ${jy + s * trunkHandle}, ${ex} ${ey - s * trunkHandle}, ${ex} ${ey}`;
        }
        result.push(
          <path key={`p-out:${target.id}`}
            data-edge-kind="prereq-trunk" data-target-id={target.id}
            d={trunkD}
            fill="none" stroke={trunkColor} strokeWidth={allOk ? 2.4 : 1.7}
            strokeDasharray={allOk ? undefined : '5 5'} opacity={trunkVisible ? 0.9 : 0.14}
            markerEnd={`url(#${allOk ? 'arrow-ok' : 'arrow-def'})`} />,
        );
        result.push(
          <g key={`j:${target.id}`} className="junction-handle" data-visual-junction={target.id} data-junction-count={prereqNodes.length}
            data-junction-x={jx} data-junction-y={jy} data-junction-offset-x={savedOffset.x} data-junction-offset-y={savedOffset.y}
            opacity={trunkVisible ? 1 : 0.22} style={{ pointerEvents: 'auto', cursor: 'grab', touchAction: 'none' }}
            onPointerDown={e => {
              e.stopPropagation(); e.preventDefault(); setHoverId(null);
              let last = { x: jx, y: jy };
              const onMove = (ev: PointerEvent) => {
                let nx = jx + (ev.clientX - e.clientX) / zoom;
                let ny = jy + (ev.clientY - e.clientY) / zoom;
                nx = Math.min(KNOWLEDGE_WORLD_W - KNOWLEDGE_WORLD_PAD, Math.max(KNOWLEDGE_WORLD_PAD, Math.round(nx)));
                ny = Math.min(KNOWLEDGE_WORLD_H - KNOWLEDGE_WORLD_PAD, Math.max(KNOWLEDGE_WORLD_PAD, Math.round(ny)));
                if (nx > tl && nx < tr && ny > tt && ny < tb) {
                  const dl = nx - tl, dr = tr - nx, dt = ny - tt, db = tb - ny;
                  const nearest = Math.min(dl, dr, dt, db);
                  if (nearest === dl) nx = tl; else if (nearest === dr) nx = tr; else if (nearest === dt) ny = tt; else ny = tb;
                }
                last = { x: nx, y: ny };
                setJunctionDrag({ nodeId: target.id, x: nx, y: ny });
              };
              const onUp = () => {
                window.removeEventListener('pointermove', onMove);
                setJunctionDrag(null);
                if (last.x !== jx || last.y !== jy) setJunctionOffset(target.id, last.x - baseJx, last.y - baseJy);
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp, { once: true });
            }}
            onDoubleClick={e => { e.stopPropagation(); e.preventDefault(); setJunctionDrag(null); resetJunctionOffset(target.id); toast('已恢复默认汇合点位置'); }}>
            <title>{`前置汇合点（仅视觉）：${prereqNodes.map(n => n.title).join(' + ')} → ${target.title}；拖动可上下左右调节位置，双击恢复默认；不改变解锁规则`}</title>
            <circle cx={jx} cy={jy} r={16} fill="transparent" />
            <rect x={jx - 7.5} y={jy - 7.5} width={15} height={15} rx={2}
              transform={`rotate(45 ${jx} ${jy})`} fill="var(--surface)" stroke={trunkColor} strokeWidth={2.2} />
            <circle cx={jx} cy={jy} r={2.7} fill={trunkColor} />
          </g>,
        );
      } else {
        prereqNodes.forEach(src => {
          const sp = posOf(src);
          const x1 = sp.x + NODE_W, y1 = sp.y + 34, x2 = tp.x, y2 = ty;
          const dx = Math.max(38, Math.abs(x2 - x1) * 0.48);
          const ok = src.status === 'mastered';
          const inPath = !hoverId || (focusSet.has(src.id) && focusSet.has(target.id));
          result.push(
            <path key={`p:${src.id}:${target.id}`}
              data-edge-kind="prereq-direct" data-source-id={src.id} data-target-id={target.id}
              d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
              fill="none" stroke={ok ? 'var(--sem-ok)' : 'var(--ink-2)'} strokeWidth={ok ? 2.4 : 1.7}
              strokeDasharray={ok ? undefined : '5 5'} opacity={inPath ? 0.85 : 0.14}
              markerEnd={`url(#${ok ? 'arrow-ok' : 'arrow-def'})`} />,
          );
          result.push(
            <path key={`p-hit:${src.id}:${target.id}`} data-edge-note-hit-to={target.id} data-edge-note-hit-from={src.id} d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
              fill="none" stroke="transparent" strokeWidth={14} style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
              onClick={e => { e.stopPropagation(); openEdgeNoteEditor(target.id, src.id, Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2) + 4); }}>
              <title>点击编辑这条前置边的条件 / 公式</title>
            </path>,
          );
          const note = target.edgeNotes?.[src.id]?.trim();
          if (note) {
            const chars = Array.from(note); const shown = chars.slice(0, 22).join('') + (chars.length > 22 ? '…' : '');
            result.push(<text key={`note:${src.id}:${target.id}`} data-edge-note-to={target.id} data-edge-note-from={src.id} x={Math.round((x1 + x2) / 2)} y={Math.round((y1 + y2) / 2) - 7} textAnchor="middle" fill="var(--ink)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke" fontSize={11} fontWeight={700} fontFamily="var(--sans)" style={{ pointerEvents: 'auto', cursor: 'pointer', userSelect: 'none' }} onClick={e => { e.stopPropagation(); openEdgeNoteEditor(target.id, src.id, Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2) + 4); }}>{shown}<title>{`${src.title} → ${target.title}：${note}（点击编辑，可删除；不自动参与解锁）`}</title></text>);
          }
        });
      }
      target.related.forEach(rid => {
        if (hiddenNodeIds.has(rid)) return;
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
    activeMapImages.forEach(img => {
      img.linkedNodeIds.forEach(nid => {
        if (hiddenNodeIds.has(nid)) return;
        const n = nodes.find(x => x.id === nid); if (!n) return;
        const np = posOf(n);
        result.push(
          <line key={`img-link:${img.id}:${nid}`} data-image-link={`${img.id}:${nid}`}
            x1={img.x + img.width / 2} y1={img.y + img.height / 2} x2={np.x + NODE_W / 2} y2={np.y + 34}
            stroke="var(--ink-muted)" strokeWidth={1.4} strokeDasharray="2 5" opacity={0.55} />,
        );
      });
    });
    // Directory memberships are lines between independent cards; nodes never move into a container.
    const boxById = new globalThis.Map(visibleContainerBoxes.map(b => [b.c.id, b]));
    const rectAnchor = (r: { x: number; y: number; w: number; h: number }, tx: number, ty: number) => {
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      const dx = tx - cx, dy = ty - cy;
      const sx = dx === 0 ? Infinity : (r.w / 2) / Math.abs(dx);
      const sy = dy === 0 ? Infinity : (r.h / 2) / Math.abs(dy);
      const s = Math.min(sx, sy);
      return { x: Math.round(cx + dx * s), y: Math.round(cy + dy * s) };
    };
    visibleContainerBoxes.forEach(box => {
      const { c, x, y, w, h } = box;
      const parentRect = { x, y, w, h };
      // big title -> small title
      for (const child of visibleContainerBoxes.filter(b => b.c.parentId === c.id)) {
        const childRect = { x: child.x, y: child.y, w: child.w, h: child.h };
        const a = rectAnchor(parentRect, childRect.x + childRect.w / 2, childRect.y + childRect.h / 2);
        const b = rectAnchor(childRect, x + w / 2, y + h / 2);
        result.push(<line key={`member:group:${c.id}:${child.c.id}`} data-membership-kind="group-group" data-membership-from={c.id} data-membership-to={child.c.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--brand)" strokeWidth={1.8} strokeDasharray="7 4" opacity={0.7} />);
      }
      // heading -> member node (node stays at its original position)
      for (const nid of c.nodeIds) {
        if (hiddenNodeIds.has(nid)) continue;
        const n = nodes.find(x2 => x2.id === nid); if (!n) continue;
        const np = posOf(n);
        const nodeRect = { x: np.x, y: np.y, w: NODE_W, h: 104 };
        const a = rectAnchor(parentRect, np.x + NODE_W / 2, np.y + 52);
        const b = rectAnchor(nodeRect, x + w / 2, y + h / 2);
        result.push(<line key={`member:node:${c.id}:${nid}`} data-membership-kind="group-node" data-membership-from={c.id} data-membership-to={nid} data-group-link={`${c.id}:${nid}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--brand)" strokeWidth={1.5} strokeDasharray="3 4" opacity={0.65} />);
      }
    });
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, dragPos, dragGroup, hoverId, focusSet, hiddenNodeIds, activeMapImages, junctionOffsets, junctionDrag, visibleContainerBoxes]);

  const handleDeleteContainer = async (c: KnowledgeContainer) => {
    const ok = await confirmAction({
      title: '删除这个分组？',
      message: `确定删除分组「${c.title}」吗？`,
      detail: '只删除这个分组框和归属关系；组内节点不会删除，位置、内容以及节点之间的连线都保持不变。此操作不能撤销。',
      confirmLabel: '确认删除分组',
      tone: 'danger',
    });
    if (!ok) return;
    deleteKnowledgeContainer(c.id);
    setRenamingContainer(null);
    toast('已删除分组，节点保留原位');
  };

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
              <button type="button" id="knowledge-add-container" className="btn btn-sm" onClick={() => addKnowledgeContainer(`分组 ${mapContainers.length + 1}`)}>新建分组</button>
              <button type="button" id="knowledge-add-image" className="btn btn-sm" onClick={() => { void handlePickImage(); }}>添加图片</button>
              <button type="button" className={`btn btn-sm${mode === 'prereq' ? ' btn-ok' : ''}`} onClick={() => { setViewMode('graph'); setMode(mode === 'prereq' ? 'select' : 'prereq'); setConnectFrom(null); }}><Icon icon={GitBranch} size={14} /> 前置连线</button>
              <button type="button" className={`btn btn-sm${mode === 'related' ? ' btn-ok' : ''}`} onClick={() => { setViewMode('graph'); setMode(mode === 'related' ? 'select' : 'related'); setConnectFrom(null); }}><Icon icon={Link2} size={14} /> 相关虚线</button>
              <button type="button" className="btn btn-sm" onClick={() => setRoadmapOpen(true)}><Icon icon={Map} size={14} /> 导入路线/目录</button>
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <button type="button" id="knowledge-view-graph" className={`btn btn-sm${viewMode === 'graph' ? ' btn-ok' : ''}`} aria-pressed={viewMode === 'graph'} onClick={() => { setViewMode('graph'); }}>知识图</button>
              <button type="button" id="knowledge-view-outline" className={`btn btn-sm${viewMode === 'outline' ? ' btn-ok' : ''}`} aria-pressed={viewMode === 'outline'} onClick={() => { setViewMode('outline'); setMode('select'); setConnectFrom(null); }}>大纲</button>
              <button type="button" id="knowledge-multi-select" className={`btn btn-sm${multiMode ? ' btn-ok' : ''}`} aria-pressed={multiMode} onClick={() => { const next = !multiMode; setViewMode('graph'); setMode('select'); setConnectFrom(null); setMultiMode(next); setBulkIds(next && selected ? [selected.id] : []); }}>多选</button>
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

          {viewMode === 'graph' && !nodes.length && (
            <div className="empty knowledge-map-empty" id="knowledge-map-empty">
              这片知识网还没有节点。点上面的「新建节点」添加；也可以在顶部切换或新建其它知识网。
            </div>
          )}

          {multiMode && viewMode === 'graph' && (
            <div className="between" id="multi-select-bar" style={{ padding: '7px 14px', background: 'var(--surface-2)', borderBottom: '1px solid var(--border-soft)', fontSize: 12.5, fontWeight: 700 }}>
              <span>多选模式：已选 {bulkIds.length} 个节点 · 点击节点加选/取消，拖动任意选中节点可一起移动</span>
              <button type="button" className="btn btn-sm" onClick={() => { setMultiMode(false); setBulkIds([]); setDragGroup({}); }}>退出多选</button>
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
            style={{ cursor: mode !== 'select' ? 'crosshair' : 'grab', touchAction: 'none', display: viewMode === 'outline' ? 'none' : undefined }}
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={onCanvasPointerUp}
          >
            <div className="graph-world" style={{ width: KNOWLEDGE_WORLD_W, height: KNOWLEDGE_WORLD_H, transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: '0 0' }}>
              {visibleContainerBoxes.map(({ c, x, y, w, h, total, mastered }) => (
                <div key={c.id} className={`graph-container${c.collapsed ? ' collapsed' : ''}`} data-container-id={c.id}
                  style={{ left: x, top: y, width: w, height: h }}>
                  {renamingContainer?.id === c.id ? (
                    <div className="graph-container-head graph-container-head-renaming">
                      <input id={`container-rename-${c.id}`} className="input graph-container-rename-input" autoFocus maxLength={60} value={renamingContainer.value}
                        aria-label={`重命名分组 ${c.title}`} onChange={e => setRenamingContainer({ id: c.id, value: e.target.value })}
                        onKeyDown={e => {
                          if (e.key === 'Enter') { const clean = renamingContainer.value.trim(); if (clean) renameKnowledgeContainer(c.id, clean); setRenamingContainer(null); }
                          if (e.key === 'Escape') setRenamingContainer(null);
                        }} />
                      <button type="button" className="graph-container-btn" title="保存名称" onClick={() => { const clean = renamingContainer.value.trim(); if (clean) renameKnowledgeContainer(c.id, clean); setRenamingContainer(null); }}>✓</button>
                      <button type="button" className="graph-container-btn" title="取消改名" onClick={() => setRenamingContainer(null)}>×</button>
                    </div>
                  ) : (
                    <div className="graph-container-head">
                      <button type="button" className="graph-container-drag" title="按住拖动分组（只有这个把手可拖）" aria-label={`拖动分组 ${c.title}`}
                        onPointerDown={e => { e.stopPropagation(); startContainerDrag(e, c); }}>⠿</button>
                      <button type="button" className="graph-container-title" onClick={() => { toggleKnowledgeContainerCollapsed(c.id); setHoverId(null); }} title={`${c.title} · ${total} 个节点 · ${mastered} 个已掌握；点击展开 / 折叠`}>
                        {c.collapsed ? '▸' : '▾'} {c.title}
                      </button>
                      <span className="t-cap graph-container-count">{total}</span>
                      <button type="button" className="graph-container-btn" title="重命名分组" aria-label={`重命名分组 ${c.title}`}
                        onClick={() => setRenamingContainer({ id: c.id, value: c.title })}>✎</button>
                      <button type="button" className="graph-container-btn danger" title="删除分组（只删框，节点保留）" aria-label={`删除分组 ${c.title}`}
                        onClick={() => { void handleDeleteContainer(c); }}>❌</button>
                    </div>
                  )}
                </div>
              ))}
              <svg className="graph-svg" viewBox={`0 0 ${KNOWLEDGE_WORLD_W} ${KNOWLEDGE_WORLD_H}`} aria-hidden="true">
                <defs>
                  <marker id="arrow-def" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9z" fill="var(--ink-2)" /></marker>
                  <marker id="arrow-ok" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9z" fill="var(--sem-ok)" /></marker>
                </defs>
                {edges}
              </svg>
              {activeMapImages.map(img => (
                <KnowledgeImageCard key={img.id} image={img} zoom={zoom} nodes={nodes.filter(n => n.mapId === activeMapId)}
                  onMove={moveKnowledgeImage} onResize={resizeKnowledgeImage} onDelete={deleteKnowledgeImage} onToggleLink={toggleImageNodeLink} />
              ))}
              {visibleNodes.map(n => {
                const ev = getEvidence(n, excerpts, extCounts[n.id] ?? 0);
                const status = NODE_STATUS_META[n.status] ?? NODE_STATUS_META.locked;
                const p = posOf(n);
                const dim = hoverId && mode === 'select' && !focusSet.has(n.id);
                const pathLit = hoverId && mode === 'select' && focusSet.has(n.id);
                const warn = (highlight === 'noSource' && n.status !== 'locked' && !ev.hasSource)
                  || (highlight === 'noSummary' && n.status !== 'locked' && !ev.hasSummary)
                  || (highlight === 'noQuiz' && n.status !== 'locked' && !ev.hasQuiz)
                  || (highlight === 'unverified' && !!n.manualUnverified);
                return (
                  <button
                    key={n.id} type="button" data-node-id={n.id} data-unlock-rule={n.unlockRule === 'any' ? 'any' : 'all'}
                    className={`graph-node ${n.status === 'locked' ? 'locked' : ''} ${n.status === 'mastered' ? 'mastered' : ''} ${selected?.id === n.id ? 'selected' : ''} ${dim ? 'dimmed' : ''} ${pathLit ? 'path-lit' : ''} ${multiMode && bulkIds.includes(n.id) ? 'multi-selected' : ''}`}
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
                        {n.unlockRule === 'any' && <span className="pill pill-warn" title="任一前置掌握即可解锁">任一</span>}
                      </span>
                    )}
                  </button>
                );
              })}
              {visibleNodes.map(n => {
                const memberOf = mapContainers.find(c => c.nodeIds.includes(n.id));
                if (!memberOf) return null;
                const p = posOf(n);
                return <button key={`unlink:${n.id}`} type="button" className="node-unlink-btn" data-node-unlink={n.id}
                  style={{ left: p.x + NODE_W - 14, top: p.y - 10 }} title={`移出分组「${memberOf.title}」`}
                  onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); assignNodeToContainer(n.id, null); toast(`已移出分组「${memberOf.title}」`); }}>×</button>;
              })}
              {edgeNoteEditor && (
                <div className="edge-note-popover" data-edge-note-editor style={{ left: edgeNoteEditor.x, top: edgeNoteEditor.y }}
                  onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
                  <div className="t-cap" style={{ marginBottom: 4 }}>前置边条件 / 公式（只显示，不改解锁）</div>
                  <div className="row" style={{ gap: 5 }}>
                    <input autoFocus className="input" maxLength={80} placeholder="例如：先完成 3 道练习 / x > 0"
                      value={edgeNoteEditor.value}
                      onChange={e => setEdgeNoteEditor(v => v ? { ...v, value: e.target.value } : v)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { setPrereqNote(edgeNoteEditor.targetId, edgeNoteEditor.prereqId, edgeNoteEditor.value); setEdgeNoteEditor(null); }
                        if (e.key === 'Escape') setEdgeNoteEditor(null);
                      }} />
                    <button type="button" className="btn btn-sm btn-brand" onClick={() => { setPrereqNote(edgeNoteEditor.targetId, edgeNoteEditor.prereqId, edgeNoteEditor.value); setEdgeNoteEditor(null); }}>保存</button>
                    {(edgeNoteEditor.value.trim().length > 0 || edgeNoteEditor.existing) && (
                      <button type="button" className="btn btn-sm edge-note-delete" onClick={() => { setPrereqNote(edgeNoteEditor.targetId, edgeNoteEditor.prereqId, ''); setEdgeNoteEditor(null); toast('已删除边标注'); }}>删除</button>
                    )}
                    <button type="button" className="btn btn-sm btn-quiet" aria-label="关闭边标注编辑" onClick={() => setEdgeNoteEditor(null)}>×</button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="graph-legend" style={{ display: viewMode === 'outline' ? 'none' : undefined }}>
            {Object.entries(NODE_STATUS_META).map(([k, m]) => (
              <span key={k}><span className="legend-dot" style={{ background: STATUS_DOT[k as NodeStatus] }} /> {m.label}</span>
            ))}
            <span><span className="junction-legend-diamond" aria-hidden="true" /> 前置汇合点（仅视觉，不改解锁）</span>
            <span className="t-cap">｜拖拽空白平移 · 悬停点亮关联节点，其余变暗 · 点前置线可编辑边条件</span>
          </div>

          {viewMode === 'outline' && (
            <div className="knowledge-outline" id="knowledge-outline">
              {!nodes.length ? (
                <div className="empty">这片知识网还没有节点。点上面的「新建节点」添加。</div>
              ) : (
                <>
                  <div className="between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                    <div><b>大纲视图</b><span className="t-cap"> · 同一份数据，按前置关系展开；点击标题选中节点</span></div>
                    <span className="pill pill-info">共 {nodes.length} 个节点</span>
                  </div>
                  <div className="outline-list">
                    {mapContainers.filter(root => !root.parentId).map(root => (
                      <div key={`outline-group:${root.id}`} className="outline-section">
                        <div className="outline-row outline-container-row" data-outline-container={root.id}>
                          <span className="outline-branch">▾</span><b>{root.title}</b><span className="t-cap">大标题</span>
                          <span className="pill pill-info">{root.nodeIds.length} 个直属节点</span>
                        </div>
                        {mapContainers.filter(child => child.parentId === root.id).map(child => (
                          <div key={`outline-child:${child.id}`}>
                            <div className="outline-row outline-container-row outline-sub" style={{ marginLeft: 26 }} data-outline-container={child.id}>
                              <span className="outline-branch">└</span><b>{child.title}</b><span className="t-cap">小标题</span>
                            </div>
                            {child.nodeIds.map(nid => { const n = nodes.find(x => x.id === nid); if (!n) return null; return (
                              <div key={`outline-child-node:${nid}`} className="outline-row outline-member" style={{ marginLeft: 52 }} data-outline-node={n.id}>
                                <button type="button" className="outline-title" onClick={() => selectNode(n.id)}>{n.title}</button>
                                <span className="t-cap">{NODE_STATUS_META[n.status]?.label ?? n.status}</span>
                              </div>
                            ); })}
                          </div>
                        ))}
                        {root.nodeIds.map(nid => { const n = nodes.find(x => x.id === nid); if (!n) return null; return (
                          <div key={`outline-root-node:${nid}`} className="outline-row outline-member" style={{ marginLeft: 26 }} data-outline-node={n.id}>
                            <button type="button" className="outline-title" onClick={() => selectNode(n.id)}>{n.title}</button>
                            <span className="t-cap">{NODE_STATUS_META[n.status]?.label ?? n.status}</span>
                          </div>
                        ); })}
                      </div>
                    ))}
                    {outlineRows.filter(r => !mapContainers.some(c => c.nodeIds.includes(r.node.id))).map(({ node: n, depth }) => {
                      const ev = getEvidence(n, excerpts, extCounts[n.id] ?? 0);
                      const statusLabel = NODE_STATUS_META[n.status]?.label ?? n.status;
                      const prereqTitles = n.prereqs.map(pid => nodes.find(x => x.id === pid)?.title).filter(Boolean);
                      return (
                        <div key={n.id} className={`outline-row${selected?.id === n.id ? ' selected' : ''}`} style={{ paddingLeft: 12 + depth * 28 }} data-outline-node={n.id} data-depth={depth}>
                          <span className="outline-branch" aria-hidden="true">{depth > 0 ? '↳' : '●'}</span>
                          <button type="button" className="outline-title" onClick={() => selectNode(n.id)}>{n.title}</button>
                          <span className="legend-dot" style={{ background: STATUS_DOT[n.status] }} />
                          <span className="t-cap">{statusLabel}</span>
                          <span className="outline-evidence"><span className={ev.hasSource ? 'ok' : ''}>出处{ev.hasSource ? '✓' : '·'}</span> <span className={ev.hasSummary ? 'ok' : ''}>总结{ev.hasSummary ? '✓' : '·'}</span> <span className={ev.hasQuiz ? 'ok' : ''}>自测{ev.hasQuiz ? '✓' : '·'}</span></span>
                          {n.unlockRule === 'any' && <span className="pill pill-warn">任一前置</span>}
                          {prereqTitles.length > 0 && <span className="t-cap outline-prereq">前置：{prereqTitles.join(' + ')}</span>}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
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
                  <div className="t-cap" style={{ fontWeight: 700, marginBottom: 5 }}>前置依赖（{selected.unlockRule === 'any' ? '任一掌握自动解锁' : '全部掌握自动解锁'}）</div>
                  <div className="row-wrap" style={{ gap: 5, marginBottom: 6 }}>
                    {selected.prereqs.map(pid => {
                      const p = nodes.find(x => x.id === pid);
                      return p ? <span key={pid} className="pill">{p.title} <button type="button" style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer' }} onClick={() => removePrereq(selected.id, pid)}>×</button></span> : null;
                    })}
                  </div>
                  {selected.prereqs.length > 0 && (
                    <div id="edge-notes-editor" style={{ marginBottom: 8 }}>
                      {selected.prereqs.map(pid => {
                        const p = nodes.find(x => x.id === pid);
                        if (!p) return null;
                        return (
                          <label key={pid} className="field-lbl" style={{ marginTop: 6 }}>边条件 / 公式 · {p.title}
                            <input id={`edge-note-${pid}`} className="input" style={{ minHeight: 30, fontSize: 12 }} maxLength={80}
                              placeholder="可选：如先完成 3 道练习 / x > 0" value={selected.edgeNotes?.[pid] ?? ''}
                              onChange={e => setPrereqNote(selected.id, pid, e.target.value)} />
                          </label>
                        );
                      })}
                      <div className="t-cap" style={{ marginTop: 4 }}>条件 / 公式作为前置边上的标注显示；目前不会自动参与解锁计算。</div>
                    </div>
                  )}
                  {selected.prereqs.length >= 2 && (
                    <label className="field-lbl" style={{ marginBottom: 8 }}>解锁条件
                      <select id="node-unlock-rule" className="select" style={{ minHeight: 30, fontSize: 12 }}
                        value={selected.unlockRule === 'any' ? 'any' : 'all'}
                        onChange={e => setNodeUnlockRule(selected.id, e.target.value as 'all' | 'any')}>
                        <option value="all">全部前置掌握才解锁（默认）</option>
                        <option value="any">任一前置掌握就解锁</option>
                      </select>
                    </label>
                  )}
                  <label className="field-lbl" style={{ marginBottom: 8 }}>所属分组（只做归组，不影响解锁）
                    <select id="node-container-select" className="select" style={{ minHeight: 30, fontSize: 12 }}
                      value={mapContainers.find(c => c.nodeIds.includes(selected.id))?.id ?? ''}
                      onChange={e => assignNodeToContainer(selected.id, e.target.value || null)}>
                      <option value="">不归组</option>
                      {mapContainers.map(c => <option key={c.id} value={c.id}>{c.parentId ? '└ ' : ''}{c.title}</option>)}
                    </select>
                  </label>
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
