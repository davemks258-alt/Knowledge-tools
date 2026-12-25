import { create } from 'zustand';
import type {
  AppData,
  CollectTab,
  Doubt,
  Excerpt,
  FocusLog,
  KnowledgeMap,
  KnowledgeMapTheme,
  KnowledgeNode,
  NodeQuiz,
  NodeStatus,
  NodeType,
  Note,
  Prefs,
  Reflection,
  Task,
  ThemeId,
  TrashEntry,
  ViewId,
} from '../types';
import { THEMES } from '../types';
import { clockTime, dateStr, daysUntil, isValidDateStr } from '../lib/date';
import { clone, uid } from '../lib/misc';
import { extractWikiTitles } from '../lib/WikiText';
import { getEvidence } from '../lib/evidence';
import { createEmptyData, createSeedData } from '../lib/seed';
import {
  DEFAULT_KNOWLEDGE_MAP_ID,
  isHexColor,
  isKnowledgeMapTheme,
  KNOWLEDGE_MAP_COLORS,
  nextMapColor,
} from '../lib/knowledgeMaps';
import { toast } from './toastStore';
import {
  getMainDb,
  getStorageLayout,
  importV2BackupToSqlite,
  initializeFreshSqliteStorage,
  isHydratedSafe,
  isTauriRuntime,
  loadAppDataFromSqlite,
  recordIdempotentEvent,
  replaceAllStorageSafely,
  scheduleSqliteSave,
  waitForSqliteWrites,
} from '../db/sqlite';
import { moveNodeToMapOnDisk, trashMapFile } from '../db/mapFiles';
import type { V2MigrationReport } from '../db/migrateV2';
import { loadExternalInboxNotes } from '../db/m4';

const STORAGE_KEY = 'kno_os_b_preview_v1';
const VIEWS: ViewId[] = ['dashboard', 'focus', 'review', 'collect', 'knowledge', 'library', 'ai', 'reflect'];
const COLLECT_TABS: CollectTab[] = ['notes', 'excerpts', 'aichat', 'trash'];

function pickData(state: AppData): AppData {
  return {
    version: 1,
    theme: state.theme,
    view: state.view,
    collectTab: state.collectTab,
    selectedNodeId: state.selectedNodeId,
    prefs: { ...state.prefs },
    knowledgeMaps: state.knowledgeMaps,
    activeMapId: state.activeMapId,
    notes: state.notes,
    nodes: state.nodes,
    excerpts: state.excerpts,
    tasks: state.tasks,
    reflections: state.reflections,
    doubts: state.doubts,
    focusLogs: state.focusLogs,
    trash: state.trash,
    lastSavedAt: state.lastSavedAt,
  };
}

function normalizeLoaded(raw: Partial<AppData>): AppData {
  const seed = createSeedData();
  const rawMaps = Array.isArray(raw.knowledgeMaps) ? raw.knowledgeMaps : [];
  const knowledgeMaps: KnowledgeMap[] = rawMaps
    .filter(m => m && typeof m.id === 'string' && m.id.trim() && typeof m.name === 'string' && m.name.trim())
    .map(m => ({
      id: m.id.trim(),
      name: m.name.trim().slice(0, 40),
      color: isHexColor(m.color) ? m.color : KNOWLEDGE_MAP_COLORS[0],
      theme: isKnowledgeMapTheme(m.theme) ? m.theme : 'inherit',
      createdAt: typeof m.createdAt === 'string' ? m.createdAt : undefined,
    }));
  const maps = knowledgeMaps.length ? knowledgeMaps : [{ id: DEFAULT_KNOWLEDGE_MAP_ID, name: '我的知识网', color: KNOWLEDGE_MAP_COLORS[0], theme: 'inherit' as KnowledgeMapTheme }];
  const mapIds = new Set(maps.map(m => m.id));
  const firstMapId = maps[0].id;
  const data: AppData = {
    ...seed,
    ...raw,
    version: 1,
    theme: THEMES.some(t => t.id === raw.theme) ? raw.theme as ThemeId : seed.theme,
    view: VIEWS.includes(raw.view as ViewId) ? raw.view as ViewId : 'dashboard',
    collectTab: COLLECT_TABS.includes(raw.collectTab as CollectTab) ? raw.collectTab as CollectTab : 'notes',
    prefs: { ...seed.prefs, ...(raw.prefs ?? {}) },
    knowledgeMaps: maps,
    activeMapId: typeof raw.activeMapId === 'string' && mapIds.has(raw.activeMapId) ? raw.activeMapId : firstMapId,
    notes: Array.isArray(raw.notes) ? raw.notes : seed.notes,
    nodes: (Array.isArray(raw.nodes) ? raw.nodes : seed.nodes).map(n => ({
      ...n,
      mapId: typeof n.mapId === 'string' && mapIds.has(n.mapId) ? n.mapId : firstMapId,
    })),
    excerpts: Array.isArray(raw.excerpts) ? raw.excerpts : seed.excerpts,
    tasks: Array.isArray(raw.tasks) ? raw.tasks : seed.tasks,
    reflections: Array.isArray(raw.reflections) ? raw.reflections : seed.reflections,
    doubts: Array.isArray(raw.doubts) ? raw.doubts : seed.doubts,
    focusLogs: Array.isArray(raw.focusLogs) ? raw.focusLogs : seed.focusLogs,
    trash: Array.isArray(raw.trash) ? raw.trash : [],
    lastSavedAt: typeof raw.lastSavedAt === 'string' ? raw.lastSavedAt : seed.lastSavedAt,
  };
  if (data.selectedNodeId && !data.nodes.some(n => n.id === data.selectedNodeId && n.mapId === data.activeMapId)) {
    data.selectedNodeId = null;
  }
  if (!data.selectedNodeId) data.selectedNodeId = data.nodes.find(n => n.mapId === data.activeMapId)?.id ?? null;
  return data;
}

function readInitial(): AppData {
  // Desktop SQLite is the single source of truth; never let stale WebView localStorage resurrect old data.
  if (isTauriRuntime()) return createEmptyData();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return normalizeLoaded(JSON.parse(raw) as Partial<AppData>);
  } catch { /* ignore corrupt cache */ }
  return createEmptyData();
}

function writeData(data: AppData): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
  catch { toast('本地存储空间不足，请先导出 JSON 备份', { tone: 'danger' }); }
}

function makeNode(title: string, nodes: KnowledgeNode[], overrides: Partial<KnowledgeNode> = {}, mapId = DEFAULT_KNOWLEDGE_MAP_ID): KnowledgeNode {
  const index = nodes.length;
  return {
    id: uid('n'),
    mapId,
    title,
    type: 'concept',
    status: 'locked',
    summary: '',
    tags: ['待填充'],
    prereqs: [],
    related: [],
    sources: [],
    quizzes: [],
    focusMin: 0,
    x: 240 + (index % 3) * 185,
    y: 70 + (index % 4) * 105,
    ...overrides,
  };
}

function hasPath(nodes: KnowledgeNode[], fromId: string, toId: string, visited = new Set<string>()): boolean {
  if (fromId === toId) return true;
  if (visited.has(fromId)) return false;
  visited.add(fromId);
  return nodes
    .filter(n => n.prereqs.includes(fromId))
    .some(child => hasPath(nodes, child.id, toId, visited));
}

function recomputeUnlocks(nodes: KnowledgeNode[]): { nodes: KnowledgeNode[]; unlocked: string[]; changedMapIds: string[] } {
  const map = new Map(nodes.map(n => [n.id, n]));
  const unlocked: string[] = [];
  const changed = new Set<string>();
  const next = nodes.map(n => {
    if (n.status !== 'locked') return n;
    if (!n.prereqs.length) {
      if (n.mapId) changed.add(n.mapId);
      return { ...n, status: 'available' as NodeStatus };
    }
    if (n.prereqs.every(pid => map.get(pid)?.mapId === n.mapId && map.get(pid)?.status === 'mastered')) {
      unlocked.push(n.title);
      if (n.mapId) changed.add(n.mapId);
      return { ...n, status: 'available' as NodeStatus };
    }
    return n;
  });
  return { nodes: next, unlocked, changedMapIds: Array.from(changed) };
}

function ensureWikiNodes(nodes: KnowledgeNode[], text: string, mapId = DEFAULT_KNOWLEDGE_MAP_ID): { nodes: KnowledgeNode[]; created: string[] } {
  const next = [...nodes];
  const created: string[] = [];
  for (const title of extractWikiTitles(text)) {
    if (next.some(n => n.mapId === mapId && n.title.toLowerCase() === title.toLowerCase())) continue;
    next.push(makeNode(title, next, {}, mapId));
    created.push(title);
  }
  return { nodes: next, created };
}

export interface RoadmapImportItem {
  title: string;
  depth: number;
  parent: string | null;
}

interface AppActions {
  setTheme: (theme: ThemeId) => void;
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  setView: (view: ViewId) => void;
  setCollectTab: (tab: CollectTab) => void;
  selectNode: (id: string | null) => void;
  // Knowledge maps (each map owns maps/<id>.db)
  setActiveKnowledgeMap: (id: string) => boolean;
  addKnowledgeMap: (name: string, color?: string, theme?: KnowledgeMapTheme) => string | null;
  updateKnowledgeMap: (id: string, patch: { name?: string; color?: string; theme?: KnowledgeMapTheme }) => { ok: boolean; error?: string };
  deleteKnowledgeMap: (id: string) => Promise<{ ok: boolean; error?: string }>;
  moveNodeToMap: (nodeId: string, targetMapId: string) => Promise<{ ok: boolean; removedEdges: number; error?: string }>;
  // Notes
  addNote: (text: string, tag: string) => string | null;
  togglePinNote: (id: string) => void;
  deleteNote: (id: string) => string | null;
  noteToTask: (id: string) => string | null;
  noteToNode: (id: string) => string | null;
  // Excerpts
  addExcerpt: (input: Pick<Excerpt, 'quote' | 'paraphrase' | 'sourceTitle' | 'locator' | 'nodeId' | 'sourceId'>) => string;
  updateExcerpt: (id: string, patch: Partial<Pick<Excerpt, 'quote' | 'paraphrase' | 'sourceTitle' | 'locator' | 'nodeId' | 'sourceId'>>) => void;
  deleteExcerpt: (id: string) => string | null;
  // Trash
  restoreTrash: (trashId: string) => void;
  purgeTrash: (trashId: string) => void;
  emptyTrash: () => void;
  // Tasks & Focus
  addTask: (input: { title: string; tag?: string; est?: number; duration?: number; priority?: Task['priority']; nodeId?: string }) => string | null;
  updateTask: (id: string, patch: Partial<Pick<Task, 'title' | 'tag' | 'est' | 'duration' | 'priority' | 'nodeId' | 'done' | 'donePomo' | 'order'>>) => void;
  deleteTask: (id: string) => string | null;
  moveTask: (id: string, direction: -1 | 1) => void;
  toggleTask: (id: string) => void;
  logFocus: (taskId: string | null, minutes: number, note?: string) => void;
  // Knowledge DAG editing
  addNode: (input: { title: string; type: NodeType; status: NodeStatus; tags?: string[] }) => string | null;
  updateNode: (id: string, patch: Partial<Pick<KnowledgeNode, 'title' | 'type' | 'summary' | 'tags' | 'sources'>>) => void;
  moveNode: (id: string, x: number, y: number) => void;
  deleteNode: (id: string) => void;
  setNodeStatus: (id: string, status: NodeStatus, extSourceCount?: number) => { unverified: boolean };
  addPrereq: (targetId: string, prereqId: string) => boolean;
  removePrereq: (targetId: string, prereqId: string) => void;
  toggleRelated: (idA: string, idB: string) => void;
  addNodeSource: (nodeId: string, title: string, ref?: string) => void;
  removeNodeSource: (nodeId: string, index: number) => void;
  addNodeQuiz: (nodeId: string, q: string, a: string, nextReviewAt?: string) => boolean;
  updateNodeQuiz: (nodeId: string, quizId: string, input: { q: string; a: string; nextReviewAt: string }) => boolean;
  scheduleNodeQuiz: (nodeId: string, quizId: string, nextReviewAt: string) => boolean;
  deleteNodeQuiz: (nodeId: string, quizId: string) => void;
  markQuizResult: (nodeId: string, quizId: string, passed: boolean, extSourceCount?: number) => void;
  importRoadmap: (items: RoadmapImportItem[]) => number;
  // Reflections & Doubts
  addReflection: (input: Omit<Reflection, 'id' | 'date'>) => void;
  updateReflection: (id: string, input: Omit<Reflection, 'id' | 'date'>) => void;
  deleteReflection: (id: string) => void;
  addDoubt: (question: string) => string | null;
  solveDoubt: (id: string, answer: string) => void;
  deleteDoubt: (id: string) => void;
  doubtToNode: (id: string) => string | null;
  // Misc
  openWiki: (title: string) => void;
  resetDemo: () => Promise<boolean>;
  exportData: () => string;
  importNativeBackup: (rawText: string) => Promise<{ notes: number; nodes: number; excerpts: number }>;
  hydrateFromSqlite: () => Promise<void>;
  syncExternalInbox: () => Promise<number>;
  importV2Backup: (rawText: string) => Promise<V2MigrationReport>;
}

export type AppStore = AppData & AppActions;

export const useAppStore = create<AppStore>((set, get) => {
  const applyData = (next: AppData, dirtyMapIds: string[] = []) => {
    set(next);
    if (isTauriRuntime()) scheduleSqliteSave(next, { dirtyMapIds });
    else writeData(next);
  };

  const commit = (partial: Partial<AppData>, dirtyMapIds: string[] = []): AppData => {
    const next: AppData = { ...pickData(get()), ...partial, version: 1, lastSavedAt: clockTime() };
    applyData(next, dirtyMapIds);
    return next;
  };

  const fireEvent = (type: string, refId: string, xp: number, detail: string) => {
    void recordIdempotentEvent(type, refId, xp, detail).catch(() => { /* ignore */ });
  };

  const mapIdOfNode = (id: string): string[] => {
    const m = get().nodes.find(n => n.id === id)?.mapId;
    return m ? [m] : [];
  };

  return {
    ...readInitial(),

    setTheme: (theme) => { commit({ theme }); },
    setPref: (key, value) => { commit({ prefs: { ...get().prefs, [key]: value } }); },
    setView: (view) => { commit({ view }); },
    setCollectTab: (collectTab) => { commit({ collectTab }); },
    selectNode: (selectedNodeId) => { commit({ selectedNodeId }); },

    setActiveKnowledgeMap: (id) => {
      const state = get();
      if (!state.knowledgeMaps.some(m => m.id === id)) return false;
      const currentSelected = state.selectedNodeId;
      const selectedNodeId = currentSelected && state.nodes.some(n => n.id === currentSelected && n.mapId === id)
        ? currentSelected
        : (state.nodes.find(n => n.mapId === id)?.id ?? null);
      commit({ activeMapId: id, selectedNodeId });
      return true;
    },

    addKnowledgeMap: (name, color, theme) => {
      const clean = name.trim().slice(0, 40);
      const maps = get().knowledgeMaps;
      if (!clean) return null;
      if (maps.some(m => m.name.toLowerCase() === clean.toLowerCase())) return null;
      const map: KnowledgeMap = {
        id: uid('map'),
        name: clean,
        color: isHexColor(color) ? color : nextMapColor(maps),
        theme: isKnowledgeMapTheme(theme) ? theme : 'inherit',
        createdAt: new Date().toISOString(),
      };
      commit({ knowledgeMaps: [...maps, map] }, [map.id]);
      return map.id;
    },

    updateKnowledgeMap: (id, patch) => {
      const maps = get().knowledgeMaps;
      const map = maps.find(m => m.id === id);
      if (!map) return { ok: false, error: '知识网不存在' };
      let name = map.name;
      if (patch.name !== undefined) {
        name = patch.name.trim().slice(0, 40);
        if (!name) return { ok: false, error: '知识网名称不能为空' };
        if (maps.some(m => m.id !== id && m.name.toLowerCase() === name.toLowerCase())) {
          return { ok: false, error: '已经有一张同名的知识网了，请换个名称' };
        }
      }
      let color = map.color;
      if (patch.color !== undefined) {
        if (!isHexColor(patch.color)) return { ok: false, error: '颜色格式不正确' };
        color = patch.color;
      }
      let theme = map.theme;
      if (patch.theme !== undefined) {
        if (!isKnowledgeMapTheme(patch.theme)) return { ok: false, error: '主题无效' };
        theme = patch.theme;
      }
      commit({ knowledgeMaps: maps.map(m => m.id === id ? { ...m, name, color, theme } : m) }, [id]);
      return { ok: true };
    },

    deleteKnowledgeMap: async (id) => {
      const state = get();
      const maps = state.knowledgeMaps;
      if (!maps.some(m => m.id === id)) return { ok: false, error: '知识网不存在' };
      if (maps.length <= 1) return { ok: false, error: '至少要保留一张知识网' };
      const count = state.nodes.filter(n => n.mapId === id).length;
      if (count > 0) return { ok: false, error: `这张知识网里还有 ${count} 个节点，请先把节点移走或删除再删知识网` };

      if (isTauriRuntime() && getStorageLayout() === 'multi-map-v1') {
        try {
          await waitForSqliteWrites();
          await trashMapFile(id);
        } catch (e) {
          return { ok: false, error: `移走知识网文件失败（可能被其他程序占用）：${e instanceof Error ? e.message : String(e)}` };
        }
      }

      const fresh = get();
      const remaining = fresh.knowledgeMaps.filter(m => m.id !== id);
      let activeMapId = fresh.activeMapId;
      let selectedNodeId = fresh.selectedNodeId;
      if (activeMapId === id) {
        activeMapId = remaining[0].id;
        selectedNodeId = fresh.nodes.find(n => n.mapId === activeMapId)?.id ?? null;
      }
      commit({ knowledgeMaps: remaining, activeMapId, selectedNodeId });
      return { ok: true };
    },

    moveNodeToMap: async (nodeId, targetMapId) => {
      const state = get();
      const node = state.nodes.find(n => n.id === nodeId);
      const fromMap = state.knowledgeMaps.find(m => m.id === node?.mapId);
      const toMap = state.knowledgeMaps.find(m => m.id === targetMapId);
      if (!node || !fromMap || !toMap) return { ok: false, removedEdges: 0, error: '节点或目标知识网不存在' };
      if (fromMap.id === targetMapId) return { ok: false, removedEdges: 0, error: '节点已经在这张知识网里' };

      let removedEdges = node.prereqs.length + node.related.length;
      for (const n of state.nodes) {
        if (n.id === nodeId) continue;
        if (n.prereqs.includes(nodeId)) removedEdges++;
      }

      if (isTauriRuntime() && getStorageLayout() === 'multi-map-v1') {
        try {
          await waitForSqliteWrites();
          const mainDb = await getMainDb();
          await moveNodeToMapOnDisk({ mainDb, node, fromMap, toMap });
        } catch (e) {
          return { ok: false, removedEdges: 0, error: e instanceof Error ? e.message : String(e) };
        }
      }

      const latest = get();
      const movedNodes = latest.nodes.map(n => {
        if (n.id === nodeId) return { ...n, mapId: targetMapId, prereqs: [], related: [] };
        if (n.prereqs.includes(nodeId) || n.related.includes(nodeId)) {
          return { ...n, prereqs: n.prereqs.filter(p => p !== nodeId), related: n.related.filter(r => r !== nodeId) };
        }
        return n;
      });
      const { nodes } = recomputeUnlocks(movedNodes);
      // In multi-map-v1, moveNodeToMapOnDisk already persisted both map files safely.
      commit({ nodes, selectedNodeId: nodeId }, getStorageLayout() === 'multi-map-v1' ? [] : [fromMap.id, toMap.id]);
      return { ok: true, removedEdges };
    },

    addNote: (text, tag) => {
      const trimmed = text.trim();
      if (!trimmed) return null;
      const note: Note = { id: uid('nt'), text: trimmed, tag: tag.trim() || '灵感', pinned: false, date: dateStr(0) };
      const activeMapId = get().activeMapId;
      const { nodes, created } = ensureWikiNodes(get().nodes, trimmed, activeMapId);
      commit({ notes: [note, ...get().notes], nodes }, created.length ? [activeMapId] : []);
      fireEvent('note_created', note.id, 5, '记录便签');
      return note.id;
    },

    togglePinNote: (id) => { commit({ notes: get().notes.map(n => n.id === id ? { ...n, pinned: !n.pinned } : n) }); },

    deleteNote: (id) => {
      const note = get().notes.find(n => n.id === id);
      if (!note) return null;
      const trash: TrashEntry = { id: uid('tr'), kind: 'note', item: clone(note), deletedAt: new Date().toISOString() };
      commit({ notes: get().notes.filter(n => n.id !== id), trash: [trash, ...get().trash] });
      return trash.id;
    },

    noteToTask: (id) => {
      const note = get().notes.find(n => n.id === id);
      if (!note) return null;
      const task: Task = {
        id: uid('t'), title: note.text.replace(/\[\[|\]\]/g, '').slice(0, 44), tag: note.tag,
        est: 1, donePomo: 0, duration: 25, done: false, priority: 'med', nodeId: '', order: get().tasks.length,
      };
      commit({ tasks: [...get().tasks, task] });
      return task.id;
    },

    noteToNode: (id) => {
      const note = get().notes.find(n => n.id === id);
      if (!note) return null;
      const title = note.text.replace(/\[\[|\]\]/g, '').slice(0, 22).trim() || '未命名节点';
      const activeMapId = get().activeMapId;
      const existing = get().nodes.find(n => n.mapId === activeMapId && n.title.toLowerCase() === title.toLowerCase())
        ?? get().nodes.find(n => n.title.toLowerCase() === title.toLowerCase());
      const node: KnowledgeNode = existing ?? makeNode(title, get().nodes, {
        status: 'learning', tags: [note.tag], sources: [{ title: '来自便利签', ref: note.date }], summary: note.text,
      }, activeMapId);
      commit(
        { nodes: existing ? get().nodes : [...get().nodes, node], view: 'knowledge', activeMapId: node.mapId ?? activeMapId, selectedNodeId: node.id },
        existing ? [] : [activeMapId],
      );
      return node.id;
    },

    addExcerpt: (input) => {
      const excerpt: Excerpt = { ...input, id: uid('ex'), tags: ['摘录'], date: dateStr(0) };
      const activeMapId = get().activeMapId;
      const { nodes, created } = ensureWikiNodes(get().nodes, input.paraphrase, activeMapId);
      commit({ excerpts: [excerpt, ...get().excerpts], nodes }, created.length ? [activeMapId] : []);
      fireEvent('excerpt_created', excerpt.id, 15, '创建摘录卡');
      return excerpt.id;
    },

    updateExcerpt: (id, patch) => {
      const excerpts = get().excerpts.map(e => e.id === id ? { ...e, ...patch } : e);
      const target = excerpts.find(e => e.id === id);
      const activeMapId = get().activeMapId;
      const { nodes, created } = ensureWikiNodes(get().nodes, target?.paraphrase ?? '', activeMapId);
      commit({ excerpts, nodes }, created.length ? [activeMapId] : []);
    },

    deleteExcerpt: (id) => {
      const excerpt = get().excerpts.find(e => e.id === id);
      if (!excerpt) return null;
      const trash: TrashEntry = { id: uid('tr'), kind: 'excerpt', item: clone(excerpt), deletedAt: new Date().toISOString() };
      commit({ excerpts: get().excerpts.filter(e => e.id !== id), trash: [trash, ...get().trash] });
      return trash.id;
    },

    restoreTrash: (trashId) => {
      const entry = get().trash.find(t => t.id === trashId);
      if (!entry) return;
      const rest = get().trash.filter(t => t.id !== trashId);
      if (entry.kind === 'note') {
        const item = entry.item as Note;
        commit({ notes: get().notes.some(n => n.id === item.id) ? get().notes : [item, ...get().notes], trash: rest });
      } else if (entry.kind === 'excerpt') {
        const item = entry.item as Excerpt;
        commit({ excerpts: get().excerpts.some(e => e.id === item.id) ? get().excerpts : [item, ...get().excerpts], trash: rest });
      } else {
        const item = entry.item as Task;
        commit({ tasks: get().tasks.some(t => t.id === item.id) ? get().tasks : [...get().tasks, item], trash: rest });
      }
    },

    purgeTrash: (trashId) => { commit({ trash: get().trash.filter(t => t.id !== trashId) }); },
    emptyTrash: () => { commit({ trash: [] }); },

    addTask: (input) => {
      const title = input.title.trim();
      if (!title) return null;
      const tasks = get().tasks;
      const nextOrder = tasks.reduce((max, t) => Math.max(max, t.order), -1) + 1;
      const task: Task = {
        id: uid('t'), title, tag: input.tag?.trim() || '学习',
        est: Math.min(50, Math.max(1, Math.round(Number(input.est) || 1))),
        donePomo: 0,
        duration: Math.min(240, Math.max(1, Math.round(Number(input.duration) || 25))),
        done: false, priority: input.priority ?? 'med', nodeId: input.nodeId ?? '', order: nextOrder,
      };
      commit({ tasks: [...tasks, task] });
      return task.id;
    },

    updateTask: (id, patch) => {
      const clean: Partial<Task> = { ...patch };
      if (typeof clean.title === 'string') clean.title = clean.title.trim();
      if (typeof clean.tag === 'string') clean.tag = clean.tag.trim() || '学习';
      if (typeof clean.est === 'number') clean.est = Math.min(50, Math.max(1, Math.round(clean.est)));
      if (typeof clean.duration === 'number') clean.duration = Math.min(240, Math.max(1, Math.round(clean.duration)));
      if (typeof clean.donePomo === 'number') clean.donePomo = Math.max(0, Math.round(clean.donePomo));
      if (typeof clean.order === 'number') clean.order = Math.round(clean.order);
      commit({ tasks: get().tasks.map(t => t.id === id ? { ...t, ...clean } : t) });
    },

    deleteTask: (id) => {
      const task = get().tasks.find(t => t.id === id);
      if (!task) return null;
      const trash: TrashEntry = { id: uid('tr'), kind: 'task', item: clone(task), deletedAt: new Date().toISOString() };
      const rest = get().tasks.filter(t => t.id !== id).sort((a, b) => a.order - b.order).map((t, i) => ({ ...t, order: i }));
      commit({ tasks: rest, trash: [trash, ...get().trash] });
      return trash.id;
    },

    moveTask: (id, direction) => {
      const sorted = [...get().tasks].sort((a, b) => a.order - b.order);
      const index = sorted.findIndex(t => t.id === id);
      const swap = index + direction;
      if (index < 0 || swap < 0 || swap >= sorted.length) return;
      [sorted[index], sorted[swap]] = [sorted[swap], sorted[index]];
      commit({ tasks: sorted.map((t, i) => ({ ...t, order: i })) });
    },

    toggleTask: (id) => { commit({ tasks: get().tasks.map(t => t.id === id ? { ...t, done: !t.done } : t) }); },

    logFocus: (taskId, minutes, note) => {
      const task = taskId ? get().tasks.find(t => t.id === taskId) : undefined;
      const safeMinutes = Math.max(1, Math.round(minutes));
      const log: FocusLog = {
        id: uid('fl'), date: dateStr(0), time: clockTime(), minutes: safeMinutes,
        task: task?.title ?? '自由专注', tag: task?.tag ?? '学习', taskId: task?.id, note,
      };
      const tasks = task ? get().tasks.map(t => t.id === task.id ? { ...t, donePomo: t.donePomo + 1 } : t) : get().tasks;
      const nodes = task?.nodeId
        ? get().nodes.map(n => n.id === task.nodeId ? { ...n, focusMin: (n.focusMin ?? 0) + safeMinutes } : n)
        : get().nodes;
      commit({ focusLogs: [log, ...get().focusLogs], tasks, nodes }, task?.nodeId ? mapIdOfNode(task.nodeId) : []);
    },

    /* ================= KNOWLEDGE DAG EDITING ================= */
    addNode: (input) => {
      const title = input.title.trim();
      if (!title) return null;
      const activeMapId = get().activeMapId;
      const node = makeNode(title, get().nodes, { type: input.type, status: input.status, tags: input.tags ?? [] }, activeMapId);
      commit({ nodes: [...get().nodes, node], selectedNodeId: node.id }, [activeMapId]);
      return node.id;
    },

    updateNode: (id, patch) => {
      const nodes = get().nodes.map(n => n.id === id ? { ...n, ...patch } : n);
      const target = nodes.find(n => n.id === id);
      if (target && typeof patch.summary === 'string' && patch.summary.trim().length >= 20) {
        fireEvent('node_summary', id, 20, `写下「${target.title}」费曼总结`);
      }
      commit({ nodes }, target?.mapId ? [target.mapId] : []);
    },

    moveNode: (id, x, y) => {
      const safeX = Math.max(10, Math.round(x));
      const safeY = Math.max(10, Math.round(y));
      commit({ nodes: get().nodes.map(n => n.id === id ? { ...n, x: safeX, y: safeY } : n) }, mapIdOfNode(id));
    },

    deleteNode: (id) => {
      const removedMap = mapIdOfNode(id);
      const nodes = get().nodes
        .filter(n => n.id !== id)
        .map(n => ({
          ...n,
          prereqs: n.prereqs.filter(p => p !== id),
          related: n.related.filter(r => r !== id),
        }));
      const selectedNodeId = get().selectedNodeId === id
        ? (nodes.find(n => n.mapId === get().activeMapId)?.id ?? null)
        : get().selectedNodeId;
      commit({ nodes, selectedNodeId }, removedMap);
    },

    setNodeStatus: (id, status, extSourceCount = 0) => {
      const target = get().nodes.find(n => n.id === id);
      if (!target) return { unverified: false };
      const ev = getEvidence(target, get().excerpts, extSourceCount);
      const unverified = status === 'mastered' && !ev.allPassed;
      if (unverified) {
        fireEvent('manual_override', `${id}:${Date.now()}`, 0, `手动覆盖「${target.title}」为已掌握（未验证）`);
      } else if (status === 'mastered' && ev.allPassed) {
        fireEvent('master_node', id, 40, `三重验证掌握「${target.title}」`);
      }
      const updated = get().nodes.map(n => n.id === id ? { ...n, status, manualUnverified: unverified } : n);
      const { nodes, unlocked, changedMapIds } = recomputeUnlocks(updated);
      const dirty = Array.from(new Set([...(target.mapId ? [target.mapId] : []), ...changedMapIds]));
      commit({ nodes }, dirty);
      if (unlocked.length) toast(`已自动解锁：${unlocked.join('、')}`);
      return { unverified };
    },

    addPrereq: (targetId, prereqId) => {
      if (targetId === prereqId) return false;
      const curNodes = get().nodes;
      const target = curNodes.find(n => n.id === targetId);
      if (!target) return false;
      const prereqNode = curNodes.find(n => n.id === prereqId);
      if (!prereqNode || prereqNode.mapId !== target.mapId) return false;
      if (target.prereqs.includes(prereqId)) return false;
      if (hasPath(curNodes, targetId, prereqId)) {
        toast('检测到循环依赖，已阻止连线', { tone: 'danger' });
        return false;
      }
      const updated = curNodes.map(n => {
        if (n.id !== targetId || n.prereqs.includes(prereqId)) return n;
        return { ...n, prereqs: [...n.prereqs, prereqId] };
      });
      const { nodes, unlocked, changedMapIds } = recomputeUnlocks(updated);
      const dirty = Array.from(new Set([...(target.mapId ? [target.mapId] : []), ...changedMapIds]));
      commit({ nodes }, dirty);
      if (unlocked.length) toast(`已自动解锁：${unlocked.join('、')}`);
      return true;
    },

    removePrereq: (targetId, prereqId) => {
      commit(
        { nodes: get().nodes.map(n => n.id === targetId ? { ...n, prereqs: n.prereqs.filter(p => p !== prereqId) } : n) },
        mapIdOfNode(targetId),
      );
    },

    toggleRelated: (idA, idB) => {
      if (idA === idB) return;
      const a = get().nodes.find(n => n.id === idA);
      if (!a) return;
      const b = get().nodes.find(n => n.id === idB);
      if (!b || b.mapId !== a.mapId) return;
      const has = a.related.includes(idB);
      commit(
        {
          nodes: get().nodes.map(n => {
            if (n.id === idA) return { ...n, related: has ? n.related.filter(r => r !== idB) : [...n.related, idB] };
            if (n.id === idB) return { ...n, related: has ? n.related.filter(r => r !== idA) : [...n.related, idA] };
            return n;
          }),
        },
        a.mapId ? [a.mapId] : [],
      );
    },

    addNodeSource: (nodeId, title, ref = '手动') => {
      const clean = title.trim();
      if (!clean) return;
      commit(
        { nodes: get().nodes.map(n => n.id === nodeId ? { ...n, sources: [...n.sources, { title: clean, ref }] } : n) },
        mapIdOfNode(nodeId),
      );
      fireEvent('node_source', nodeId, 10, '为节点挂载出处');
    },

    removeNodeSource: (nodeId, index) => {
      commit(
        { nodes: get().nodes.map(n => n.id === nodeId ? { ...n, sources: n.sources.filter((_, i) => i !== index) } : n) },
        mapIdOfNode(nodeId),
      );
    },

    addNodeQuiz: (nodeId, q, a, nextReviewAt) => {
      const cq = q.trim();
      const ca = (a ?? '').trim();
      if (!cq) return false;
      const reviewDate = (nextReviewAt ?? '').trim() || dateStr(0);
      if (!isValidDateStr(reviewDate)) return false;
      const target = get().nodes.find(n => n.id === nodeId);
      if (!target) return false;
      if ((target.quizzes ?? []).some(x => x.q.trim() === cq && (x.a ?? '').trim() === ca)) return false;
      const quiz: NodeQuiz = {
        id: uid('qz'), q: cq, a: ca, passed: false, xpAwarded: false,
        intervalDays: Math.max(0, daysUntil(reviewDate) || 0), nextReviewAt: reviewDate,
      };
      commit(
        { nodes: get().nodes.map(n => n.id === nodeId ? { ...n, quizzes: [...(n.quizzes ?? []), quiz] } : n) },
        target.mapId ? [target.mapId] : [],
      );
      return true;
    },

    updateNodeQuiz: (nodeId, quizId, input) => {
      const cq = input.q.trim();
      const ca = (input.a ?? '').trim();
      const reviewDate = (input.nextReviewAt ?? '').trim();
      if (!cq || !isValidDateStr(reviewDate)) return false;
      const target = get().nodes.find(n => n.id === nodeId);
      if (!target || !(target.quizzes ?? []).some(x => x.id === quizId)) return false;
      if ((target.quizzes ?? []).some(x => x.id !== quizId && x.q.trim() === cq && (x.a ?? '').trim() === ca)) return false;
      commit(
        {
          nodes: get().nodes.map(n => n.id === nodeId
            ? {
              ...n,
              quizzes: (n.quizzes ?? []).map(q => q.id === quizId
                ? { ...q, q: cq, a: ca, nextReviewAt: reviewDate, intervalDays: Math.max(0, daysUntil(reviewDate) || 0) }
                : q),
            }
            : n),
        },
        target.mapId ? [target.mapId] : [],
      );
      return true;
    },

    scheduleNodeQuiz: (nodeId, quizId, nextReviewAt) => {
      const reviewDate = (nextReviewAt ?? '').trim();
      if (!isValidDateStr(reviewDate)) return false;
      const target = get().nodes.find(n => n.id === nodeId);
      if (!target || !(target.quizzes ?? []).some(x => x.id === quizId)) return false;
      commit(
        {
          nodes: get().nodes.map(n => n.id === nodeId
            ? {
              ...n,
              quizzes: (n.quizzes ?? []).map(q => q.id === quizId
                ? { ...q, nextReviewAt: reviewDate, intervalDays: Math.max(0, daysUntil(reviewDate) || 0) }
                : q),
            }
            : n),
        },
        target.mapId ? [target.mapId] : [],
      );
      return true;
    },

    deleteNodeQuiz: (nodeId, quizId) => {
      commit(
        { nodes: get().nodes.map(n => n.id === nodeId ? { ...n, quizzes: (n.quizzes ?? []).filter(q => q.id !== quizId) } : n) },
        mapIdOfNode(nodeId),
      );
    },

    markQuizResult: (nodeId, quizId, passed, extSourceCount = 0) => {
      let earnedXP = false;
      const targetMapId = get().nodes.find(n => n.id === nodeId)?.mapId;
      const updated = get().nodes.map(n => {
        if (n.id !== nodeId) return n;
        const quizzes = (n.quizzes ?? []).map(q => {
          if (q.id !== quizId) return q;
          if (passed) {
            const prev = q.intervalDays ?? 0;
            const nextInterval = prev === 0 ? 1 : prev === 1 ? 3 : prev === 3 ? 7 : Math.min(60, Math.round(prev * 2));
            if (!q.xpAwarded) earnedXP = true;
            return { ...q, passed: true, xpAwarded: true, intervalDays: nextInterval, nextReviewAt: dateStr(nextInterval) };
          }
          return { ...q, passed: false, intervalDays: 0, nextReviewAt: dateStr(0) };
        });
        const nextNode: KnowledgeNode = { ...n, quizzes };
        if (!passed) {
          nextNode.status = 'review';
          nextNode.manualUnverified = false;
        } else if (getEvidence(nextNode, get().excerpts, extSourceCount).allPassed && nextNode.status !== 'mastered') {
          nextNode.status = 'mastered';
          nextNode.manualUnverified = false;
          fireEvent('master_node', nodeId, 40, `三重验证掌握「${n.title}」`);
        }
        return nextNode;
      });
      const { nodes, unlocked, changedMapIds } = recomputeUnlocks(updated);
      const dirty = Array.from(new Set([...(targetMapId ? [targetMapId] : []), ...changedMapIds]));
      commit({ nodes }, dirty);
      if (earnedXP) {
        fireEvent('quiz_pass', quizId, 15, '首次通过自测题');
        toast('+15 XP · 首次通过自测题');
      } else if (passed) {
        toast('已答对（本题已计过分，不重复发 XP）');
      } else {
        toast('已标记答错，退回「待复习」并排入今日复习');
      }
      if (unlocked.length) toast(`已自动解锁：${unlocked.join('、')}`);
    },

    importRoadmap: (items) => {
      let nodes = [...get().nodes];
      let created = 0;
      const activeMapId = get().activeMapId;
      const findByTitle = (t: string) => nodes.find(n => n.mapId === activeMapId && n.title.toLowerCase() === t.toLowerCase());
      items.forEach((it, idx) => {
        let node = findByTitle(it.title);
        if (!node) {
          node = makeNode(it.title, nodes, {
            status: it.depth === 0 ? 'available' : 'locked',
            tags: ['路线导入'],
            x: 80 + it.depth * 225,
            y: 64 + (idx % 6) * 98,
          }, activeMapId);
          nodes.push(node);
          created++;
        }
        if (it.parent) {
          const parent = findByTitle(it.parent);
          if (parent && parent.id !== node.id && !node.prereqs.includes(parent.id) && !hasPath(nodes, node.id, parent.id)) {
            nodes = nodes.map(n => n.id === node!.id ? { ...n, prereqs: [...n.prereqs, parent.id] } : n);
          }
        }
      });
      const unlockedRes = recomputeUnlocks(nodes);
      commit({ nodes: unlockedRes.nodes }, [activeMapId]);
      return created;
    },

    /* ================= REFLECTIONS & DOUBTS ================= */
    addReflection: (input) => {
      const ref: Reflection = { ...input, id: uid('rf'), date: dateStr(0) };
      const activeMapId = get().activeMapId;
      const { nodes, created } = ensureWikiNodes(get().nodes, `${input.good} ${input.stuck} ${input.next}`, activeMapId);
      commit({ reflections: [ref, ...get().reflections], nodes }, created.length ? [activeMapId] : []);
      fireEvent('reflection', ref.id, 20, '完成复盘');
    },

    updateReflection: (id, input) => {
      commit({
        reflections: get().reflections.map(r => r.id === id
          ? { ...r, period: input.period, good: input.good, stuck: input.stuck, next: input.next }
          : r),
      });
    },

    deleteReflection: (id) => {
      commit({ reflections: get().reflections.filter(r => r.id !== id) });
    },

    addDoubt: (question) => {
      const q = question.trim();
      if (!q) return null;
      const d: Doubt = { id: uid('db'), question: q, status: 'open', answer: '', date: dateStr(0) };
      commit({ doubts: [d, ...get().doubts] });
      return d.id;
    },

    solveDoubt: (id, answer) => {
      const a = answer.trim();
      if (!a) return;
      commit({ doubts: get().doubts.map(d => d.id === id ? { ...d, status: 'solved', answer: a } : d) });
      fireEvent('solve_doubt', id, 25, '解开疑惑');
    },

    deleteDoubt: (id) => { commit({ doubts: get().doubts.filter(d => d.id !== id) }); },

    doubtToNode: (id) => {
      const d = get().doubts.find(x => x.id === id);
      if (!d) return null;
      const title = d.question.slice(0, 22);
      const activeMapId = get().activeMapId;
      const existing = get().nodes.find(n => n.mapId === activeMapId && n.title.toLowerCase() === title.toLowerCase())
        ?? get().nodes.find(n => n.title.toLowerCase() === title.toLowerCase());
      const node = existing ?? makeNode(title, get().nodes, {
        type: 'doubt',
        status: d.status === 'solved' ? 'mastered' : 'review',
        manualUnverified: d.status === 'solved',
        tags: ['疑问'],
        sources: [{ title: '疑惑清单', ref: d.date }],
        summary: d.answer,
      }, activeMapId);
      commit(
        { nodes: existing ? get().nodes : [...get().nodes, node], activeMapId: node.mapId ?? activeMapId, selectedNodeId: node.id },
        existing ? [] : [activeMapId],
      );
      return node.id;
    },

    openWiki: (title) => {
      const clean = title.trim();
      if (!clean) return;
      let nodes = get().nodes;
      const activeMapId = get().activeMapId;
      let node = nodes.find(n => n.mapId === activeMapId && n.title.toLowerCase() === clean.toLowerCase())
        ?? nodes.find(n => n.title.toLowerCase() === clean.toLowerCase());
      let created = false;
      if (!node) {
        node = makeNode(clean, nodes, { status: 'locked' }, activeMapId);
        nodes = [...nodes, node];
        created = true;
      }
      commit({ nodes, view: 'knowledge', activeMapId: node.mapId ?? activeMapId, selectedNodeId: node.id }, created ? [activeMapId] : []);
    },

    resetDemo: async () => {
      const seed = createSeedData();
      if (isTauriRuntime()) {
        try {
          await replaceAllStorageSafely(seed, 'pre-reset-demo');
          set(seed);
          toast('已恢复示例数据（旧数据已自动备份到 backups/）');
          return true;
        } catch (e) {
          toast(`恢复示例失败，原数据未动：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
          return false;
        }
      }
      set(seed);
      writeData(seed);
      toast('已恢复示例数据');
      return true;
    },

    exportData: () => JSON.stringify(pickData(get()), null, 2),

    importNativeBackup: async (rawText) => {
      let parsed: unknown;
      try { parsed = JSON.parse(rawText); } catch { throw new Error('文件不是有效的 JSON'); }
      const obj = parsed as Partial<AppData> | null;
      if (!obj || typeof obj !== 'object' || obj.version !== 1 || !Array.isArray(obj.notes) || !Array.isArray(obj.nodes)) {
        throw new Error('这不是 kno-os B 导出的备份文件');
      }
      const next = normalizeLoaded(obj);
      next.lastSavedAt = clockTime();
      if (isTauriRuntime()) {
        await replaceAllStorageSafely(next, 'pre-import-json');
      } else {
        writeData(next);
      }
      set(next);
      return { notes: next.notes.length, nodes: next.nodes.length, excerpts: next.excerpts.length };
    },

    hydrateFromSqlite: async () => {
      if (!isTauriRuntime()) return;
      const loaded = await loadAppDataFromSqlite();
      if (loaded) set(normalizeLoaded(loaded));
      else await initializeFreshSqliteStorage(pickData(get()));
    },

    syncExternalInbox: async () => {
      if (!isTauriRuntime() || !isHydratedSafe()) return 0;
      const external = await loadExternalInboxNotes();
      const existing = new Set(get().notes.map(n => n.id));
      const fresh = external.filter(n => !existing.has(n.id) && n.text.trim());
      if (!fresh.length) return 0;
      const activeMapId = get().activeMapId;
      const { nodes, created } = ensureWikiNodes(get().nodes, fresh.map(n => n.text).join('\n'), activeMapId);
      commit({ notes: [...fresh, ...get().notes], nodes }, created.length ? [activeMapId] : []);
      return fresh.length;
    },

    importV2Backup: async (rawText) => {
      if (!isTauriRuntime()) throw new Error('V2 无损迁移需要在桌面版中执行');
      const { app, report } = await importV2BackupToSqlite(rawText);
      set(normalizeLoaded(app));
      return report;
    },
  };
});
