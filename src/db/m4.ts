import Database from '@tauri-apps/plugin-sql';
import { isTauriRuntime } from './sqlite';
import { uid } from '../lib/misc';
import { dateStr } from '../lib/date';
import type { AppData, KnowledgeNode, Note, NodeStatus, NodeType } from '../types';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type PatchNodeType = Extract<NodeType, 'concept' | 'skill' | 'fact' | 'doubt'>;
export type PatchNodeStatus = Extract<NodeStatus, 'locked' | 'available' | 'learning'>;

export interface GraphPatchProposal {
  id: string;
  reason: string;
  source: string;
  createdAt: string;
  status: 'pending' | 'approved' | 'rejected';
  addNodes?: Array<{ title: string; type?: PatchNodeType; status?: PatchNodeStatus; prereqs?: string[]; tags?: string[] }>;
  addNotes?: Array<{ text: string; tag?: string }>;
  addQuizzes?: Array<{ nodeTitle: string; q: string; a: string }>;
}

export interface EventSummary {
  totalXp: number;
  weekXp: number;
  aiCalls: number;
  weekAiCalls: number;
  totalEvents: number;
  rows: Array<{ id: string; eventType: string; xpDelta: number; detail: string; createdAt: string }>;
}

export type DiffTone = 'add' | 'modify' | 'warn' | 'skip';

export interface DiffLine {
  tone: DiffTone;
  text: string;
}

export interface PatchDiff {
  lines: DiffLine[];
  counts: { nodes: number; edges: number; notes: number; quizzes: number; skipped: number };
}

const PATCH_KEY = 'pending_graph_patches';
const PATCH_LIMITS = { nodes: 50, notes: 100, quizzes: 100, text: 200_000 };
const ALLOWED_NODE_TYPES: PatchNodeType[] = ['concept', 'skill', 'fact', 'doubt'];
const ALLOWED_NODE_STATUSES: PatchNodeStatus[] = ['locked', 'available', 'learning'];

let dbPromise: Promise<Database> | null = null;
async function getDb(): Promise<Database> {
  if (!dbPromise) dbPromise = Database.load('sqlite:kno_os.db');
  return dbPromise;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
}

function trimmed(value: unknown): string {
  return asString(value).trim();
}

function stringList(value: unknown, label: string, maxItems: number, maxLen: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${label} 必须是字符串数组`);
  if (value.length > maxItems) throw new Error(`${label} 最多 ${maxItems} 项`);
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const s = trimmed(value[i]);
    if (!s) throw new Error(`${label}[${i}] 不能为空`);
    if (s.length > maxLen) throw new Error(`${label}[${i}] 太长（最多 ${maxLen} 字）`);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

/** Strict validation for new proposals (manual paste, local API or MCP). */
export function normalizePatchProposal(raw: unknown, source = '手动粘贴'): GraphPatchProposal {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('补丁必须是 JSON 对象');
  const obj = raw as Record<string, any>;

  const rawNodes = obj.addNodes;
  if (rawNodes !== undefined && rawNodes !== null && !Array.isArray(rawNodes)) throw new Error('addNodes 必须是数组');
  const nodeList = (rawNodes ?? []) as any[];
  if (nodeList.length > PATCH_LIMITS.nodes) throw new Error(`addNodes 最多 ${PATCH_LIMITS.nodes} 项`);
  const addNodes = nodeList.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`addNodes[${i}] 必须是对象`);
    const title = trimmed(item.title);
    if (!title) throw new Error(`addNodes[${i}].title 不能为空`);
    if (title.length > 80) throw new Error(`addNodes[${i}].title 太长（最多 80 字）`);
    const type = item.type === undefined || item.type === null ? 'concept' : item.type;
    if (!ALLOWED_NODE_TYPES.includes(type)) throw new Error(`addNodes[${i}].type 只能是 concept / skill / fact / doubt`);
    const status = item.status === undefined || item.status === null ? 'locked' : item.status;
    if (!ALLOWED_NODE_STATUSES.includes(status)) throw new Error(`addNodes[${i}].status 只能是 locked / available / learning`);
    return {
      title,
      type: type as PatchNodeType,
      status: status as PatchNodeStatus,
      prereqs: stringList(item.prereqs, `addNodes[${i}].prereqs`, 20, 80),
      tags: stringList(item.tags, `addNodes[${i}].tags`, 20, 30),
    };
  });

  const rawNotes = obj.addNotes;
  if (rawNotes !== undefined && rawNotes !== null && !Array.isArray(rawNotes)) throw new Error('addNotes 必须是数组');
  const noteList = (rawNotes ?? []) as any[];
  if (noteList.length > PATCH_LIMITS.notes) throw new Error(`addNotes 最多 ${PATCH_LIMITS.notes} 项`);
  const addNotes = noteList.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`addNotes[${i}] 必须是对象`);
    const text = trimmed(item.text);
    if (!text) throw new Error(`addNotes[${i}].text 不能为空`);
    if (text.length > 4000) throw new Error(`addNotes[${i}].text 太长（最多 4000 字）`);
    const tag = trimmed(item.tag) || 'AI建议';
    if (tag.length > 30) throw new Error(`addNotes[${i}].tag 太长（最多 30 字）`);
    return { text, tag };
  });

  const rawQuizzes = obj.addQuizzes;
  if (rawQuizzes !== undefined && rawQuizzes !== null && !Array.isArray(rawQuizzes)) throw new Error('addQuizzes 必须是数组');
  const quizList = (rawQuizzes ?? []) as any[];
  if (quizList.length > PATCH_LIMITS.quizzes) throw new Error(`addQuizzes 最多 ${PATCH_LIMITS.quizzes} 项`);
  const addQuizzes = quizList.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`addQuizzes[${i}] 必须是对象`);
    const nodeTitle = trimmed(item.nodeTitle);
    const q = trimmed(item.q);
    const a = trimmed(item.a);
    if (!nodeTitle) throw new Error(`addQuizzes[${i}].nodeTitle 不能为空`);
    if (nodeTitle.length > 80) throw new Error(`addQuizzes[${i}].nodeTitle 太长（最多 80 字）`);
    if (!q) throw new Error(`addQuizzes[${i}].q 不能为空`);
    if (q.length > 500) throw new Error(`addQuizzes[${i}].q 太长（最多 500 字）`);
    if (a.length > 2000) throw new Error(`addQuizzes[${i}].a 太长（最多 2000 字）`);
    return { nodeTitle, q, a };
  });

  if (!addNodes.length && !addNotes.length && !addQuizzes.length) {
    throw new Error('补丁为空：至少包含 addNodes / addNotes / addQuizzes 中的一项有效修改');
  }

  return {
    id: uid('patch'),
    reason: trimmed(obj.reason).slice(0, 200) || '外部智能体建议',
    source: trimmed(source).slice(0, 40) || '手动粘贴',
    createdAt: dateStr(0),
    status: 'pending',
    addNodes,
    addNotes,
    addQuizzes,
  };
}

function normalizeStoredPatch(raw: unknown): GraphPatchProposal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, any>;
  const id = trimmed(obj.id);
  if (!id) return null;
  const status = obj.status === 'approved' || obj.status === 'rejected' ? obj.status : 'pending';
  try {
    const normalized = normalizePatchProposal({ ...obj, reason: obj.reason ?? '外部智能体建议' }, trimmed(obj.source) || '手动粘贴');
    return {
      ...normalized,
      id,
      createdAt: trimmed(obj.createdAt) || dateStr(0),
      status,
    };
  } catch {
    return null;
  }
}

export async function loadPatchQueue(): Promise<GraphPatchProposal[]> {
  if (!isTauriRuntime()) {
    try {
      const parsed = JSON.parse(localStorage.getItem(PATCH_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.map(normalizeStoredPatch).filter((p): p is GraphPatchProposal => Boolean(p)) : [];
    } catch { return []; }
  }
  const db = await getDb();
  const rows = await db.select<Array<{ value: string }>>('SELECT value FROM settings WHERE key = $1 LIMIT 1', [PATCH_KEY]);
  if (!rows[0]) return [];
  try {
    const parsed = JSON.parse(rows[0].value);
    return Array.isArray(parsed) ? parsed.map(normalizeStoredPatch).filter((p): p is GraphPatchProposal => Boolean(p)) : [];
  } catch { return []; }
}

export async function savePatchQueue(list: GraphPatchProposal[]): Promise<void> {
  const clean = (Array.isArray(list) ? list : []).map(normalizeStoredPatch).filter((p): p is GraphPatchProposal => Boolean(p));
  const raw = JSON.stringify(clean);
  if (!isTauriRuntime()) {
    try { localStorage.setItem(PATCH_KEY, raw); } catch { /* ignore */ }
    return;
  }
  const db = await getDb();
  await db.execute(
    'INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [PATCH_KEY, raw],
  );
}

export async function enqueuePatch(rawJson: string, source = '手动粘贴'): Promise<GraphPatchProposal> {
  const text = String(rawJson ?? '');
  if (text.length > PATCH_LIMITS.text) throw new Error('补丁 JSON 太大（最多 20 万字符）');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch (e) { throw new Error(`JSON 解析失败：${e instanceof Error ? e.message : String(e)}`); }
  const patch = normalizePatchProposal(parsed, source);
  const next = [patch, ...(await loadPatchQueue())].slice(0, 100);
  await savePatchQueue(next);
  return patch;
}

/** Read the latest queue right before a status change so an MCP proposal arriving in between is not lost. */
export async function setPatchStatus(id: string, status: GraphPatchProposal['status']): Promise<GraphPatchProposal[]> {
  const queue = await loadPatchQueue();
  const next = queue.map(p => (p.id === id ? { ...p, status } : p));
  await savePatchQueue(next);
  return next;
}

function localStamp(raw: unknown): string {
  const s = asString(raw);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 16).replace('T', ' ');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Aggregate over ALL events (not just the 120 rows shown in the UI). Week = local last 7 days. */
export async function loadEventSummary(): Promise<EventSummary> {
  if (!isTauriRuntime()) {
    return { totalXp: 0, weekXp: 0, aiCalls: 0, weekAiCalls: 0, totalEvents: 0, rows: [] };
  }
  const db = await getDb();
  const cutoff = dateStr(-6);
  const agg = await db.select<Array<{ totalXp: number | null; weekXp: number | null; aiCalls: number | null; weekAiCalls: number | null; totalEvents: number | null }>>(
    `SELECT COALESCE(SUM(xp_delta), 0) AS totalXp,
            COALESCE(SUM(CASE WHEN date(created_at, 'localtime') >= $1 THEN xp_delta ELSE 0 END), 0) AS weekXp,
            COALESCE(SUM(CASE WHEN event_type = 'ai_call' THEN 1 ELSE 0 END), 0) AS aiCalls,
            COALESCE(SUM(CASE WHEN event_type = 'ai_call' AND date(created_at, 'localtime') >= $1 THEN 1 ELSE 0 END), 0) AS weekAiCalls,
            COUNT(*) AS totalEvents
     FROM events`,
    [cutoff],
  );
  const rows = await db.select<Array<{ id: string; event_type: string; xp_delta: number; detail: string; created_at: string }>>(
    'SELECT id, event_type, xp_delta, detail, created_at FROM events ORDER BY created_at DESC, rowid DESC LIMIT 120',
  );
  const a = agg[0] ?? { totalXp: 0, weekXp: 0, aiCalls: 0, weekAiCalls: 0, totalEvents: 0 };
  return {
    totalXp: Number(a.totalXp) || 0,
    weekXp: Number(a.weekXp) || 0,
    aiCalls: Number(a.aiCalls) || 0,
    weekAiCalls: Number(a.weekAiCalls) || 0,
    totalEvents: Number(a.totalEvents) || 0,
    rows: rows.map(r => ({
      id: String(r.id),
      eventType: String(r.event_type),
      xpDelta: Number(r.xp_delta) || 0,
      detail: String(r.detail || ''),
      createdAt: localStamp(r.created_at),
    })),
  };
}

function normTitle(value: string): string {
  return value.trim().toLowerCase();
}

/** Compute a safe, human-readable green/yellow Diff preview for a proposal against current state. */
export function buildPatchDiff(
  patch: GraphPatchProposal,
  nodes: Pick<KnowledgeNode, 'id' | 'title' | 'prereqs' | 'quizzes'>[],
  notes: Pick<Note, 'text' | 'tag'>[],
): PatchDiff {
  const lines: DiffLine[] = [];
  const existingTitles = new Set(nodes.map(n => normTitle(n.title)));
  const plannedTitles = new Set<string>();
  for (const item of patch.addNodes ?? []) plannedTitles.add(normTitle(item.title));
  const allPossibleTitles = new Set([...existingTitles, ...plannedTitles]);
  const existingByTitle = new Map(nodes.map(n => [normTitle(n.title), n]));
  const nodeById = new Map(nodes.map(n => [n.id, n]));
  const seenNewTitles = new Set<string>();
  let newNodeCount = 0;
  let edgeCount = 0;
  let noteCount = 0;
  let quizCount = 0;
  let skipped = 0;

  const push = (tone: DiffTone, text: string) => lines.push({ tone, text });

  for (const item of patch.addNodes ?? []) {
    const key = normTitle(item.title);
    const existing = existingByTitle.get(key);
    const prereqs = item.prereqs ?? [];
    const typeLabel = item.type ?? 'concept';
    const statusLabel = item.status ?? 'locked';
    const tagLabel = item.tags?.length ? ` · 标签：${item.tags.map(t => `#${t}`).join(' ')}` : '';
    if (existing) {
      const addable = prereqs.filter(p => {
        const pre = existingByTitle.get(normTitle(p));
        return pre && pre.id !== existing.id && !existing.prereqs.includes(pre.id);
      });
      if (addable.length) {
        push('modify', `~ 已存在节点：${item.title}（将尝试补充前置：${addable.join('、')}）`);
      } else {
        push('skip', `= 节点已存在，无需改动：${item.title}`);
        skipped++;
      }
    } else if (seenNewTitles.has(key)) {
      push('skip', `= 同一补丁里重复新增节点，将合并为一次：${item.title}`);
      skipped++;
    } else {
      newNodeCount++;
      seenNewTitles.add(key);
      push('add', `+ 新增节点：${item.title}（${typeLabel} · ${statusLabel}${tagLabel}）`);
    }
    for (const preTitle of prereqs) {
      const preKey = normTitle(preTitle);
      if (preKey === key) {
        push('warn', `! 自依赖「${item.title}」→「${preTitle}」将被跳过`);
        skipped++;
      } else if (!allPossibleTitles.has(preKey)) {
        push('warn', `! 前置「${preTitle}」不存在，指向「${item.title}」的连线将跳过`);
        skipped++;
      } else if (existing?.prereqs.some(pid => normTitle(nodeById.get(pid)?.title ?? pid) === preKey)) {
        push('skip', `= 已有前置：${preTitle} → ${item.title}`);
        skipped++;
      } else {
        edgeCount++;
        push('add', `+ 前置连线：${preTitle} → ${item.title}`);
      }
    }
  }

  const existingNoteTexts = new Set(notes.map(n => n.text.trim()));
  for (const nt of patch.addNotes ?? []) {
    const text = nt.text.trim();
    if (existingNoteTexts.has(text)) {
      push('skip', `= 相同便签已存在，将跳过：[${nt.tag || 'AI建议'}] ${text.slice(0, 80)}`);
      skipped++;
    } else {
      noteCount++;
      existingNoteTexts.add(text);
      push('add', `+ 新增便签 [${nt.tag || 'AI建议'}]：${text}`);
    }
  }

  for (const qz of patch.addQuizzes ?? []) {
    const target = existingByTitle.get(normTitle(qz.nodeTitle));
    const planned = !target && plannedTitles.has(normTitle(qz.nodeTitle));
    if (!target && !planned) {
      push('warn', `! 目标节点「${qz.nodeTitle}」不存在，题目将跳过：${qz.q}`);
      skipped++;
      continue;
    }
    if (target && (target.quizzes ?? []).some(q => q.q.trim() === qz.q.trim() && (q.a ?? '').trim() === qz.a.trim())) {
      push('skip', `= 题目已存在，将跳过：[${qz.nodeTitle}] ${qz.q}`);
      skipped++;
      continue;
    }
    quizCount++;
    push('add', `+ 新增自测题 [${qz.nodeTitle}]：${qz.q}${qz.a ? ` → ${qz.a}` : ''}`);
  }

  return { lines, counts: { nodes: newNodeCount, edges: edgeCount, notes: noteCount, quizzes: quizCount, skipped } };
}

/** Export an Obsidian-compatible Markdown knowledge bundle with [[wiki-links]]. */
export function buildObsidianMarkdown(data: Pick<AppData, 'nodes' | 'excerpts' | 'notes' | 'doubts' | 'reflections'>): string {
  const titleById = new Map(data.nodes.map(n => [n.id, n.title]));
  const lines: string[] = [
    `# 知工 · KNO-OS 知识库导出 (${dateStr(0)})`,
    '',
    `> 节点 ${data.nodes.length} 个 · 摘录 ${data.excerpts.length} 张 · 便签 ${data.notes.length} 条 · 疑惑 ${data.doubts.length} 条 · 复盘 ${data.reflections.length} 篇`,
    '',
    '## 一、知识有向图节点',
    '',
  ];
  for (const n of data.nodes) {
    const prereqs = n.prereqs.map(pid => `[[${titleById.get(pid) ?? pid}]]`).join('、') || '无';
    const related = n.related?.length ? n.related.map(rid => `[[${titleById.get(rid) ?? rid}]]`).join('、') : '';
    lines.push(`### ${n.title}`);
    lines.push(`- 类型：${n.type} | 状态：${n.status}${n.manualUnverified ? '（未验证）' : ''}`);
    lines.push(`- 前置依赖：${prereqs}`);
    if (related) lines.push(`- 相关：${related}`);
    if (n.tags.length) lines.push(`- 标签：${n.tags.map(t => `#${t}`).join(' ')}`);
    lines.push('');
    lines.push(n.summary?.trim() || '_（待补充费曼总结）_');
    if (n.quizzes?.length) {
      lines.push('', '**自测题**');
      for (const q of n.quizzes) {
        const answer = q.a ? ` → ${q.a}` : '';
        lines.push(`- [${q.passed ? 'x' : ' '}] ${q.q}${answer}`);
      }
    }
    lines.push('');
  }
  lines.push('## 二、摘录卡', '');
  for (const ex of data.excerpts) {
    const linked = ex.nodeId ? `[[${titleById.get(ex.nodeId) ?? ex.nodeId}]]` : '未关联';
    lines.push(`> ${ex.quote.replace(/\n/g, '\n> ')}`);
    lines.push('');
  if (ex.paraphrase && ex.showParaphrase !== false) lines.push(`**转述**：${ex.paraphrase}`);
    lines.push(`- 出处：${ex.sourceTitle}${ex.locator ? ` · ${ex.locator}` : ''} | 关联：${linked} | 日期：${ex.date}`);
    lines.push('');
  }
  lines.push('## 三、便利签池', '');
  for (const nt of data.notes) lines.push(`- [${nt.date}] #${nt.tag} ${nt.text.replace(/\n/g, '\n  ')}`);
  lines.push('', '## 四、疑惑清单', '');
  for (const d of data.doubts) lines.push(`- [${d.status === 'solved' ? 'x' : ' '}] ${d.question}${d.answer ? ` → ${d.answer}` : ''}`);
  lines.push('', '## 五、复盘日记', '');
  for (const r of data.reflections) {
    lines.push(`### ${r.date} ${r.period}`, `- 做对了：${r.good}`, `- 卡点：${r.stuck}`, `- 下一步：${r.next}`, '');
  }
  return lines.join('\n');
}

/**
 * Notes inserted by mcp-server/local-api.mjs carry meta.origin='local-api'.
 * sqlite.ts preserves those rows while the app is running; App.tsx polls this function and merges them.
 */
export async function loadExternalInboxNotes(): Promise<Note[]> {
  if (!isTauriRuntime()) return [];
  const db = await getDb();
  const rows = await db.select<Array<{ id: string; body: string; meta_json: string; pinned: number; created_at: string }>>(
    "SELECT id, body, meta_json, pinned, created_at FROM items WHERE type = 'note' AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC",
  );
  const out: Note[] = [];
  for (const r of rows) {
    let meta: any = {};
    try { meta = JSON.parse(r.meta_json || '{}'); } catch { continue; }
    if (meta?.origin !== 'local-api') continue;
    out.push({
      id: String(r.id),
      text: String(r.body ?? ''),
      tag: asString(meta.tag) || '快记',
      pinned: Boolean(r.pinned),
      date: asString(meta.date) || asString(r.created_at).slice(0, 10),
    });
  }
  return out;
}
