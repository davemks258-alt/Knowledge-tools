import Database from '@tauri-apps/plugin-sql';
import { invoke } from '@tauri-apps/api/core';
import type {
  KnowledgeMap, KnowledgeNode, NodeQuiz, NodeSource, NodeStatus, NodeType,
} from '../types';
import {
  DEFAULT_KNOWLEDGE_MAP_ID, DEFAULT_KNOWLEDGE_MAP_NAME, isHexColor, isKnowledgeMapTheme, KNOWLEDGE_MAP_COLORS,
} from '../lib/knowledgeMaps';
import { uid } from '../lib/misc';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const STORAGE_LAYOUT_KEY = 'storage_layout';
export const STORAGE_LAYOUT_MULTI = 'multi-map-v1';
export const MIGRATION_REPORT_KEY = 'storage_migration_report';
export const MIGRATION_BACKUP_KEY = 'storage_migration_backup_path';
export const MIGRATION_AT_KEY = 'storage_migration_at';
export const PENDING_MOVE_KEY = 'pending_node_move';
const MAP_SCHEMA_VERSION = '3';

const NODE_TYPES: NodeType[] = ['concept', 'skill', 'fact', 'doubt'];
const NODE_STATUSES: NodeStatus[] = ['locked', 'available', 'learning', 'mastered', 'review'];

export interface StorageDirs { baseDir: string; mapsDir: string; trashDir: string; backupsDir: string; }
export interface BackupResult { backupDir: string; fileCount: number; }

export interface MultiMapMigrationReport {
  mapCount: number;
  nodeCount: number;
  quizCount: number;
  requiresLinks: number;
  relatedLinks: number;
  skippedCrossLinks: number;
  evidenceBefore: number;
  evidenceAfter: number;
  danglingRefs: string[];
  backupDir: string;
  cleanedLegacyRows: boolean;
  migratedAt: string;
}

export interface MigrationOutcome {
  layout: 'multi-map-v1' | 'legacy' | 'fresh';
  migrated: boolean;
  report?: MultiMapMigrationReport;
  backupDir?: string;
  error?: string;
}

export interface PendingNodeMove {
  opId: string; nodeId: string; fromMapId: string; toMapId: string;
  phase: 'intent' | 'target_written' | 'source_removed'; startedAt: string; nodeBackup: KnowledgeNode;
}

export interface MapFileDiagnostic {
  mapId: string; name: string; nodeCount: number; linkCount: number; quizCount: number; ok: boolean; error?: string;
}

const mapDbCache = new Map<string, Promise<Database>>();
let dirsReady = false;

export function isValidMapId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

function isoNow(): string { return new Date().toISOString(); }

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}
function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : value === null || value === undefined ? fallback : String(value);
}
function num(value: unknown, fallback: number): number {
  const n = Number(value); return Number.isFinite(n) ? n : fallback;
}
function arr(value: unknown): any[] { return Array.isArray(value) ? value : []; }

function mapDbUrl(mapId: string): string {
  if (!isValidMapId(mapId)) throw new Error(`无效的知识网 ID: ${mapId}`);
  return `sqlite:maps/${mapId}.db`;
}
function migratingDbUrl(mapId: string): string {
  if (!isValidMapId(mapId)) throw new Error(`无效的知识网 ID: ${mapId}`);
  return `sqlite:maps/${mapId}.db.migrating`;
}

export async function ensureStorageDirs(): Promise<StorageDirs> {
  const dirs = await invoke<StorageDirs>('ensure_storage_dirs');
  dirsReady = true;
  return dirs;
}
async function ensureDirsOnce(): Promise<void> { if (!dirsReady) await ensureStorageDirs(); }

export async function backupStorageSnapshot(tag: string): Promise<BackupResult> {
  await ensureDirsOnce();
  return invoke<BackupResult>('backup_storage_snapshot', { tag });
}
export async function finalizeMapFile(mapId: string): Promise<string> {
  return invoke<string>('finalize_map_file', { mapId });
}
export async function discardTempMapFile(mapId: string): Promise<void> {
  await invoke('discard_temp_map_file', { mapId });
}
export async function trashMapFile(mapId: string): Promise<string | null> {
  await checkpointAndCloseMapDb(mapId);
  return invoke<string | null>('trash_map_file', { mapId });
}

async function checkpointBestEffort(db: Database): Promise<void> {
  try { await db.execute('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* non-WAL or new DB */ }
}
export async function checkpointMainDb(mainDb: Database): Promise<void> { await checkpointBestEffort(mainDb); }

async function setMainSetting(mainDb: Database, key: string, value: string): Promise<void> {
  await mainDb.execute(
    'INSERT INTO settings(key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

async function ensureMapSchema(db: Database): Promise<void> {
  await db.execute('PRAGMA foreign_keys = ON;');
  await db.execute('PRAGMA busy_timeout = 5000;');
  await db.execute(`CREATE TABLE IF NOT EXISTS map_meta (
    key TEXT PRIMARY KEY, value TEXT NOT NULL
  );`);
  await db.execute(`CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    node_type TEXT NOT NULL,
    status TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    sources_json TEXT NOT NULL DEFAULT '[]',
    quizzes_json TEXT NOT NULL DEFAULT '[]',
    x REAL NOT NULL DEFAULT 100,
    y REAL NOT NULL DEFAULT 100,
    manual_unverified INTEGER NOT NULL DEFAULT 0,
    focus_min INTEGER NOT NULL DEFAULT 0,
    unlock_rule TEXT NOT NULL DEFAULT 'all',
    edge_notes_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`);
  // v1 map files did not have unlock_rule: add it idempotently (old nodes default to all).
  const nodeCols = await db.select<Array<{ name: string }>>('PRAGMA table_info(nodes)');
  if (!nodeCols.some(c => c.name === 'unlock_rule')) {
    await db.execute("ALTER TABLE nodes ADD COLUMN unlock_rule TEXT NOT NULL DEFAULT 'all';");
  }
  if (!nodeCols.some(c => c.name === 'edge_notes_json')) {
    await db.execute("ALTER TABLE nodes ADD COLUMN edge_notes_json TEXT NOT NULL DEFAULT '{}';");
  }
  await db.execute(`CREATE TABLE IF NOT EXISTS node_links (
    id TEXT PRIMARY KEY,
    from_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    to_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    relation TEXT NOT NULL CHECK(relation IN ('requires','related')),
    created_at TEXT NOT NULL,
    UNIQUE(from_id, to_id, relation)
  );`);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_node_links_from ON node_links(from_id, relation);');
  await db.execute('CREATE INDEX IF NOT EXISTS idx_node_links_to ON node_links(to_id, relation);');
}

export async function openMapDb(mapId: string): Promise<Database> {
  if (!isValidMapId(mapId)) throw new Error(`无效的知识网 ID: ${mapId}`);
  await ensureDirsOnce();
  const existing = mapDbCache.get(mapId);
  if (existing) return existing;
  const promise = (async () => {
    const db = await Database.load(mapDbUrl(mapId));
    await ensureMapSchema(db);
    return db;
  })();
  mapDbCache.set(mapId, promise);
  promise.catch(() => { if (mapDbCache.get(mapId) === promise) mapDbCache.delete(mapId); });
  return promise;
}

export async function checkpointAndCloseMapDb(mapId: string): Promise<void> {
  const pending = mapDbCache.get(mapId);
  if (!pending) return;
  mapDbCache.delete(mapId);
  try {
    const db = await pending;
    await checkpointBestEffort(db);
    // plugin-sql: close() without an argument closes ALL pools (including kno_os.db).
    await db.close(db.path);
  } catch { /* already closed */ }
}

export async function checkpointAndCloseAllMapDbs(): Promise<void> {
  const ids = Array.from(mapDbCache.keys());
  for (const id of ids) await checkpointAndCloseMapDb(id);
}

async function setMapMetaRow(db: Database, key: string, value: string): Promise<void> {
  await db.execute(
    'INSERT INTO map_meta(key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

export async function writeMapMetaToDb(db: Database, map: KnowledgeMap): Promise<void> {
  const now = isoNow();
  await setMapMetaRow(db, 'schema_version', MAP_SCHEMA_VERSION);
  await setMapMetaRow(db, 'id', map.id);
  await setMapMetaRow(db, 'name', map.name);
  await setMapMetaRow(db, 'color', map.color);
  await setMapMetaRow(db, 'theme', map.theme);
  await setMapMetaRow(db, 'created_at', map.createdAt ?? now);
  await setMapMetaRow(db, 'updated_at', now);
}

export async function updateMapMetaFile(map: KnowledgeMap): Promise<void> {
  const db = await openMapDb(map.id);
  await writeMapMetaToDb(db, map);
}

async function upsertMapNode(db: Database, node: KnowledgeNode, now: string): Promise<void> {
  await db.execute(`INSERT INTO nodes (
    id, title, node_type, status, summary, tags_json, sources_json, quizzes_json,
    x, y, manual_unverified, focus_min, unlock_rule, edge_notes_json, created_at, updated_at
  ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
  ON CONFLICT(id) DO UPDATE SET
    title = excluded.title, node_type = excluded.node_type, status = excluded.status,
    summary = excluded.summary, tags_json = excluded.tags_json, sources_json = excluded.sources_json,
    quizzes_json = excluded.quizzes_json, x = excluded.x, y = excluded.y,
    manual_unverified = excluded.manual_unverified, focus_min = excluded.focus_min,
    unlock_rule = excluded.unlock_rule, edge_notes_json = excluded.edge_notes_json, updated_at = excluded.updated_at`,
  [
    node.id, node.title, node.type, node.status, node.summary ?? '',
    JSON.stringify(node.tags ?? []), JSON.stringify(node.sources ?? []), JSON.stringify(node.quizzes ?? []),
    Number.isFinite(node.x) ? node.x : 100, Number.isFinite(node.y) ? node.y : 100,
    node.manualUnverified ? 1 : 0, Math.max(0, Math.round(node.focusMin ?? 0)),
    node.unlockRule === 'any' ? 'any' : 'all', JSON.stringify(node.edgeNotes ?? {}), now, now,
  ]);
}

export async function writeMapSnapshotToDb(db: Database, map: KnowledgeMap, mapNodes: KnowledgeNode[]): Promise<void> {
  const now = isoNow();
  await writeMapMetaToDb(db, map);
  const keepIds = new Set(mapNodes.map(n => n.id));
  for (const n of mapNodes) await upsertMapNode(db, n, now);

  const existingRows = await db.select<Array<{ id: string }>>('SELECT id FROM nodes');
  for (const row of existingRows) {
    if (!keepIds.has(row.id)) await db.execute('DELETE FROM nodes WHERE id = $1', [row.id]);
  }

  await db.execute('DELETE FROM node_links');
  for (const n of mapNodes) {
    for (const pid of Array.from(new Set(n.prereqs ?? []))) {
      if (pid === n.id || !keepIds.has(pid)) continue;
      await db.execute(
        `INSERT OR IGNORE INTO node_links(id, from_id, to_id, relation, created_at)
         VALUES ($1,$2,$3,'requires',$4)`, [uid('nl'), pid, n.id, now],
      );
    }
    for (const rid of Array.from(new Set(n.related ?? []))) {
      if (rid === n.id || !keepIds.has(rid)) continue;
      await db.execute(
        `INSERT OR IGNORE INTO node_links(id, from_id, to_id, relation, created_at)
         VALUES ($1,$2,$3,'related',$4)`, [uid('nl'), n.id, rid, now],
      );
    }
  }
}

export async function saveSingleMapToDisk(map: KnowledgeMap, mapNodes: KnowledgeNode[]): Promise<void> {
  const db = await openMapDb(map.id);
  await writeMapSnapshotToDb(db, map, mapNodes);
}

export async function readMapContentsFromDb(db: Database, mapId: string): Promise<{
  meta: Record<string, string>; nodes: KnowledgeNode[]; linkCount: number; quizCount: number;
}> {
  const [metaRows, nodeRows, linkRows] = await Promise.all([
    db.select<Array<{ key: string; value: string }>>('SELECT key, value FROM map_meta'),
    db.select<any[]>('SELECT * FROM nodes ORDER BY rowid ASC'),
    db.select<Array<{ from_id: string; to_id: string; relation: string }>>('SELECT from_id, to_id, relation FROM node_links ORDER BY rowid ASC'),
  ]);
  const meta: Record<string, string> = {};
  for (const row of metaRows) meta[row.key] = row.value;

  const prereqMap = new Map<string, Set<string>>();
  const relatedMap = new Map<string, Set<string>>();
  const addTo = (bucket: Map<string, Set<string>>, key: string, val: string) => {
    let set = bucket.get(key); if (!set) { set = new Set(); bucket.set(key, set); } set.add(val);
  };
  for (const l of linkRows) {
    if (l.relation === 'requires') addTo(prereqMap, l.to_id, l.from_id);
    else if (l.relation === 'related') { addTo(relatedMap, l.from_id, l.to_id); addTo(relatedMap, l.to_id, l.from_id); }
  }

  let quizCount = 0;
  const nodes: KnowledgeNode[] = nodeRows.map(r => {
    const id = str(r.id);
    const quizzes = arr(parseJson<NodeQuiz[]>(r.quizzes_json, []));
    quizCount += quizzes.length;
    const sources = arr(parseJson<any[]>(r.sources_json, [])).map((s: any): NodeSource =>
      typeof s === 'string' ? { title: s } : { title: str(s?.title), ref: str(s?.ref) });
    return {
      id, mapId, title: str(r.title),
      type: NODE_TYPES.includes(r.node_type) ? r.node_type : 'concept',
      status: NODE_STATUSES.includes(r.status) ? r.status : 'locked',
      summary: str(r.summary), tags: arr(parseJson<string[]>(r.tags_json, [])).map(String),
      prereqs: Array.from(prereqMap.get(id) ?? []), related: Array.from(relatedMap.get(id) ?? []), sources,
      x: num(r.x, 100), y: num(r.y, 100), manualUnverified: Boolean(r.manual_unverified),
      quizzes, focusMin: Math.max(0, Math.round(num(r.focus_min, 0))),
      unlockRule: r.unlock_rule === 'any' ? 'any' : 'all',
      edgeNotes: parseJson<Record<string, string>>(r.edge_notes_json, {}),
    };
  });
  return { meta, nodes, linkCount: linkRows.length, quizCount };
}

export async function readAllMapsFromDisk(maps: KnowledgeMap[]): Promise<{
  nodes: KnowledgeNode[]; failedMaps: Array<{ mapId: string; name: string; error: string }>;
}> {
  const merged: KnowledgeNode[] = [];
  const failedMaps: Array<{ mapId: string; name: string; error: string }> = [];
  for (const map of maps) {
    try {
      const db = await openMapDb(map.id);
      const res = await readMapContentsFromDb(db, map.id);
      merged.push(...res.nodes);
    } catch (e) {
      failedMaps.push({ mapId: map.id, name: map.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { nodes: merged, failedMaps };
}

export function recomputeMapUnlocks(nodes: KnowledgeNode[]): KnowledgeNode[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  return nodes.map(n => {
    if (n.status !== 'locked') return n;
    if (!n.prereqs.length) return { ...n, status: 'available' as NodeStatus };
    if (n.prereqs.every(pid => byId.get(pid)?.status === 'mastered')) return { ...n, status: 'available' as NodeStatus };
    return n;
  });
}

function normalizeMapsList(raw: unknown): KnowledgeMap[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>(); const out: KnowledgeMap[] = [];
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const rec = m as Record<string, any>;
    const id = str(rec.id).trim(); const name = str(rec.name).trim().slice(0, 40);
    if (!id || !isValidMapId(id) || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id, name, color: isHexColor(rec.color) ? rec.color : KNOWLEDGE_MAP_COLORS[0],
      theme: isKnowledgeMapTheme(rec.theme) ? rec.theme : 'inherit',
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
    });
  }
  if (!out.length) out.push({ id: DEFAULT_KNOWLEDGE_MAP_ID, name: DEFAULT_KNOWLEDGE_MAP_NAME, color: KNOWLEDGE_MAP_COLORS[0], theme: 'inherit' });
  return out;
}

export async function replaceAllMapFiles(
  maps: KnowledgeMap[], allNodes: KnowledgeNode[], previousMapIds: string[] = [],
): Promise<void> {
  await ensureDirsOnce();
  await checkpointAndCloseAllMapDbs();
  const nextIds = new Set(maps.map(m => m.id)); const writtenIds: string[] = [];
  try {
    for (const map of maps) {
      const tempDb = await Database.load(migratingDbUrl(map.id));
      try {
        await ensureMapSchema(tempDb);
        const mapNodes = allNodes.filter(n => (n.mapId ?? maps[0].id) === map.id);
        await writeMapSnapshotToDb(tempDb, map, mapNodes);
        await checkpointBestEffort(tempDb);
      } finally { await tempDb.close(tempDb.path); }
      writtenIds.push(map.id);
    }
    let verifiedCount = 0;
    for (const map of maps) {
      const verifyDb = await Database.load(migratingDbUrl(map.id));
      try {
        await ensureMapSchema(verifyDb);
        const expected = allNodes.filter(n => (n.mapId ?? maps[0].id) === map.id);
        const res = await readMapContentsFromDb(verifyDb, map.id);
        if (res.nodes.length !== expected.length) throw new Error(`知识网「${map.name}」核对失败：应有 ${expected.length} 个节点，实际读回 ${res.nodes.length}`);
        verifiedCount += res.nodes.length;
      } finally { await verifyDb.close(verifyDb.path); }
    }
    if (verifiedCount !== allNodes.length) throw new Error(`全部知识网节点总数核对失败：应有 ${allNodes.length}，实际 ${verifiedCount}`);
    for (const oldId of previousMapIds) if (!nextIds.has(oldId) && isValidMapId(oldId)) await trashMapFile(oldId);
    for (const map of maps) await finalizeMapFile(map.id);
  } catch (e) {
    for (const id of writtenIds) await discardTempMapFile(id).catch(() => {});
    throw e;
  }
}

export async function migrateLegacySingleDbIfNeeded(mainDb: Database): Promise<MigrationOutcome> {
  const settingRows = await mainDb.select<Array<{ key: string; value: string }>>('SELECT key, value FROM settings');
  const settings = new Map(settingRows.map(r => [r.key, r.value]));
  if (settings.get(STORAGE_LAYOUT_KEY) === STORAGE_LAYOUT_MULTI) return { layout: 'multi-map-v1', migrated: false };
  if (settings.get('initialized') !== '1') return { layout: 'fresh', migrated: false };

  await ensureDirsOnce();
  await checkpointBestEffort(mainDb);
  let backupDir = '';
  try { backupDir = (await backupStorageSnapshot('pre-multi-map')).backupDir; }
  catch (e) { return { layout: 'legacy', migrated: false, error: `迁移前备份旧数据库失败，已保持旧库不动：${e instanceof Error ? e.message : String(e)}` }; }

  const maps = normalizeMapsList(parseJson(settings.get('knowledgeMaps'), []));
  const mapIds = new Set(maps.map(m => m.id));
  const fallbackMapId = maps[0].id;
  const savedActiveMapId = settings.get('activeMapId') ?? '';
  const activeMapId = mapIds.has(savedActiveMapId) ? savedActiveMapId : fallbackMapId;

  const [nodeRows, legacyLinkRows, evidenceBeforeRows, excerptRows, taskRows] = await Promise.all([
    mainDb.select<any[]>("SELECT * FROM items WHERE type = 'node' AND deleted_at IS NULL ORDER BY rowid ASC"),
    mainDb.select<Array<{ from_id: string; to_id: string; relation: string }>>("SELECT from_id, to_id, relation FROM links WHERE relation IN ('requires','related')"),
    mainDb.select<Array<{ n: number }>>("SELECT COUNT(*) AS n FROM links WHERE relation = 'evidence'"),
    mainDb.select<Array<{ id: string; meta_json: string }>>("SELECT id, meta_json FROM items WHERE type = 'excerpt' AND deleted_at IS NULL"),
    mainDb.select<Array<{ id: string; meta_json: string }>>("SELECT id, meta_json FROM items WHERE type = 'task' AND deleted_at IS NULL"),
  ]);
  const evidenceBefore = Number(evidenceBeforeRows[0]?.n ?? 0);
  const legacyNodes: KnowledgeNode[] = nodeRows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    const rawMapId = str(m.mapId).trim();
    return {
      id: str(r.id), mapId: mapIds.has(rawMapId) ? rawMapId : fallbackMapId,
      title: str(r.title), type: NODE_TYPES.includes(m.nodeType) ? m.nodeType : 'concept',
      status: NODE_STATUSES.includes(m.status) ? m.status : 'locked', summary: str(r.body),
      tags: arr(m.tags).map(String), prereqs: arr(m.prereqs).map(String), related: arr(m.related).map(String),
      sources: arr(m.sources).map((s: any) => typeof s === 'string' ? { title: s } : { title: str(s?.title), ref: str(s?.ref) }),
      x: num(m.x, 100), y: num(m.y, 100), manualUnverified: Boolean(m.manualUnverified),
      quizzes: arr(m.quizzes), focusMin: Math.max(0, Math.round(num(m.focusMin, 0))),
    };
  });
  const legacyNodeMap = new Map(legacyNodes.map(n => [n.id, n]));
  const legacyQuizCount = legacyNodes.reduce((sum, n) => sum + (n.quizzes?.length ?? 0), 0);
  let skippedCrossLinks = 0;
  for (const l of legacyLinkRows) {
    const a = legacyNodeMap.get(l.from_id); const b = legacyNodeMap.get(l.to_id);
    if (a && b && a.mapId !== b.mapId) skippedCrossLinks++;
  }
  let expectedRequires = 0; let expectedRelated = 0;
  for (const n of legacyNodes) {
    const sameMap = (id: string) => { const other = legacyNodeMap.get(id); return !!other && other.id !== n.id && other.mapId === n.mapId; };
    expectedRequires += Array.from(new Set(n.prereqs)).filter(sameMap).length;
    expectedRelated += Array.from(new Set(n.related)).filter(sameMap).length;
  }
  const evidenceLinks = await mainDb.select<Array<{ from_id: string; to_id: string }>>("SELECT from_id, to_id FROM links WHERE relation = 'evidence'");
  const preExistingDangling = new Set<string>(); const validRefsToCheck: string[] = [];
  const checkRef = (kind: string, id: string, nodeId: string) => {
    if (!nodeId) return;
    if (legacyNodeMap.has(nodeId)) validRefsToCheck.push(nodeId); else preExistingDangling.add(`${kind}:${id}->${nodeId}`);
  };
  for (const ex of excerptRows) checkRef('excerpt', ex.id, str(parseJson<any>(ex.meta_json, {}).nodeId));
  for (const t of taskRows) checkRef('task', t.id, str(parseJson<any>(t.meta_json, {}).nodeId));
  for (const ev of evidenceLinks) checkRef('evidence', ev.from_id, ev.to_id);

  await checkpointAndCloseAllMapDbs();
  const tempWritten: string[] = [];
  try {
    for (const map of maps) {
      const tempDb = await Database.load(migratingDbUrl(map.id));
      try {
        await ensureMapSchema(tempDb);
        await writeMapSnapshotToDb(tempDb, map, legacyNodes.filter(n => n.mapId === map.id));
        await checkpointBestEffort(tempDb);
      } finally { await tempDb.close(tempDb.path); }
      tempWritten.push(map.id);
    }
    const verifiedIds = new Set<string>();
    let verifiedQuizCount = 0; let verifiedRequires = 0; let verifiedRelated = 0;
    for (const map of maps) {
      const verifyDb = await Database.load(migratingDbUrl(map.id));
      try {
        await ensureMapSchema(verifyDb);
        const res = await readMapContentsFromDb(verifyDb, map.id);
        const expectedNodes = legacyNodes.filter(n => n.mapId === map.id);
        if (res.nodes.length !== expectedNodes.length) throw new Error(`「${map.name}」节点数量不一致（旧 ${expectedNodes.length}，新 ${res.nodes.length}）`);
        for (const n of res.nodes) {
          if (verifiedIds.has(n.id)) throw new Error(`检测到重复节点 ID: ${n.id}`);
          verifiedIds.add(n.id);
        }
        verifiedQuizCount += res.quizCount;
        const reqRows = await verifyDb.select<Array<{ n: number }>>("SELECT COUNT(*) AS n FROM node_links WHERE relation = 'requires'");
        const relRows = await verifyDb.select<Array<{ n: number }>>("SELECT COUNT(*) AS n FROM node_links WHERE relation = 'related'");
        verifiedRequires += Number(reqRows[0]?.n ?? 0); verifiedRelated += Number(relRows[0]?.n ?? 0);
      } finally { await verifyDb.close(verifyDb.path); }
    }
    if (verifiedIds.size !== legacyNodes.length) throw new Error(`总节点数不一致（旧 ${legacyNodes.length}，新 ${verifiedIds.size}）`);
    for (const oldNode of legacyNodes) if (!verifiedIds.has(oldNode.id)) throw new Error(`节点缺失: ${oldNode.id} (${oldNode.title})`);
    if (verifiedQuizCount !== legacyQuizCount) throw new Error(`自测题总数不一致（旧 ${legacyQuizCount}，新 ${verifiedQuizCount}）`);
    if (verifiedRequires !== expectedRequires) throw new Error(`前置连线数量不一致（旧 ${expectedRequires}，新 ${verifiedRequires}）`);
    if (verifiedRelated !== expectedRelated) throw new Error(`相关连线数量不一致（旧 ${expectedRelated}，新 ${verifiedRelated}）`);
    for (const refId of validRefsToCheck) if (!verifiedIds.has(refId)) throw new Error(`共享引用核对失败，目标节点缺失: ${refId}`);

    for (const map of maps) await finalizeMapFile(map.id);
    await mainDb.execute("DELETE FROM links WHERE relation IN ('requires','related')");
    await mainDb.execute("DELETE FROM items WHERE type = 'node' AND deleted_at IS NULL");
    const evidenceAfterRows = await mainDb.select<Array<{ n: number }>>("SELECT COUNT(*) AS n FROM links WHERE relation = 'evidence'");
    const evidenceAfter = Number(evidenceAfterRows[0]?.n ?? 0);
    if (evidenceAfter !== evidenceBefore) throw new Error(`清理旧节点后 evidence 数量发生变化（前 ${evidenceBefore}，后 ${evidenceAfter}）！请用备份 ${backupDir} 恢复`);

    const migratedAt = isoNow();
    const report: MultiMapMigrationReport = {
      mapCount: maps.length, nodeCount: verifiedIds.size, quizCount: verifiedQuizCount,
      requiresLinks: verifiedRequires, relatedLinks: verifiedRelated, skippedCrossLinks,
      evidenceBefore, evidenceAfter, danglingRefs: Array.from(preExistingDangling),
      backupDir, cleanedLegacyRows: true, migratedAt,
    };
    await setMainSetting(mainDb, 'knowledgeMaps', JSON.stringify(maps));
    await setMainSetting(mainDb, 'activeMapId', activeMapId);
    await setMainSetting(mainDb, MIGRATION_BACKUP_KEY, backupDir);
    await setMainSetting(mainDb, MIGRATION_AT_KEY, migratedAt);
    await setMainSetting(mainDb, MIGRATION_REPORT_KEY, JSON.stringify(report));
    await setMainSetting(mainDb, STORAGE_LAYOUT_KEY, STORAGE_LAYOUT_MULTI);
    await checkpointBestEffort(mainDb);
    return { layout: 'multi-map-v1', migrated: true, report, backupDir };
  } catch (e) {
    for (const id of tempWritten) await discardTempMapFile(id).catch(() => {});
    return { layout: 'legacy', migrated: false, backupDir, error: `知识网独立文件迁移失败，已退回旧库（备份位于 ${backupDir}）：${e instanceof Error ? e.message : String(e)}` };
  }
}

async function writePendingMove(mainDb: Database, journal: PendingNodeMove): Promise<void> {
  await setMainSetting(mainDb, PENDING_MOVE_KEY, JSON.stringify(journal));
}
async function clearPendingMove(mainDb: Database): Promise<void> {
  await mainDb.execute('DELETE FROM settings WHERE key = $1', [PENDING_MOVE_KEY]);
}

async function removeNodeAndCleanupMap(mapId: string, nodeId: string): Promise<{ removed: boolean }> {
  const db = await openMapDb(mapId);
  const { nodes } = await readMapContentsFromDb(db, mapId);
  if (!nodes.some(n => n.id === nodeId)) return { removed: false };
  const cleaned = recomputeMapUnlocks(nodes.filter(n => n.id !== nodeId).map(n => ({
    ...n, prereqs: n.prereqs.filter(p => p !== nodeId), related: n.related.filter(r => r !== nodeId),
  })));
  const now = isoNow();
  await db.execute('DELETE FROM node_links WHERE from_id = $1 OR to_id = $1', [nodeId]);
  await db.execute('DELETE FROM nodes WHERE id = $1', [nodeId]);
  for (const n of cleaned) await db.execute('UPDATE nodes SET status = $2, updated_at = $3 WHERE id = $1', [n.id, n.status, now]);
  await checkpointBestEffort(db);
  return { removed: true };
}

export async function moveNodeToMapOnDisk(params: {
  mainDb: Database; node: KnowledgeNode; fromMap: KnowledgeMap; toMap: KnowledgeMap;
}): Promise<void> {
  const { mainDb, node, fromMap, toMap } = params;
  if (fromMap.id === toMap.id) throw new Error('节点已经在这张知识网里');
  const targetDb = await openMapDb(toMap.id);
  const dup = await targetDb.select<Array<{ id: string }>>('SELECT id FROM nodes WHERE id = $1 LIMIT 1', [node.id]);
  if (dup.length) throw new Error(`目标知识网「${toMap.name}」已存在相同节点 ID，已中止移动`);
  const journal: PendingNodeMove = {
    opId: uid('mv'), nodeId: node.id, fromMapId: fromMap.id, toMapId: toMap.id,
    phase: 'intent', startedAt: isoNow(), nodeBackup: { ...node, mapId: fromMap.id },
  };
  await writePendingMove(mainDb, journal);
  const movedNode: KnowledgeNode = { ...node, mapId: toMap.id, prereqs: [], related: [] };
  try {
    await writeMapMetaToDb(targetDb, toMap);
    await upsertMapNode(targetDb, movedNode, isoNow());
    await checkpointBestEffort(targetDb);
  } catch (e) {
    await clearPendingMove(mainDb);
    throw new Error(`写入目标知识网失败，原网未改动：${e instanceof Error ? e.message : String(e)}`);
  }
  journal.phase = 'target_written';
  await writePendingMove(mainDb, journal);
  try { await removeNodeAndCleanupMap(fromMap.id, node.id); }
  catch (e) {
    try {
      await targetDb.execute('DELETE FROM nodes WHERE id = $1', [node.id]);
      await checkpointBestEffort(targetDb);
    } catch {
      throw new Error(`清理旧网失败且回滚未完成，下次启动会自动恢复：${e instanceof Error ? e.message : String(e)}`);
    }
    await clearPendingMove(mainDb);
    throw new Error(`清理旧知识网失败，已自动回滚：${e instanceof Error ? e.message : String(e)}`);
  }
  journal.phase = 'source_removed';
  await writePendingMove(mainDb, journal);
  await clearPendingMove(mainDb);
}

export async function recoverPendingNodeMove(mainDb: Database): Promise<string | null> {
  const rows = await mainDb.select<Array<{ value: string }>>('SELECT value FROM settings WHERE key = $1 LIMIT 1', [PENDING_MOVE_KEY]);
  if (!rows[0]?.value) return null;
  const journal = parseJson<PendingNodeMove | null>(rows[0].value, null);
  if (!journal || !journal.nodeId || !isValidMapId(journal.fromMapId) || !isValidMapId(journal.toMapId)) {
    await clearPendingMove(mainDb); return null;
  }
  const fromDb = await openMapDb(journal.fromMapId); const toDb = await openMapDb(journal.toMapId);
  const [inFrom, inTo] = await Promise.all([
    fromDb.select<Array<{ id: string }>>('SELECT id FROM nodes WHERE id = $1 LIMIT 1', [journal.nodeId]),
    toDb.select<Array<{ id: string }>>('SELECT id FROM nodes WHERE id = $1 LIMIT 1', [journal.nodeId]),
  ]);
  const hasFrom = inFrom.length > 0; const hasTo = inTo.length > 0; let notice = '';
  if (hasFrom && hasTo) {
    if (journal.phase === 'intent') {
      await toDb.execute('DELETE FROM nodes WHERE id = $1', [journal.nodeId]);
      await checkpointBestEffort(toDb);
      notice = `已自动回滚上次未完成的节点移动：「${journal.nodeBackup?.title ?? journal.nodeId}」保留在原知识网`;
    } else {
      await removeNodeAndCleanupMap(journal.fromMapId, journal.nodeId);
      notice = `已自动补完上次未完成的节点移动：「${journal.nodeBackup?.title ?? journal.nodeId}」`;
    }
  } else if (!hasFrom && !hasTo && journal.nodeBackup) {
    const restored: KnowledgeNode = { ...journal.nodeBackup, mapId: journal.fromMapId, prereqs: [], related: [] };
    await upsertMapNode(fromDb, restored, isoNow());
    await checkpointBestEffort(fromDb);
    notice = `已从恢复日志找回上次中断时丢失的节点：「${restored.title}」`;
  }
  await clearPendingMove(mainDb);
  return notice || null;
}

export async function diagnoseMapFiles(maps: KnowledgeMap[]): Promise<MapFileDiagnostic[]> {
  const out: MapFileDiagnostic[] = [];
  for (const map of maps) {
    try {
      const db = await openMapDb(map.id);
      const res = await readMapContentsFromDb(db, map.id);
      out.push({ mapId: map.id, name: map.name, nodeCount: res.nodes.length, linkCount: res.linkCount, quizCount: res.quizCount, ok: true });
    } catch (e) {
      out.push({ mapId: map.id, name: map.name, nodeCount: 0, linkCount: 0, quizCount: 0, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
