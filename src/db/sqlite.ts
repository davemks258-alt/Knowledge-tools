import Database from '@tauri-apps/plugin-sql';
import { isTauri } from '@tauri-apps/api/core';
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
  ViewId,
  CollectTab,
} from '../types';
import { THEMES } from '../types';
import { clockTime } from '../lib/date';
import { uid } from '../lib/misc';
import { toast } from '../store/toastStore';
import { migrateV2Backup } from './migrateV2';
import type { V2Extras, V2MigrationReport } from './migrateV2';

/* eslint-disable @typescript-eslint/no-explicit-any */

let dbPromise: Promise<Database> | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let lastSqliteErrorAt = 0;

export function isTauriRuntime(): boolean {
  try {
    return isTauri();
  } catch {
    return false;
  }
}

async function getDb(): Promise<Database> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await Database.load('sqlite:kno_os.db');
      await db.execute('PRAGMA foreign_keys = ON;');
      return db;
    })();
  }
  return dbPromise;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function num(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : value === null || value === undefined ? fallback : String(value);
}

function arr(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

function isoNow(): string {
  return new Date().toISOString();
}

function reportSqliteError(error: unknown): void {
  console.error('[sqlite]', error);
  const now = Date.now();
  if (now - lastSqliteErrorAt > 4000) {
    lastSqliteErrorAt = now;
    toast(`SQLite 写入失败：${error instanceof Error ? error.message : String(error)}`, { tone: 'danger' });
  }
}

function schedule(task: () => Promise<void>): void {
  writeQueue = writeQueue.then(task).catch(reportSqliteError);
}

// ---------------------------------------------------------------------------
// Snapshot writer (core app state). Extended M2/V2 records are never deleted here.
// ---------------------------------------------------------------------------

async function setSetting(db: Database, key: string, value: string): Promise<void> {
  await db.execute(
    'INSERT INTO settings(key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

async function upsertItem(db: Database, row: {
  id: string;
  type: string;
  title: string;
  body: string;
  meta: unknown;
  sourceId?: string | null;
  locator?: string;
  tags: string[];
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}): Promise<void> {
  await db.execute(
    `INSERT INTO items (id, type, title, body, meta_json, source_id, locator, tags_json, pinned, created_at, updated_at, deleted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT(id) DO UPDATE SET
       type = excluded.type, title = excluded.title, body = excluded.body, meta_json = excluded.meta_json,
       source_id = excluded.source_id, locator = excluded.locator, tags_json = excluded.tags_json,
       pinned = excluded.pinned, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
    [
      row.id, row.type, row.title, row.body, JSON.stringify(row.meta ?? {}), row.sourceId ?? null,
      row.locator ?? '', JSON.stringify(row.tags ?? []), row.pinned ? 1 : 0, row.createdAt, row.updatedAt, row.deletedAt ?? null,
    ],
  );
}

function noteRow(n: Note, deletedAt: string | null, now: string, trashId?: string) {
  return {
    id: n.id, type: 'note', title: '', body: n.text,
    meta: { tag: n.tag, date: n.date, ...(trashId ? { trashId } : {}) },
    tags: [n.tag], pinned: n.pinned, createdAt: now, updatedAt: now, deletedAt,
  };
}

function excerptRow(e: Excerpt, deletedAt: string | null, now: string, trashId?: string) {
  return {
    id: e.id, type: 'excerpt', title: e.sourceTitle, body: e.quote,
    meta: {
      paraphrase: e.paraphrase, sourceTitle: e.sourceTitle, locator: e.locator, nodeId: e.nodeId,
      sourceId: e.sourceId ?? '',
      tags: e.tags, date: e.date, ...(trashId ? { trashId } : {}),
    },
    sourceId: e.sourceId ?? null, locator: e.locator, tags: e.tags, pinned: false, createdAt: now, updatedAt: now, deletedAt,
  };
}

function taskRow(t: Task, deletedAt: string | null, now: string, trashId?: string) {
  return {
    id: t.id, type: 'task', title: t.title, body: '',
    meta: {
      tag: t.tag, est: t.est, donePomo: t.donePomo, duration: t.duration, done: t.done,
      priority: t.priority, nodeId: t.nodeId, order: t.order, ...(trashId ? { trashId } : {}),
    },
    tags: [t.tag], pinned: false, createdAt: now, updatedAt: now, deletedAt,
  };
}

async function pruneMissing(db: Database, type: string, keep: Set<string>): Promise<void> {
  if (type === 'note') {
    // Local API / MCP inbox notes live in SQLite before the running app merges them into memory.
    // Never treat those external rows as "deleted by the user"; App.tsx syncExternalInbox merges them.
    const rows = await db.select<Array<{ id: string; meta_json: string }>>("SELECT id, meta_json FROM items WHERE type = 'note'");
    for (const r of rows) {
      if (keep.has(r.id)) continue;
      let origin = '';
      try { origin = String(JSON.parse(r.meta_json || '{}').origin ?? ''); } catch { /* ignore malformed meta */ }
      if (origin === 'local-api') continue;
      await db.execute('DELETE FROM items WHERE id = $1', [r.id]);
    }
    return;
  }
  const rows = await db.select<Array<{ id: string }>>('SELECT id FROM items WHERE type = $1', [type]);
  for (const r of rows) {
    if (!keep.has(r.id)) await db.execute('DELETE FROM items WHERE id = $1', [r.id]);
  }
}

async function removeAllCoreRows(db: Database): Promise<void> {
  // Used only for explicit restore/reset: extended M2 records from a previous backup are discarded too.
  await db.execute('DELETE FROM links');
  await db.execute('DELETE FROM annotations');
  await db.execute('DELETE FROM events');
  await db.execute('DELETE FROM focus_logs');
  await db.execute('DELETE FROM items');
  await db.execute('DELETE FROM sources');
  await db.execute('DELETE FROM archive_imports');
  await db.execute('DELETE FROM settings');
}

async function saveSnapshot(data: AppData): Promise<void> {
  const db = await getDb();
  const now = isoNow();
  const nodeIds = new Set(data.nodes.map(n => n.id));

  // Upsert nodes and track all current ids.
  for (const n of data.nodes) {
    await upsertItem(db, {
      id: n.id, type: 'node', title: n.title, body: n.summary,
      meta: {
        nodeType: n.type, status: n.status, x: n.x, y: n.y, manualUnverified: !!n.manualUnverified,
        prereqs: n.prereqs, related: n.related, tags: n.tags, sources: n.sources,
        quizzes: n.quizzes ?? [], focusMin: n.focusMin ?? 0,
      },
      tags: n.tags, pinned: false, createdAt: now, updatedAt: now, deletedAt: null,
    });
  }
  // Step-2 DAG editing allows deleting nodes. Remove rows that disappeared from app state,
  // together with any extended evidence links pointing at them, while keeping all other M2 data.
  const keepNodeIds = new Set(data.nodes.map(n => n.id));
  const existingNodeRows = await db.select<Array<{ id: string }>>("SELECT id FROM items WHERE type = 'node'");
  for (const row of existingNodeRows) {
    if (keepNodeIds.has(row.id)) continue;
    await db.execute('DELETE FROM links WHERE from_id = $1 OR to_id = $1', [row.id]);
    await db.execute("DELETE FROM items WHERE id = $1 AND type = 'node'", [row.id]);
  }

  // Active notes / excerpts / tasks.
  for (const n of data.notes) await upsertItem(db, noteRow(n, null, now));
  for (const e of data.excerpts) await upsertItem(db, excerptRow(e, null, now));
  for (const t of data.tasks) await upsertItem(db, taskRow(t, null, now));
  for (const r of data.reflections) {
    await upsertItem(db, {
      id: r.id, type: 'review', title: `${r.period} ${r.date}`,
      body: `做对了：${r.good}\n卡点：${r.stuck}\n下一步：${r.next}`,
      meta: { date: r.date, period: r.period, good: r.good, stuck: r.stuck, next: r.next },
      tags: ['复盘'], createdAt: now, updatedAt: now, deletedAt: null,
    });
  }
  for (const d of data.doubts) {
    await upsertItem(db, {
      id: d.id, type: 'question', title: d.question, body: d.answer,
      meta: { status: d.status, answer: d.answer, date: d.date },
      tags: ['疑问'], createdAt: now, updatedAt: now, deletedAt: null,
    });
  }

  // Trash (note / excerpt / task) is represented as soft-deleted rows.
  for (const entry of data.trash) {
    if (entry.kind === 'note') await upsertItem(db, noteRow(entry.item as Note, entry.deletedAt, now, entry.id));
    else if (entry.kind === 'excerpt') await upsertItem(db, excerptRow(entry.item as Excerpt, entry.deletedAt, now, entry.id));
    else if (entry.kind === 'task') await upsertItem(db, taskRow(entry.item as Task, entry.deletedAt, now, entry.id));
  }

  // Remove rows that were purged from app state.
  const keepNotes = new Set([...data.notes.map(n => n.id), ...data.trash.filter(t => t.kind === 'note').map(t => (t.item as Note).id)]);
  const keepExcerpts = new Set([...data.excerpts.map(e => e.id), ...data.trash.filter(t => t.kind === 'excerpt').map(t => (t.item as Excerpt).id)]);
  const keepTasks = new Set([...data.tasks.map(t => t.id), ...data.trash.filter(t => t.kind === 'task').map(t => (t.item as Task).id)]);
  await pruneMissing(db, 'note', keepNotes);
  await pruneMissing(db, 'excerpt', keepExcerpts);
  await pruneMissing(db, 'task', keepTasks);
  await pruneMissing(db, 'review', new Set(data.reflections.map(r => r.id)));
  await pruneMissing(db, 'question', new Set(data.doubts.map(d => d.id)));

  // Node relations. Extended evidence links (dialogue_card / video_ts) are left untouched.
  await db.execute("DELETE FROM links WHERE relation IN ('requires','related')");
  for (const n of data.nodes) {
    for (const pid of n.prereqs) {
      if (!nodeIds.has(pid)) continue; // dangling legacy dependency remains in meta_json + archive
      await db.execute(
        "INSERT OR IGNORE INTO links(id, from_id, to_id, relation, created_at) VALUES ($1,$2,$3,'requires',$4)",
        [uid('lk'), pid, n.id, now],
      );
    }
    for (const rid of n.related) {
      if (!nodeIds.has(rid)) continue;
      await db.execute(
        "INSERT OR IGNORE INTO links(id, from_id, to_id, relation, created_at) VALUES ($1,$2,$3,'related',$4)",
        [uid('lk'), n.id, rid, now],
      );
    }
  }
  await db.execute("DELETE FROM links WHERE relation = 'evidence' AND from_id IN (SELECT id FROM items WHERE type = 'excerpt')");
  for (const e of data.excerpts) {
    if (!e.nodeId || !nodeIds.has(e.nodeId)) continue;
    await db.execute(
      "INSERT OR IGNORE INTO links(id, from_id, to_id, relation, created_at) VALUES ($1,$2,$3,'evidence',$4)",
      [uid('lk'), e.id, e.nodeId, now],
    );
  }

  // Focus logs are fully derived from app state.
  await db.execute('DELETE FROM focus_logs');
  for (const log of data.focusLogs) {
    const matchedTask = (log.taskId ? data.tasks.find(t => t.id === log.taskId) : undefined)
      ?? data.tasks.find(t => t.title === log.task)
      ?? null;
    await db.execute(
      `INSERT INTO focus_logs (id, task_item_id, node_item_id, date, start_time, duration_min, mode, tag, task_title, note, created_at)
       VALUES ($1,$2,NULL,$3,$4,$5,'focus',$6,$7,$8,$9)
       ON CONFLICT(id) DO UPDATE SET task_item_id=excluded.task_item_id, date=excluded.date, start_time=excluded.start_time,
         duration_min=excluded.duration_min, tag=excluded.tag, task_title=excluded.task_title, note=excluded.note`,
      [log.id, matchedTask?.id ?? null, log.date, log.time || '09:00', log.minutes, log.tag ?? '', log.task, log.note ?? '', now],
    );
  }

  await setSetting(db, 'initialized', '1');
  await setSetting(db, 'theme', data.theme);
  await setSetting(db, 'view', data.view);
  await setSetting(db, 'collectTab', data.collectTab);
  await setSetting(db, 'selectedNodeId', data.selectedNodeId ?? '');
  await setSetting(db, 'prefs', JSON.stringify(data.prefs));
  await setSetting(db, 'lastSavedAt', data.lastSavedAt);
}

/** Queue a normalized snapshot write. Use fullReplace for restore/reset operations. */
export function scheduleSqliteSave(data: AppData, options: { fullReplace?: boolean } = {}): void {
  if (!isTauriRuntime()) return;
  const snapshot = JSON.parse(JSON.stringify(data)) as AppData;
  schedule(async () => {
    const db = await getDb();
    if (options.fullReplace) await removeAllCoreRows(db);
    await saveSnapshot(snapshot);
  });
}

/** Awaitable immediate save (used by import V2 and deterministic tests). */
export async function saveSqliteNow(data: AppData, options: { fullReplace?: boolean } = {}): Promise<void> {
  const db = await getDb();
  if (options.fullReplace) await removeAllCoreRows(db);
  await saveSnapshot(data);
}

export function waitForSqliteWrites(): Promise<void> {
  return writeQueue;
}

/** Idempotent achievement/XP event: the UNIQUE(event_type, ref_id) constraint makes retries safe. */
export async function recordIdempotentEvent(eventType: string, refId: string, xpDelta: number, detail: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const db = await getDb();
  const res = await db.execute(
    'INSERT OR IGNORE INTO events(id, event_type, ref_id, xp_delta, detail, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [uid('ev'), eventType, refId, xpDelta, detail, isoNow()],
  );
  return (res.rowsAffected ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

const VIEWS: ViewId[] = ['dashboard', 'focus', 'review', 'collect', 'knowledge', 'library', 'ai', 'reflect'];
const COLLECT_TABS: CollectTab[] = ['notes', 'excerpts', 'aichat', 'trash'];
const NODE_STATUSES: NodeStatus[] = ['locked', 'available', 'learning', 'mastered', 'review'];
const NODE_TYPES: NodeType[] = ['concept', 'skill', 'fact', 'doubt'];

export async function loadAppDataFromSqlite(): Promise<AppData | null> {
  const db = await getDb();
  const settingRows = await db.select<Array<{ key: string; value: string }>>('SELECT key, value FROM settings');
  const settings = new Map(settingRows.map(r => [r.key, r.value]));
  if (settings.get('initialized') !== '1') return null;

  const [nodeRows, noteRows, excerptRows, taskRows, reviewRows, questionRows, deletedRows, logRows] = await Promise.all([
    db.select<any[]>("SELECT * FROM items WHERE type = 'node' AND deleted_at IS NULL ORDER BY rowid ASC"),
    db.select<any[]>("SELECT * FROM items WHERE type = 'note' AND deleted_at IS NULL ORDER BY created_at DESC, rowid ASC"),
    db.select<any[]>("SELECT * FROM items WHERE type = 'excerpt' AND deleted_at IS NULL ORDER BY created_at DESC, rowid ASC"),
    db.select<any[]>("SELECT * FROM items WHERE type = 'task' AND deleted_at IS NULL ORDER BY rowid ASC"),
    db.select<any[]>("SELECT * FROM items WHERE type = 'review' AND deleted_at IS NULL ORDER BY created_at DESC, rowid ASC"),
    db.select<any[]>("SELECT * FROM items WHERE type = 'question' AND deleted_at IS NULL ORDER BY created_at DESC, rowid ASC"),
    db.select<any[]>("SELECT * FROM items WHERE deleted_at IS NOT NULL AND type IN ('note','excerpt','task') ORDER BY deleted_at DESC, rowid ASC"),
    db.select<any[]>('SELECT * FROM focus_logs ORDER BY rowid ASC'),
  ]);

  const nodes: KnowledgeNode[] = nodeRows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    return {
      id: String(r.id),
      title: String(r.title ?? ''),
      type: NODE_TYPES.includes(m.nodeType) ? m.nodeType : 'concept',
      status: NODE_STATUSES.includes(m.status) ? m.status : 'locked',
      summary: String(r.body ?? ''),
      tags: arr(m.tags).map(String),
      prereqs: arr(m.prereqs).map(String),
      related: arr(m.related).map(String),
      sources: arr(m.sources).map((s: any) => typeof s === 'string' ? { title: s } : { title: str(s?.title), ref: str(s?.ref) }),
      x: num(m.x, 100), y: num(m.y, 100), manualUnverified: Boolean(m.manualUnverified),
      quizzes: arr(m.quizzes),
      focusMin: num(m.focusMin, 0),
    };
  });

  const notes: Note[] = noteRows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    return { id: String(r.id), text: String(r.body ?? ''), tag: str(m.tag, '灵感'), pinned: Boolean(r.pinned), date: str(m.date, str(r.created_at).slice(0, 10)) };
  });

  const excerpts: Excerpt[] = excerptRows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    return {
      id: String(r.id), quote: String(r.body ?? ''), paraphrase: str(m.paraphrase), sourceTitle: str(r.title, '未标出处'),
      locator: str(r.locator), nodeId: str(m.nodeId), sourceId: str(m.sourceId) || undefined, tags: parseJson<string[]>(r.tags_json, []), date: str(m.date, str(r.created_at).slice(0, 10)),
    };
  });

  const tasks: Task[] = taskRows.map((r, i) => {
    const m = parseJson<any>(r.meta_json, {});
    return {
      id: String(r.id), title: String(r.title ?? ''), tag: str(m.tag, '学习'), est: Math.max(1, num(m.est, 1)),
      donePomo: Math.max(0, num(m.donePomo, 0)), duration: Math.max(1, num(m.duration, 25)), done: Boolean(m.done),
      priority: ['high', 'med', 'low'].includes(m.priority) ? m.priority : 'med', nodeId: str(m.nodeId), order: num(m.order, i),
    };
  });

  const reflections: Reflection[] = reviewRows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    return { id: String(r.id), date: str(m.date), period: str(m.period, '日复盘'), good: str(m.good), stuck: str(m.stuck), next: str(m.next) };
  });

  const doubts: Doubt[] = questionRows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    return { id: String(r.id), question: String(r.title ?? ''), status: m.status === 'solved' ? 'solved' : 'open', answer: String(r.body ?? ''), date: str(m.date) };
  });

  const trash: TrashEntry[] = deletedRows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    const deletedAt = String(r.deleted_at);
    const trashId = str(m.trashId) || `tr_${r.id}`;
    if (r.type === 'note') {
      return { id: trashId, kind: 'note', deletedAt, item: { id: String(r.id), text: String(r.body ?? ''), tag: str(m.tag, '灵感'), pinned: Boolean(r.pinned), date: str(m.date) } };
    }
    if (r.type === 'excerpt') {
      return {
        id: trashId, kind: 'excerpt', deletedAt,
        item: {
          id: String(r.id),
          quote: String(r.body ?? ''),
          paraphrase: str(m.paraphrase),
          sourceTitle: str(r.title, '未标出处'),
          locator: str(r.locator),
          nodeId: str(m.nodeId),
          sourceId: str(m.sourceId) || undefined,
          tags: parseJson<string[]>(r.tags_json, []),
          date: str(m.date),
        },
      };
    }
    return {
      id: trashId, kind: 'task', deletedAt,
      item: {
        id: String(r.id), title: String(r.title ?? ''), tag: str(m.tag, '学习'), est: Math.max(1, num(m.est, 1)), donePomo: Math.max(0, num(m.donePomo, 0)),
        duration: Math.max(1, num(m.duration, 25)), done: Boolean(m.done), priority: ['high', 'med', 'low'].includes(m.priority) ? m.priority : 'med', nodeId: str(m.nodeId), order: num(m.order, 0),
      },
    };
  });

  const focusLogs: FocusLog[] = logRows.map(r => ({
    id: String(r.id), date: str(r.date), time: str(r.start_time, '09:00'), minutes: num(r.duration_min, 0),
    task: str(r.task_title, '自由专注'), tag: str(r.tag), taskId: r.task_item_id ? String(r.task_item_id) : undefined, note: str(r.note),
  }));

  const prefsFallback: Prefs = { mouseGlow: true, animations: true, showDashHeatmap: false };
  const prefs = { ...prefsFallback, ...parseJson<Partial<Prefs>>(settings.get('prefs'), {}) };
  const theme = THEMES.some(t => t.id === settings.get('theme')) ? settings.get('theme') as ThemeId : 'constructivism';
  const view = VIEWS.includes(settings.get('view') as ViewId) ? settings.get('view') as ViewId : 'dashboard';
  const collectTab = COLLECT_TABS.includes(settings.get('collectTab') as CollectTab) ? settings.get('collectTab') as CollectTab : 'notes';
  const savedSelected = settings.get('selectedNodeId') ?? '';
  const selectedNodeId = nodes.some(n => n.id === savedSelected) ? savedSelected : nodes[0]?.id ?? null;

  return {
    version: 1, theme, view, collectTab, selectedNodeId, prefs, notes, nodes, excerpts, tasks, reflections, doubts, focusLogs, trash,
    lastSavedAt: settings.get('lastSavedAt') || clockTime(),
  };
}

// ---------------------------------------------------------------------------
// V2 -> SQLite migration
// ---------------------------------------------------------------------------

async function insertLink(db: Database, fromId: string, toId: string, relation: string, now: string): Promise<void> {
  await db.execute(
    'INSERT OR IGNORE INTO links(id, from_id, to_id, relation, created_at) VALUES ($1,$2,$3,$4,$5)',
    [uid('lk'), fromId, toId, relation, now],
  );
}

async function writeV2Extras(rawText: string, extras: V2Extras, report: V2MigrationReport, nodeIds: Set<string>): Promise<void> {
  const db = await getDb();
  const now = isoNow();

  await db.execute(
    'INSERT INTO archive_imports(id, source_format, imported_at, raw_json) VALUES ($1,$2,$3,$4)',
    [uid('imp'), 'kno-os-v2-json', now, rawText],
  );

  // Videos -> one source row + one video_ts item per timestamp.
  for (const v of extras.videos) {
    const vid = str(v.id) || uid('v_legacy');
    const title = str(v.title, '未命名网课');
    const url = str(v.url);
    await db.execute(
      `INSERT INTO sources (id, type, title, author, file_path, file_hash, url, last_locator, progress, meta_json, created_at, updated_at, deleted_at)
       VALUES ($1,'video',$2,'','','',$3,'',0,$4,$5,$5,NULL)
       ON CONFLICT(id) DO UPDATE SET type='video', title=excluded.title, url=excluded.url, meta_json=excluded.meta_json, updated_at=excluded.updated_at`,
      [vid, title, url, JSON.stringify(v), now],
    );
    const stamps = arr(v.stamps);
    for (let i = 0; i < stamps.length; i++) {
      const stamp = stamps[i] ?? {};
      const tsId = `${vid}_ts_${i}`;
      await upsertItem(db, {
        id: tsId, type: 'video_ts', title, body: str(stamp.note),
        meta: { videoId: vid, time: str(stamp.time), note: str(stamp.note), index: i, rawStamp: stamp },
        sourceId: vid, locator: str(stamp.time), tags: ['网课', str(v.tag)].filter(Boolean),
        createdAt: now, updatedAt: now, deletedAt: null,
      });
      const nodeId = str(v.nodeId);
      if (nodeId && nodeIds.has(nodeId)) await insertLink(db, tsId, nodeId, 'evidence', now);
    }
  }

  // Books -> sources.meta_json keeps chapters/strokes for M2; strokes also normalized into annotations.
  for (const b of extras.books) {
    const bid = str(b.id) || uid('b_legacy');
    const chapters = Array.isArray(b.chapters) && b.chapters.length
      ? b.chapters
      : [{ title: '正文', text: str(b.content) }];
    const bookMeta = { ...b, chapters };
    await db.execute(
      `INSERT INTO sources (id, type, title, author, file_path, file_hash, url, last_locator, progress, meta_json, created_at, updated_at, deleted_at)
       VALUES ($1,'book',$2,$3,'','','','',0,$4,$5,$5,NULL)
       ON CONFLICT(id) DO UPDATE SET type='book', title=excluded.title, author=excluded.author, meta_json=excluded.meta_json, updated_at=excluded.updated_at`,
      [bid, str(b.title, '未命名书籍'), str(b.author), JSON.stringify(bookMeta), now],
    );
    const strokes = arr(b.strokes);
    for (let i = 0; i < strokes.length; i++) {
      const stroke = strokes[i] ?? {};
      const rawPts = arr(stroke.pts).map((p: any) => [num(p?.[0], 0), num(p?.[1], 0)]);
      let maxCoord = 0;
      for (const p of rawPts) maxCoord = Math.max(maxCoord, Math.abs(p[0]), Math.abs(p[1]));
      const divisor = maxCoord > 1 ? 100 : 1;
      const pts = rawPts.map((p: number[]) => [
        Number(Math.min(1, Math.max(0, p[0] / divisor)).toFixed(4)),
        Number(Math.min(1, Math.max(0, p[1] / divisor)).toFixed(4)),
      ]);
      const payload = { color: str(stroke.color, '#2F5D50'), width: num(stroke.width, 3), pts, legacyChapter: num(stroke.ch, 0) };
      const annId = `an_${bid}_${i}`;
      await db.execute(
        `INSERT INTO annotations(id, source_id, page_or_cfi, kind, payload_json, excerpt_item_id, created_at)
         VALUES ($1,$2,$3,'stroke',$4,NULL,$5)
         ON CONFLICT(id) DO UPDATE SET payload_json=excluded.payload_json`,
        [annId, bid, `ch:${num(stroke.ch, 0)}`, JSON.stringify(payload), now],
      );
    }
  }

  // AI chats -> dialogue_card items (+ evidence links where V2 linked them to a node).
  for (const chat of extras.aiChats) {
    const cid = str(chat.id) || uid('ac_legacy');
    const turns = arr(chat.turns);
    const body = turns.map((t: any) => `${t.role === 'user' ? '我' : 'AI'}：${str(t.text)}`).join('\n\n');
    await upsertItem(db, {
      id: cid, type: 'dialogue_card', title: str(chat.title, 'AI 学习对话'), body,
      meta: { sourceApp: str(chat.sourceApp, 'AI'), date: str(chat.date), nodeId: str(chat.nodeId), turns, raw: chat },
      tags: [str(chat.sourceApp, 'AI')], createdAt: now, updatedAt: now, deletedAt: null,
    });
    const nodeId = str(chat.nodeId);
    if (nodeId && nodeIds.has(nodeId)) await insertLink(db, cid, nodeId, 'evidence', now);
  }

  // Legacy event log (idempotent XP history).
  for (const ev of extras.events) {
    const eventType = str(ev.type ?? ev.event_type, 'legacy');
    const refId = str(ev.refId ?? ev.ref_id, '');
    if (!refId) continue;
    await db.execute(
      `INSERT OR IGNORE INTO events(id, event_type, ref_id, xp_delta, detail, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [str(ev.id) || uid('ev'), eventType, refId, num(ev.xp_delta ?? ev.xpDelta, 0), str(ev.detail), str(ev.at ?? ev.created_at, now)],
    );
  }

  // Non-tabular V2 globals kept in settings for future M1/M2 screens.
  const legacySettings: Record<string, unknown> = {
    legacy_v2_xp: extras.raw.xp,
    legacy_v2_clearedInboxCount: extras.raw.clearedInboxCount,
    legacy_v2_aiConfig: extras.aiConfig,
    legacy_v2_prompts: extras.prompts,
    legacy_v2_pomoConfig: extras.pomoConfig,
    legacy_v2_calSelectedDate: extras.raw.calSelectedDate,
    legacy_v2_importReport: report,
  };
  for (const [key, value] of Object.entries(legacySettings)) {
    if (value !== undefined && value !== null) await setSetting(db, key, typeof value === 'string' ? value : JSON.stringify(value));
  }
}

export interface V2ImportOutcome {
  app: AppData;
  report: V2MigrationReport;
}

/** Full, one-click V2 import. Original JSON is archived verbatim and normalized into SQLite tables. */
export async function importV2BackupToSqlite(rawText: string): Promise<V2ImportOutcome> {
  const migrated = migrateV2Backup(rawText);
  const db = await getDb();
  await removeAllCoreRows(db);
  await saveSnapshot(migrated.app);
  const nodeIds = new Set(migrated.app.nodes.map(n => n.id));
  await writeV2Extras(rawText, migrated.extras, migrated.report, nodeIds);
  return { app: migrated.app, report: migrated.report };
}

/** Verification helpers used by diagnostics/tests inside the Tauri WebView. */
export async function sqliteDiagnostics(): Promise<{
  tables: Array<{ name: string }>;
  counts: Record<string, number>;
  archiveBytes: number;
  searchHits: string[];
}> {
  const db = await getDb();
  const tables = await db.select<Array<{ name: string }>>("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const countOf = async (sql: string) => {
    const rows = await db.select<Array<{ n: number }>>(sql);
    return Number(rows[0]?.n ?? 0);
  };
  const counts: Record<string, number> = {
    sources: await countOf('SELECT COUNT(*) AS n FROM sources'),
    items: await countOf('SELECT COUNT(*) AS n FROM items'),
    items_alive: await countOf('SELECT COUNT(*) AS n FROM items WHERE deleted_at IS NULL'),
    nodes: await countOf("SELECT COUNT(*) AS n FROM items WHERE type='node' AND deleted_at IS NULL"),
    notes: await countOf("SELECT COUNT(*) AS n FROM items WHERE type='note' AND deleted_at IS NULL"),
    excerpts: await countOf("SELECT COUNT(*) AS n FROM items WHERE type='excerpt' AND deleted_at IS NULL"),
    dialogue_cards: await countOf("SELECT COUNT(*) AS n FROM items WHERE type='dialogue_card'"),
    video_ts: await countOf("SELECT COUNT(*) AS n FROM items WHERE type='video_ts'"),
    links: await countOf('SELECT COUNT(*) AS n FROM links'),
    annotations: await countOf('SELECT COUNT(*) AS n FROM annotations'),
    events: await countOf('SELECT COUNT(*) AS n FROM events'),
    focus_logs: await countOf('SELECT COUNT(*) AS n FROM focus_logs'),
    archive_imports: await countOf('SELECT COUNT(*) AS n FROM archive_imports'),
    settings: await countOf('SELECT COUNT(*) AS n FROM settings'),
    fts_rows: await countOf('SELECT COUNT(*) AS n FROM items_fts'),
  };
  const archive = await db.select<Array<{ raw_json: string }>>('SELECT raw_json FROM archive_imports ORDER BY rowid DESC LIMIT 1');
  const archiveBytes = archive[0]?.raw_json ? new Blob([archive[0].raw_json]).size : 0;
  const searchHits: string[] = [];
  try {
    const rows = await db.select<Array<{ item_id: string }>>("SELECT item_id FROM items_fts WHERE items_fts MATCH '学习' LIMIT 5");
    searchHits.push(...rows.map(r => r.item_id));
  } catch {
    // FTS is a secondary aid; diagnostics should not fail if a tokenizer version differs.
  }
  return { tables, counts, archiveBytes, searchHits };
}
