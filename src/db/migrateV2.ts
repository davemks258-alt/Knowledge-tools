import type {
  AppData,
  Doubt,
  Excerpt,
  FocusLog,
  KnowledgeNode,
  NodeStatus,
  NodeType,
  Note,
  Prefs,
  Reflection,
  Task,
  ThemeId,
  TrashEntry,
} from '../types';
import { THEMES } from '../types';
import { makeDefaultKnowledgeMap } from '../lib/knowledgeMaps';
import { clockTime, dateStr } from '../lib/date';
import { uid } from '../lib/misc';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface V2Extras {
  raw: Record<string, any>;
  aiChats: any[];
  videos: any[];
  books: any[];
  events: any[];
  prompts: any[];
  aiConfig: any;
  pomoConfig: any;
}

export interface V2MigrationReport {
  notes: number;
  nodes: number;
  excerpts: number;
  tasks: number;
  reflections: number;
  doubts: number;
  focusLogs: number;
  trash: number;
  archiveOnlyTrash: number;
  aiChats: number;
  videos: number;
  videoStamps: number;
  books: number;
  bookChapters: number;
  annotations: number;
  events: number;
}

export interface V2MigrationResult {
  app: AppData;
  extras: V2Extras;
  report: V2MigrationReport;
}

const NODE_TYPES: NodeType[] = ['concept', 'skill', 'fact', 'doubt'];
const NODE_STATUSES: NodeStatus[] = ['locked', 'available', 'learning', 'mastered', 'review'];
const PRIORITIES: Task['priority'][] = ['high', 'med', 'low'];

function arr(value: any): any[] {
  return Array.isArray(value) ? value : [];
}

function str(value: any, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return fallback;
  return String(value);
}

function num(value: any, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clampNum(value: any, min: number, max: number, fallback: number): number {
  return Math.min(max, Math.max(min, num(value, fallback)));
}

function dayOf(value: any): string {
  const s = str(value);
  return s.length >= 10 ? s.slice(0, 10) : dateStr(0);
}

function strArray(value: any): string[] {
  return arr(value).map(v => str(v)).filter(Boolean);
}

function themeOf(value: any): ThemeId {
  return THEMES.some(t => t.id === value) ? value as ThemeId : 'constructivism';
}

/**
 * Pure V2 -> B mapping. The complete original JSON is also kept in `extras.raw` and written verbatim to
 * SQLite `archive_imports`, so fields not yet shown by the B UI (quizzes, prompt settings, etc.) are never lost.
 */
export function migrateV2Backup(rawText: string): V2MigrationResult {
  let raw: any;
  try {
    raw = JSON.parse(rawText);
  } catch {
    throw new Error('备份文件不是有效的 JSON');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('这不是可识别的 KNO-OS V2 备份');
  if (raw.version === 1 && typeof raw.lastSavedAt === 'string' && !Array.isArray(raw.todos) && Array.isArray(raw.tasks)) {
    throw new Error('这是 KNO-OS B 首版备份，请使用「导入首版备份」');
  }
  if (!Array.isArray(raw.nodes) && !Array.isArray(raw.notes) && !Array.isArray(raw.excerpts) && !Array.isArray(raw.todos)) {
    throw new Error('这不是可识别的 KNO-OS V2 备份');
  }

  const nodes: KnowledgeNode[] = arr(raw.nodes).map((n, i) => ({
    id: str(n.id) || uid('n_legacy'),
    title: str(n.title, '未命名节点'),
    type: NODE_TYPES.includes(n.type) ? n.type as NodeType : 'concept',
    status: NODE_STATUSES.includes(n.status) ? n.status as NodeStatus : 'locked',
    summary: str(n.summary),
    tags: strArray(n.tags),
    prereqs: strArray(n.prereqs),
    related: strArray(n.related),
    sources: arr(n.sources).map((s: any) => typeof s === 'string' ? { title: s } : { title: str(s?.title, '未命名出处'), ref: str(s?.ref) }),
    x: clampNum(n.x, 10, 680, 100 + (i % 4) * 150),
    y: clampNum(n.y, 10, 475, 70 + (i % 5) * 88),
    manualUnverified: Boolean(n.manualUnverified),
    quizzes: arr(n.quizzes).map((q: any, qi: number) => ({
      id: str(q?.id) || `qz_${n.id || i}_${qi}`,
      q: str(q?.q),
      a: str(q?.a),
      passed: Boolean(q?.passed),
      xpAwarded: typeof q?.xpAwarded === 'boolean' ? q.xpAwarded : Boolean(q?.passed),
      intervalDays: num(q?.intervalDays, 0),
      nextReviewAt: str(q?.nextReviewAt) || undefined,
    })).filter((q: { q: string }) => q.q.length > 0),
    focusMin: Math.max(0, Math.round(num(n.focusMin, 0))),
  }));

  const notes: Note[] = arr(raw.notes).map(nt => ({
    id: str(nt.id) || uid('nt_legacy'),
    text: str(nt.text),
    tag: str(nt.tag, '灵感'),
    pinned: Boolean(nt.pinned),
    date: dayOf(nt.date),
  })).filter(n => n.text.length > 0);

  const excerpts: Excerpt[] = arr(raw.excerpts).map(ex => ({
    id: str(ex.id) || uid('ex_legacy'),
    quote: str(ex.quote),
    paraphrase: str(ex.paraphrase),
    sourceTitle: str(ex.sourceTitle, '未标出处'),
    locator: str(ex.locator),
    nodeId: str(ex.nodeId),
    tags: strArray(ex.tags),
    date: dayOf(ex.date),
  })).filter(e => e.quote.length > 0);

  const tasks: Task[] = arr(raw.todos ?? raw.tasks).map((t, i) => ({
    id: str(t.id) || uid('t_legacy'),
    title: str(t.title, '未命名待办'),
    tag: str(t.tag, '学习'),
    est: Math.max(1, Math.round(num(t.est, 1))),
    donePomo: Math.max(0, Math.round(num(t.donePomo, 0))),
    duration: Math.max(1, Math.round(num(t.duration, 25))),
    done: Boolean(t.done),
    priority: PRIORITIES.includes(t.priority) ? t.priority as Task['priority'] : 'med',
    nodeId: str(t.nodeId),
    order: num(t.order, i),
  }));

  const reflections: Reflection[] = arr(raw.reflections).map(r => ({
    id: str(r.id) || uid('rf_legacy'),
    date: dayOf(r.date),
    period: str(r.period, '日复盘'),
    good: str(r.good),
    stuck: str(r.stuck),
    next: str(r.next),
  }));

  const doubts: Doubt[] = arr(raw.doubts).map(d => ({
    id: str(d.id) || uid('db_legacy'),
    question: str(d.question),
    status: (d.status === 'solved' ? 'solved' : 'open') as Doubt['status'],
    answer: str(d.answer),
    date: dayOf(d.date),
  })).filter(d => d.question.length > 0);

  const focusLogs: FocusLog[] = arr(raw.focusLogs).map(l => ({
    id: str(l.id) || uid('fl_legacy'),
    date: dayOf(l.date),
    time: str(l.time, '09:00'),
    minutes: Math.max(0, Math.round(num(l.min ?? l.minutes, 0))),
    task: str(l.task, '自由专注'),
    tag: str(l.tag),
    taskId: str(l.taskId) || undefined,
    note: str(l.note),
  }));

  let archiveOnlyTrash = 0;
  const trash: TrashEntry[] = [];
  for (const tr of arr(raw.trash)) {
    const kind = str(tr?.kind);
    const item = tr?.item ?? {};
    const deletedAt = str(tr?.deletedAt, dateStr(0));
    if (kind === 'note') {
      const note: Note = {
        id: str(item.id) || uid('nt_trash'),
        text: str(item.text),
        tag: str(item.tag, '灵感'),
        pinned: Boolean(item.pinned),
        date: dayOf(item.date),
      };
      trash.push({ id: str(tr.id) || uid('tr'), kind: 'note', item: note, deletedAt });
    } else if (kind === 'excerpt') {
      const excerpt: Excerpt = {
        id: str(item.id) || uid('ex_trash'),
        quote: str(item.quote),
        paraphrase: str(item.paraphrase),
        sourceTitle: str(item.sourceTitle, '未标出处'),
        locator: str(item.locator),
        nodeId: str(item.nodeId),
        tags: strArray(item.tags),
        date: dayOf(item.date),
      };
      trash.push({ id: str(tr.id) || uid('tr'), kind: 'excerpt', item: excerpt, deletedAt });
    } else if (kind === 'todo' || kind === 'task') {
      const task: Task = {
        id: str(item.id) || uid('t_trash'),
        title: str(item.title, '未命名待办'),
        tag: str(item.tag, '学习'),
        est: Math.max(1, Math.round(num(item.est, 1))),
        donePomo: Math.max(0, Math.round(num(item.donePomo, 0))),
        duration: Math.max(1, Math.round(num(item.duration, 25))),
        done: Boolean(item.done),
        priority: PRIORITIES.includes(item.priority) ? item.priority as Task['priority'] : 'med',
        nodeId: str(item.nodeId),
        order: num(item.order, 0),
      };
      trash.push({ id: str(tr.id) || uid('tr'), kind: 'task', item: task, deletedAt });
    } else {
      // Node trash entries are preserved verbatim in the raw archive. They are not active state.
      archiveOnlyTrash++;
    }
  }

  const aiChats = arr(raw.aiChats);
  const videos = arr(raw.videos);
  const books = arr(raw.books);
  const events = arr(raw.events);
  const videoStamps = videos.reduce((sum, v) => sum + arr(v?.stamps).length, 0);
  const bookChapters = books.reduce((sum, b) => sum + (Array.isArray(b?.chapters) ? b.chapters.length : (b?.content ? 1 : 0)), 0);
  const annotations = books.reduce((sum, b) => sum + arr(b?.strokes).length, 0);

  const oldPrefs = raw.prefs && typeof raw.prefs === 'object' ? raw.prefs : {};
  const prefs: Prefs = {
    mouseGlow: typeof oldPrefs.mouseGlow === 'boolean' ? oldPrefs.mouseGlow : true,
    animations: typeof oldPrefs.animations === 'boolean' ? oldPrefs.animations : true,
    showDashHeatmap: typeof oldPrefs.showDashHeatmap === 'boolean'
      ? oldPrefs.showDashHeatmap
      : Boolean(raw.showDashHeatmap),
  };

  const importedMap = makeDefaultKnowledgeMap('我的知识网');
  const app: AppData = {
    version: 1,
    theme: themeOf(raw.theme),
    view: 'dashboard',
    collectTab: 'notes',
    selectedNodeId: nodes[0]?.id ?? null,
    prefs,
    knowledgeMaps: [importedMap],
    activeMapId: importedMap.id,
    notes,
    nodes: nodes.map(n => ({ ...n, mapId: importedMap.id })),
    excerpts,
    tasks,
    reflections,
    doubts,
    focusLogs,
    trash,
    lastSavedAt: typeof raw.lastSavedAt === 'string' ? raw.lastSavedAt : clockTime(),
  };

  return {
    app,
    extras: {
      raw,
      aiChats,
      videos,
      books,
      events,
      prompts: arr(raw.prompts),
      aiConfig: raw.aiConfig ?? null,
      pomoConfig: raw.pomoConfig ?? null,
    },
    report: {
      notes: notes.length,
      nodes: nodes.length,
      excerpts: excerpts.length,
      tasks: tasks.length,
      reflections: reflections.length,
      doubts: doubts.length,
      focusLogs: focusLogs.length,
      trash: trash.length,
      archiveOnlyTrash,
      aiChats: aiChats.length,
      videos: videos.length,
      videoStamps,
      books: books.length,
      bookChapters,
      annotations,
      events: events.length,
    },
  };
}
