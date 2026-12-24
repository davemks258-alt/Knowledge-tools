import Database from '@tauri-apps/plugin-sql';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { uid } from '../lib/misc';
import { formatTimestamp, parseTimestamp, type VideoPlatform } from '../lib/video';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type BookFormat = 'book' | 'pdf' | 'epub' | 'txt' | 'md';

export interface LibrarySource {
  id: string;
  type: BookFormat | 'video' | string;
  title: string;
  author: string;
  filePath: string;
  fileHash: string;
  url: string;
  lastLocator: string;
  progress: number;
  meta: any;
  createdAt: string;
  updatedAt: string;
}

export interface BookChapter {
  title: string;
  text?: string;
  html?: string;
}

export interface StrokePoint {
  x: number;
  y: number;
}

export interface Stroke {
  id?: string;
  color: string;
  width: number;
  pts: StrokePoint[];
  legacyChapter?: number;
}

export interface VideoTimestamp {
  id: string;
  sourceId: string;
  time: string;
  timeSec: number;
  note: string;
  nodeId: string;
  title: string;
}

export interface ExtendedEvidence {
  id: string;
  type: 'video_ts' | 'dialogue_card' | string;
  title: string;
  note: string;
  sourceId: string;
  locator: string;
  sourceType: string;
  sourceUrl: string;
}

export interface StoredSourceFile {
  hash: string;
  storedPath: string;
  size: number;
  originalName: string;
}

let dbPromise: Promise<Database> | null = null;

async function getDb(): Promise<Database> {
  if (!dbPromise) {
    dbPromise = Database.load('sqlite:kno_os.db');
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

function rowToSource(r: any): LibrarySource {
  return {
    id: String(r.id),
    type: String(r.type),
    title: String(r.title ?? ''),
    author: String(r.author ?? ''),
    filePath: String(r.file_path ?? ''),
    fileHash: String(r.file_hash ?? ''),
    url: String(r.url ?? ''),
    lastLocator: String(r.last_locator ?? ''),
    progress: Number(r.progress ?? 0),
    meta: parseJson<any>(r.meta_json, {}),
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  };
}

export async function listSources(): Promise<LibrarySource[]> {
  const db = await getDb();
  const rows = await db.select<any[]>('SELECT * FROM sources WHERE deleted_at IS NULL ORDER BY rowid ASC');
  return rows.map(rowToSource);
}

export async function getSource(id: string): Promise<LibrarySource | null> {
  const db = await getDb();
  const rows = await db.select<any[]>('SELECT * FROM sources WHERE id = $1 AND deleted_at IS NULL LIMIT 1', [id]);
  return rows[0] ? rowToSource(rows[0]) : null;
}

export async function importBookFromFilePicker(): Promise<LibrarySource | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    title: '选择一本电子书',
    filters: [
      { name: '电子书（PDF / EPUB / TXT / MD）', extensions: ['pdf', 'epub', 'txt', 'md'] },
      { name: 'PDF', extensions: ['pdf'] },
      { name: 'EPUB', extensions: ['epub'] },
      { name: '纯文本 / Markdown', extensions: ['txt', 'md'] },
    ],
  });
  if (!selected || Array.isArray(selected)) return null;
  return importBookFromPath(selected);
}

/** Import a known local path (the file picker calls this; tests and future automation can too). */
export async function importBookFromPath(sourcePath: string): Promise<LibrarySource> {
  const ext = (sourcePath.split('.').pop() ?? '').toLowerCase();
  if (!['pdf', 'epub', 'txt', 'md'].includes(ext)) throw new Error('只支持 PDF / EPUB / TXT / MD 文件');
  const stored = await invoke<StoredSourceFile>('store_source_file', { sourcePath });
  const title = stored.originalName.replace(/\.[^.]+$/, '') || '未命名书籍';
  const id = uid('book');
  const now = new Date().toISOString();
  const db = await getDb();
  await db.execute(
    `INSERT INTO sources (id, type, title, author, file_path, file_hash, url, last_locator, progress, meta_json, created_at, updated_at, deleted_at)
     VALUES ($1,$2,$3,'',$4,$5,'','',0,$6,$7,$7,NULL)`,
    [id, ext, title, stored.storedPath, stored.hash, JSON.stringify({ format: ext, originalName: stored.originalName, size: stored.size, fileHash: stored.hash }), now],
  );
  const created = await getSource(id);
  if (!created) throw new Error('写入资料记录失败');
  return created;
}

export async function createVideoSource(input: { title: string; url: string; videoId: string; platform: VideoPlatform; label: string }): Promise<LibrarySource> {
  const id = uid('vid');
  const now = new Date().toISOString();
  const db = await getDb();
  await db.execute(
    `INSERT INTO sources (id, type, title, author, file_path, file_hash, url, last_locator, progress, meta_json, created_at, updated_at, deleted_at)
     VALUES ($1,'video',$2,'','','',$3,'',0,$4,$5,$5,NULL)`,
    [id, input.title.trim() || input.label + ' 网课', input.url, JSON.stringify({ platform: input.platform, videoId: input.videoId, label: input.label }), now],
  );
  return (await getSource(id))!;
}

export async function readStoredSource(hash: string): Promise<ArrayBuffer> {
  const data = await invoke<ArrayBuffer | Uint8Array>('read_stored_bytes', { hash });
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return copy.buffer;
  }
  // Some IPC transports may serialize a binary response as number[].
  return new Uint8Array(data as unknown as number[]).buffer;
}

export async function updateReadingPosition(sourceId: string, locator: string, progress: number): Promise<void> {
  const db = await getDb();
  await db.execute(
    'UPDATE sources SET last_locator = $2, progress = $3, updated_at = $4 WHERE id = $1',
    [sourceId, locator, Math.max(0, Math.min(1, progress)), new Date().toISOString()],
  );
}

export async function listAnnotations(sourceId: string, locator: string): Promise<Stroke[]> {
  const db = await getDb();
  const rows = await db.select<any[]>(
    'SELECT id, payload_json FROM annotations WHERE source_id = $1 AND page_or_cfi = $2 ORDER BY rowid ASC',
    [sourceId, locator],
  );
  return rows.map(r => {
    const p = parseJson<any>(r.payload_json, {});
    return {
      id: String(r.id),
      color: typeof p.color === 'string' ? p.color : '#2F5D50',
      width: Number(p.width) || 3,
      pts: Array.isArray(p.pts) ? p.pts.map((pt: any) => ({ x: Number(pt[0]) || 0, y: Number(pt[1]) || 0 })) : [],
      legacyChapter: p.legacyChapter,
    };
  }).filter(s => s.pts.length > 0);
}

/** Replace every stroke on one page/chapter with the editor's current stack. */
export async function replaceAnnotations(sourceId: string, locator: string, strokes: Stroke[]): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM annotations WHERE source_id = $1 AND page_or_cfi = $2', [sourceId, locator]);
  const now = new Date().toISOString();
  for (const s of strokes) {
    if (!s.pts.length) continue;
    await db.execute(
      `INSERT INTO annotations(id, source_id, page_or_cfi, kind, payload_json, excerpt_item_id, created_at)
       VALUES ($1,$2,$3,'stroke',$4,NULL,$5)`,
      [
        s.id || uid('an'), sourceId, locator,
        JSON.stringify({ color: s.color, width: s.width, pts: s.pts.map(p => [p.x, p.y]), ...(s.legacyChapter !== undefined ? { legacyChapter: s.legacyChapter } : {}) }),
        now,
      ],
    );
  }
}

export async function listVideoTimestamps(sourceId: string): Promise<VideoTimestamp[]> {
  const db = await getDb();
  const rows = await db.select<any[]>(
    `SELECT i.id, i.title, i.body, i.locator, i.meta_json,
            (SELECT l.to_id FROM links l WHERE l.from_id = i.id AND l.relation = 'evidence' LIMIT 1) AS node_id
     FROM items i WHERE i.type = 'video_ts' AND i.source_id = $1 AND i.deleted_at IS NULL ORDER BY i.rowid ASC`,
    [sourceId],
  );
  return rows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    const time = String(r.locator || m.time || '');
    return {
      id: String(r.id), sourceId, time, timeSec: parseTimestamp(time) ?? 0,
      note: String(r.body ?? ''), nodeId: String(r.node_id ?? ''), title: String(r.title ?? ''),
    };
  }).sort((a, b) => a.timeSec - b.timeSec);
}

/** Video timestamps and imported AI dialogues that V2 linked to a node as evidence. */
export async function listExtendedEvidenceForNode(nodeId: string): Promise<ExtendedEvidence[]> {
  const db = await getDb();
  const rows = await db.select<any[]>(
    `SELECT i.id, i.type, i.title, i.body, i.locator, i.source_id, s.type AS source_type, s.url AS source_url
     FROM links l JOIN items i ON i.id = l.from_id
     LEFT JOIN sources s ON s.id = i.source_id
     WHERE l.to_id = $1 AND l.relation = 'evidence' AND i.type IN ('video_ts','dialogue_card') AND i.deleted_at IS NULL
     ORDER BY i.rowid ASC`,
    [nodeId],
  );
  return rows.map(r => ({
    id: String(r.id), type: String(r.type), title: String(r.title ?? ''), note: String(r.body ?? ''),
    sourceId: String(r.source_id ?? ''), locator: String(r.locator ?? ''),
    sourceType: String(r.source_type ?? ''), sourceUrl: String(r.source_url ?? ''),
  }));
}

/** Aggregate AI-dialogue and video-timestamp evidence counts for every node (used by graph badges). */
export async function listExtendedEvidenceCounts(): Promise<Record<string, number>> {
  const db = await getDb();
  const rows = await db.select<Array<{ node_id: string; n: number }>>(
    `SELECT l.to_id AS node_id, COUNT(*) AS n
     FROM links l JOIN items i ON i.id = l.from_id
     WHERE l.relation = 'evidence' AND i.type IN ('video_ts','dialogue_card') AND i.deleted_at IS NULL
     GROUP BY l.to_id`,
  );
  return Object.fromEntries(rows.map(r => [String(r.node_id), Number(r.n)]));
}

export async function addVideoTimestamp(sourceId: string, sourceTitle: string, timeInput: string, note: string, nodeId: string): Promise<VideoTimestamp> {
  const seconds = parseTimestamp(timeInput);
  if (seconds === null) throw new Error('时间戳格式应为 mm:ss 或 hh:mm:ss（分钟、秒为 00–59）');
  const cleanNote = note.trim();
  if (!cleanNote) throw new Error('请写一句这条时间戳讲了什么');
  const time = formatTimestamp(seconds);
  const id = uid('vts');
  const now = new Date().toISOString();
  const db = await getDb();
  await db.execute(
    `INSERT INTO items (id, type, title, body, meta_json, source_id, locator, tags_json, pinned, created_at, updated_at, deleted_at)
     VALUES ($1,'video_ts',$2,$3,$4,$5,$6,$7,0,$8,$8,NULL)`,
    [id, sourceTitle, cleanNote, JSON.stringify({ videoId: sourceId, time, note: cleanNote }), sourceId, time, JSON.stringify(['网课']), now],
  );
  if (nodeId) {
    await db.execute(
      "INSERT OR IGNORE INTO links(id, from_id, to_id, relation, created_at) VALUES ($1,$2,$3,'evidence',$4)",
      [uid('lk'), id, nodeId, now],
    );
  }
  return { id, sourceId, time, timeSec: seconds, note: cleanNote, nodeId, title: sourceTitle };
}

export async function deleteVideoTimestamp(id: string): Promise<void> {
  const db = await getDb();
  await db.execute('DELETE FROM links WHERE from_id = $1', [id]);
  await db.execute("DELETE FROM items WHERE id = $1 AND type = 'video_ts'", [id]);
}
