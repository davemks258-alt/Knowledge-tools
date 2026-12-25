export type ThemeId = 'constructivism' | 'pixel' | 'starmap' | 'paper';
export type ViewId = 'dashboard' | 'focus' | 'review' | 'collect' | 'knowledge' | 'library' | 'ai' | 'reflect';
export type CollectTab = 'notes' | 'excerpts' | 'aichat' | 'trash';
export type NodeStatus = 'locked' | 'available' | 'learning' | 'mastered' | 'review';
export type NodeType = 'concept' | 'skill' | 'fact' | 'doubt';
export type KnowledgeMapTheme = 'inherit' | ThemeId;

/** A named, colored field / "backpack" that owns a slice of the knowledge graph. */
export interface KnowledgeMap {
  id: string;
  name: string;
  color: string;
  /** 'inherit' = use the app-wide theme; otherwise the whole window uses this map's theme on the Knowledge page. */
  theme: KnowledgeMapTheme;
  createdAt?: string;
}

export interface PomoConfig {
  focusMin: number;
  shortMin: number;
  longMin: number;
  sound: boolean;
  switchAlert: boolean;
  reminderTime: string;
}

export interface Prefs {
  mouseGlow: boolean;
  animations: boolean;
  showDashHeatmap: boolean;
  pomo?: PomoConfig;
  /** User-defined priority order of the top navigation sections. Missing = default order. */
  navOrder?: ViewId[];
  /** Public GitHub repository (owner/repo) used by the manual update checker. Missing/empty = not configured. */
  updateRepo?: string;
  /** Dashboard knowledge-mastery card scope. Missing = current knowledge map. */
  knowledgeScope?: 'current' | 'all';
}

export interface Note {
  id: string;
  text: string;
  tag: string;
  pinned: boolean;
  date: string;
}

export interface NodeSource {
  title: string;
  ref?: string;
}

export interface NodeQuiz {
  id: string;
  q: string;
  a: string;
  passed: boolean;
  xpAwarded?: boolean;
  intervalDays?: number;
  nextReviewAt?: string;
}

export interface KnowledgeNode {
  id: string;
  /** Which knowledge map owns this node. Missing only in legacy data, normalized on load. */
  mapId?: string;
  title: string;
  type: NodeType;
  status: NodeStatus;
  summary: string;
  tags: string[];
  prereqs: string[];
  related: string[];
  /** How all prereqs unlock this node: all mastered (default) or any one mastered. */
  unlockRule?: 'all' | 'any';
  /** Optional short condition/formula annotation for each incoming prerequisite edge, keyed by prereq node id. Display only. */
  edgeNotes?: Record<string, string>;
  sources: NodeSource[];
  x: number;
  y: number;
  manualUnverified?: boolean;
  quizzes?: NodeQuiz[];
  focusMin?: number;
}

/** Visual grouping container stored separately from learning nodes (never counted in mastery/reviews/MCP). */
export interface KnowledgeContainer {
  id: string;
  mapId: string;
  title: string;
  parentId?: string | null;
  collapsed?: boolean;
  nodeIds: string[];
  /** Position used only while this container is empty (non-empty boxes auto-fit their nodes). */
  x?: number;
  y?: number;
  /** Editable directory-card note (group-level text area). */
  body?: string;
  width?: number;
  height?: number;
}

/** Draggable image card on the knowledge graph. Visual object only; binary lives in app-data/files/<hash>. */
export interface KnowledgeImage {
  id: string;
  mapId: string;
  title: string;
  fileName: string;
  mime: string;
  hash: string;
  x: number;
  y: number;
  width: number;
  height: number;
  linkedNodeIds: string[];
}

export interface Excerpt {
  id: string;
  quote: string;
  paraphrase: string;
  /** Show the "我的转述" section on the excerpt card. Old excerpts default to true. */
  showParaphrase?: boolean;
  sourceTitle: string;
  locator: string;
  nodeId: string;
  /** Which books/videos source this excerpt came from (M2). */
  sourceId?: string;
  tags: string[];
  date: string;
}

export interface Task {
  id: string;
  title: string;
  tag: string;
  est: number;
  donePomo: number;
  duration: number;
  done: boolean;
  priority: 'high' | 'med' | 'low' | '';
  nodeId: string;
  order: number;
}

export interface Reflection {
  id: string;
  date: string;
  period: string;
  good: string;
  stuck: string;
  next: string;
}

export interface Doubt {
  id: string;
  question: string;
  status: 'open' | 'solved';
  answer: string;
  date: string;
}

export interface FocusLog {
  id: string;
  date: string;
  time: string;
  minutes: number;
  task: string;
  tag?: string;
  taskId?: string;
  note?: string;
}

export interface TrashEntry {
  id: string;
  kind: 'note' | 'excerpt' | 'task';
  item: Note | Excerpt | Task;
  deletedAt: string;
}

export interface AppData {
  version: 1;
  theme: ThemeId;
  view: ViewId;
  collectTab: CollectTab;
  selectedNodeId: string | null;
  prefs: Prefs;
  knowledgeMaps: KnowledgeMap[];
  activeMapId: string;
  notes: Note[];
  nodes: KnowledgeNode[];
  containers?: KnowledgeContainer[];
  knowledgeImages?: KnowledgeImage[];
  /** Per-node visual-only drag offsets for the prerequisite junction diamond. Keys are node ids. */
  junctionOffsets?: Record<string, { x: number; y: number }>;
  excerpts: Excerpt[];
  tasks: Task[];
  reflections: Reflection[];
  doubts: Doubt[];
  focusLogs: FocusLog[];
  trash: TrashEntry[];
  lastSavedAt: string;
}

export interface ThemeDef {
  id: ThemeId;
  name: string;
  short: string;
  emblem: string;
  desc: string;
  swatches: string[];
}

export const THEMES: ThemeDef[] = [
  {
    id: 'constructivism',
    name: '构成主义 · 报刊编辑',
    short: '构成',
    emblem: '工',
    desc: '暖米纸、品牌红、锐利直角与克制的编辑感',
    swatches: ['#C83226', '#1C1A18', '#EFE9DC', '#216E4E'],
  },
  {
    id: 'pixel',
    name: '像素物语 · 暖屋手账',
    short: '像素',
    emblem: '田',
    desc: '森林绿品牌主色、奶油羊皮纸与温润硬边',
    swatches: ['#3D7A47', '#4A3222', '#FFFBF0', '#D99B26'],
  },
  {
    id: 'starmap',
    name: '深空星图 · 观测站',
    short: '星图',
    emblem: '✦',
    desc: '深岩蓝底、青蓝聚焦微光与低噪点星图',
    swatches: ['#0C121D', '#38BDF8', '#131C2B', '#34D399'],
  },
  {
    id: 'paper',
    name: '极简书房 · 静阅宣纸',
    short: '书房',
    emblem: '书',
    desc: '松烟青绿、宣纸柔光与宽留白',
    swatches: ['#2F5D50', '#F5F2EB', '#FFFDF9', '#D4CCC0'],
  },
];

export const NODE_STATUS_META: Record<NodeStatus, { label: string; pill: string }> = {
  locked: { label: '未解锁', pill: '' },
  available: { label: '可探索', pill: 'pill-warn' },
  learning: { label: '学习中', pill: 'pill-info' },
  mastered: { label: '已掌握', pill: 'pill-ok' },
  review: { label: '待复习', pill: 'pill-danger' },
};

export const NODE_TYPE_META: Record<NodeType, { label: string }> = {
  concept: { label: '概念' },
  skill: { label: '技能' },
  fact: { label: '事实' },
  doubt: { label: '疑问' },
};
