/**
 * Shared read-only multi-map SQLite loader for mcp-server/index.mjs and local-api.mjs.
 * Opens each maps/<id>.db with PRAGMA query_only = ON and closes it immediately after reading,
 * so Windows never locks a map file when the desktop app moves an empty map to maps-trash/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const STORAGE_LAYOUT_KEY = 'storage_layout';
export const STORAGE_LAYOUT_MULTI = 'multi-map-v1';
const MAP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidMapId(id) {
  return typeof id === 'string' && MAP_ID_RE.test(id);
}

export function isValidDateStr(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function escapeLike(s) {
  return String(s).replace(/[!%_]/g, m => `!${m}`);
}

export function parseJson(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function readSetting(mainDb, key) {
  const row = mainDb.prepare('SELECT value FROM settings WHERE key = ? LIMIT 1').get(key);
  return row ? String(row.value) : null;
}

export function getStorageLayout(mainDb) {
  return readSetting(mainDb, STORAGE_LAYOUT_KEY) === STORAGE_LAYOUT_MULTI ? 'multi-map-v1' : 'legacy';
}

export function getMapsRegistry(mainDb) {
  const raw = readSetting(mainDb, 'knowledgeMaps');
  const parsed = parseJson(raw, []);
  const out = [];
  const seen = new Set();
  if (Array.isArray(parsed)) {
    for (const m of parsed) {
      if (!m || typeof m !== 'object') continue;
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      const name = typeof m.name === 'string' ? m.name.trim() : '';
      if (!isValidMapId(id) || !name || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        name,
        color: typeof m.color === 'string' ? m.color : '#C83226',
        theme: typeof m.theme === 'string' ? m.theme : 'inherit',
      });
    }
  }
  if (!out.length) {
    out.push({ id: 'map_default', name: '我的知识网', color: '#C83226', theme: 'inherit' });
  }
  return out;
}

function mapFilePath(dbPath, mapId) {
  return path.join(path.dirname(dbPath), 'maps', `${mapId}.db`);
}

function readOneMapFile(filePath, mapInfo) {
  const mapDb = new DatabaseSync(filePath);
  try {
    mapDb.exec('PRAGMA busy_timeout = 5000;');
    mapDb.exec('PRAGMA query_only = ON;');

    const nodeRows = mapDb.prepare('SELECT * FROM nodes ORDER BY rowid ASC').all();
    const linkRows = mapDb.prepare('SELECT from_id, to_id, relation FROM node_links ORDER BY rowid ASC').all();

    const prereqMap = new Map();
    const relatedMap = new Map();
    const add = (bucket, k, v) => {
      let s = bucket.get(k);
      if (!s) {
        s = new Set();
        bucket.set(k, s);
      }
      s.add(v);
    };
    for (const l of linkRows) {
      if (l.relation === 'requires') add(prereqMap, l.to_id, l.from_id);
      else if (l.relation === 'related') {
        add(relatedMap, l.from_id, l.to_id);
        add(relatedMap, l.to_id, l.from_id);
      }
    }

    return nodeRows.map(r => {
      const id = String(r.id);
      const tags = parseJson(r.tags_json, []);
      const quizzes = parseJson(r.quizzes_json, []);
      return {
        id,
        mapId: mapInfo.id,
        mapName: mapInfo.name,
        mapColor: mapInfo.color,
        title: String(r.title || ''),
        type: String(r.node_type || 'concept'),
        status: String(r.status || 'locked'),
        summary: String(r.summary || ''),
        manualUnverified: Boolean(r.manual_unverified),
        tags: Array.isArray(tags) ? tags : [],
        prereqs: Array.from(prereqMap.get(id) || []),
        related: Array.from(relatedMap.get(id) || []),
        unlockRule: r.unlock_rule === 'any' ? 'any' : 'all',
        edgeNotes: parseJson(r.edge_notes_json, {}),
        quizzes: Array.isArray(quizzes) ? quizzes.filter(q => q && typeof q === 'object') : [],
        updated_at: String(r.updated_at || ''),
      };
    });
  } finally {
    try {
      mapDb.close();
    } catch {
      /* ignore close errors */
    }
  }
}

export function listAllNodes(mainDb, dbPath) {
  const layout = getStorageLayout(mainDb);
  const maps = getMapsRegistry(mainDb);
  const failedMaps = [];

  if (layout !== 'multi-map-v1') {
    const rows = mainDb.prepare(
      "SELECT id, title, body, meta_json, updated_at FROM items WHERE type = 'node' AND deleted_at IS NULL ORDER BY rowid ASC",
    ).all();
    const mapById = new Map(maps.map(m => [m.id, m]));
    const nodes = rows.map(r => {
      const m = parseJson(r.meta_json, {});
      const info = mapById.get(String(m.mapId || '')) || maps[0];
      return {
        id: String(r.id),
        mapId: info.id,
        mapName: info.name,
        mapColor: info.color,
        title: String(r.title || ''),
        type: String(m.nodeType || 'concept'),
        status: String(m.status || 'locked'),
        summary: String(r.body || ''),
        manualUnverified: Boolean(m.manualUnverified),
        tags: Array.isArray(m.tags) ? m.tags : [],
        prereqs: Array.isArray(m.prereqs) ? m.prereqs.map(String) : [],
        related: Array.isArray(m.related) ? m.related.map(String) : [],
        unlockRule: m.unlockRule === 'any' ? 'any' : 'all',
        edgeNotes: m.edgeNotes && typeof m.edgeNotes === 'object' ? m.edgeNotes : {},
        quizzes: Array.isArray(m.quizzes) ? m.quizzes.filter(q => q && typeof q === 'object') : [],
        updated_at: String(r.updated_at || ''),
      };
    });
    return { layout, maps, nodes, failedMaps };
  }

  const nodes = [];
  for (const mapInfo of maps) {
    const file = mapFilePath(dbPath, mapInfo.id);
    if (!fs.existsSync(file)) {
      failedMaps.push({ mapId: mapInfo.id, name: mapInfo.name, error: `缺少文件 maps/${mapInfo.id}.db` });
      continue;
    }
    try {
      nodes.push(...readOneMapFile(file, mapInfo));
    } catch (e) {
      failedMaps.push({ mapId: mapInfo.id, name: mapInfo.name, error: String(e?.message || e) });
    }
  }
  return { layout, maps, nodes, failedMaps };
}

export function searchKnowledgeAndNodes(mainDb, dbPath, query, limit = 20, snippetLen = 240) {
  const layout = getStorageLayout(mainDb);
  const like = `%${escapeLike(query)}%`;
  const needle = String(query).toLowerCase();

  const itemSql = layout === 'multi-map-v1'
    ? `SELECT id, type, title, substr(body, 1, ?) AS snippet, locator, updated_at
       FROM items
       WHERE deleted_at IS NULL AND type <> 'node' AND (title LIKE ? ESCAPE '!' OR body LIKE ? ESCAPE '!')
       ORDER BY updated_at DESC, rowid DESC LIMIT ?`
    : `SELECT id, type, title, substr(body, 1, ?) AS snippet, locator, updated_at
       FROM items
       WHERE deleted_at IS NULL AND (title LIKE ? ESCAPE '!' OR body LIKE ? ESCAPE '!')
       ORDER BY updated_at DESC, rowid DESC LIMIT ?`;

  const itemHits = mainDb.prepare(itemSql).all(snippetLen, like, like, limit);

  let nodeHits = [];
  let failedMaps = [];
  if (layout === 'multi-map-v1') {
    const loaded = listAllNodes(mainDb, dbPath);
    failedMaps = loaded.failedMaps;
    nodeHits = loaded.nodes
      .filter(n => {
        const haystack = `${n.title}\n${n.summary}\n${n.tags.join(' ')}\n${n.mapName}`.toLowerCase();
        return haystack.includes(needle);
      })
      .map(n => ({
        id: n.id,
        type: 'node',
        title: n.title,
        snippet: n.summary.slice(0, snippetLen),
        locator: '',
        updated_at: n.updated_at,
        mapId: n.mapId,
        mapName: n.mapName,
      }));
  }

  const hits = [...nodeHits, ...itemHits]
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
    .slice(0, limit);

  return { layout, hits, failedMaps };
}

export function findNodeByKey(mainDb, dbPath, key) {
  const { layout, nodes, failedMaps } = listAllNodes(mainDb, dbPath);
  const lower = String(key).toLowerCase();
  const node = nodes.find(n => n.id === key)
    || nodes.find(n => n.title.toLowerCase() === lower)
    || null;
  if (!node) return { layout, node: null, prereqTitles: [], failedMaps };
  const mapNodes = new Map(nodes.filter(n => n.mapId === node.mapId).map(n => [n.id, n]));
  const prereqTitles = node.prereqs.map(id => ({
    id,
    title: mapNodes.get(id)?.title || id,
  }));
  return { layout, node, prereqTitles, failedMaps };
}
