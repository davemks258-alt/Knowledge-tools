#!/usr/bin/env node
/**
 * KNO-OS local HTTP inbox API for the phone PWA and browser extension.
 * Uses Node's built-in node:sqlite + node:http (Node 22.13+/24), zero native deps.
 *
 * Defaults: 127.0.0.1:4177, no token needed (loopback only).
 * Phone LAN use: set KNO_HOST=0.0.0.0 and a strong KNO_API_TOKEN.
 * For safety this server REFUSES to bind a non-loopback address without a token
 * unless KNO_ALLOW_INSECURE_LAN=1 is explicitly set.
 *
 * Endpoints:
 *   GET  /api/health                 -> { ok, service, version, db }
 *   GET  /api/search?q=关键词        -> { query, hits } (parameterized LIKE, max 20)
 *   POST /api/inbox                  -> add a note or dialogue_card (optional id for idempotent retries)
 *   OPTIONS *                        -> CORS preflight
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const VERSION = '0.8.1';
const PORT = Number(process.env.KNO_PORT || 4177);
const HOST = process.env.KNO_HOST || '127.0.0.1';
const TOKEN = process.env.KNO_API_TOKEN || '';
const ALLOW_INSECURE_LAN = process.env.KNO_ALLOW_INSECURE_LAN === '1';
const MAX_BODY_BYTES = 1_000_000;
const MAX_TEXT_CHARS = 200_000;
const DB_PATH = process.env.KNO_DB_PATH
  || path.join(process.env.APPDATA || path.join(os.homedir(), '.local/share'), 'com.knoos.desktop', 'kno_os.db');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error('[kno-api] KNO_PORT 无效（应为 1-65535 的整数）');
  process.exit(1);
}
if (!LOOPBACK_HOSTS.has(HOST) && !TOKEN && !ALLOW_INSECURE_LAN) {
  console.error('[kno-api] 拒绝在没有访问令牌的情况下监听局域网地址。\n请设置 KNO_API_TOKEN=<一串足够长的随机字符> 再启动；如确需无令牌开放，请显式设置 KNO_ALLOW_INSECURE_LAN=1（不推荐）。');
  process.exit(1);
}
if (!fs.existsSync(DB_PATH)) {
  console.error(`[kno-api] 找不到知工数据库：${DB_PATH}\n请先启动一次 KNO-OS 桌面版，或用 KNO_DB_PATH 指定数据库文件。`);
  process.exit(1);
}

let db;
try {
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 5000;');
} catch (e) {
  console.error(`[kno-api] 无法打开数据库 ${DB_PATH}：${e?.message || e}`);
  process.exit(1);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function localDateStr(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function escapeLike(s) {
  return String(s).replace(/[!%_]/g, m => `!${m}`);
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Private-Network': 'true',
  'Cache-Control': 'no-store',
};

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function preflight(res) {
  res.writeHead(204, CORS_HEADERS);
  res.end();
}

function authorized(req) {
  if (!TOKEN) return true;
  const actual = Buffer.from(String(req.headers.authorization || ''));
  const expected = Buffer.from(`Bearer ${TOKEN}`);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '');
    if (!contentType.toLowerCase().includes('application/json')) {
      req.resume();
      reject(new HttpError(415, 'Content-Type 必须是 application/json'));
      return;
    }
    let settled = false;
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        settled = true;
        reject(new HttpError(413, '请求体太大（上限 1 MB）'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed);
      } catch {
        reject(new HttpError(400, '请求体不是有效的 JSON'));
      }
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

/** Parse "我：...\n\nAI：..." text into structured turns for dialogue_card (same rules as the app). */
function parseTurnsFromBody(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const turns = [];
  let cur = null;
  const userRe = /^(我|用户|user|you|q|提问)\s*[:：]\s*(.*)$/i;
  const aiRe = /^(ai|assistant|chatgpt|gemini|claude|deepseek|a|回答)\s*[:：]\s*(.*)$/i;
  for (const line of lines) {
    const mu = line.match(userRe);
    const ma = line.match(aiRe);
    if (mu) { cur = { role: 'user', text: mu[2] }; turns.push(cur); }
    else if (ma) { cur = { role: 'ai', text: ma[2] }; turns.push(cur); }
    else if (cur) cur.text += (cur.text ? '\n' : '') + line;
    else if (line.trim()) { cur = { role: 'ai', text: line }; turns.push(cur); }
  }
  return turns.map(t => ({ role: t.role, text: t.text.trim() })).filter(t => t.text.length > 0);
}

function makeId(type) {
  const prefix = type === 'dialogue_card' ? 'ac' : 'nt';
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

const ID_RE = /^(nt|ac)_[A-Za-z0-9_-]{6,64}$/;

function normalizeInboxPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new HttpError(400, '请求体必须是 JSON 对象');
  const rawType = payload.type === undefined || payload.type === null || payload.type === '' ? 'note' : payload.type;
  if (rawType !== 'note' && rawType !== 'dialogue_card') throw new HttpError(400, 'type 只能是 note 或 dialogue_card');
  const type = rawType;
  const now = new Date();
  const nowIso = now.toISOString();
  const date = localDateStr(now);

  let body = cleanText(payload.body ?? payload.text);
  let turns = [];
  if (type === 'dialogue_card') {
    if (Array.isArray(payload.turns)) {
      if (payload.turns.length > 300) throw new HttpError(400, 'turns 最多 300 轮');
      turns = payload.turns.map((t, i) => {
        if (!t || typeof t !== 'object') throw new HttpError(400, `turns[${i}] 必须是对象`);
        const text = cleanText(t.text);
        if (!text) throw new HttpError(400, `turns[${i}].text 不能为空`);
        return { role: t.role === 'user' ? 'user' : 'ai', text };
      });
    }
    if (!body && turns.length) body = turns.map(t => `${t.role === 'user' ? '我' : 'AI'}：${t.text}`).join('\n\n');
    if (!body) throw new HttpError(400, '对话内容不能为空');
    if (!turns.length) turns = parseTurnsFromBody(body);
  }
  if (!body) throw new HttpError(400, '内容不能为空');
  if (body.length > MAX_TEXT_CHARS) throw new HttpError(413, `内容太长（最多 ${MAX_TEXT_CHARS} 字）`);

  let title = cleanText(payload.title).slice(0, 120);
  let tag;
  let meta;
  if (type === 'note') {
    if (title) tag = cleanText(payload.tag).slice(0, 30) || '快记';
    else tag = cleanText(payload.tag).slice(0, 30) || '快记';
    meta = { tag, date, origin: 'local-api' };
  } else {
    const sourceApp = cleanText(payload.sourceApp).slice(0, 40) || '浏览器插件';
    if (!title) title = body.replace(/\s+/g, ' ').slice(0, 28) || '外部 AI 对话';
    tag = sourceApp;
    meta = { sourceApp, date, origin: 'local-api', nodeId: '', turns };
  }

  let id;
  if (typeof payload.id === 'string' && ID_RE.test(payload.id) && payload.id.startsWith(type === 'dialogue_card' ? 'ac_' : 'nt_')) {
    id = payload.id;
  } else {
    id = makeId(type);
  }
  return { id, type, title, body, tag, meta, nowIso };
}

function insertInboxItem(payload) {
  const item = normalizeInboxPayload(payload);
  const existing = db.prepare('SELECT id, type FROM items WHERE id = ? LIMIT 1').get(item.id);
  if (existing) {
    if (existing.type !== item.type) throw new HttpError(409, '这个 id 已被其他类型的记录占用');
    return { status: 200, result: { ok: true, id: item.id, type: item.type, duplicate: true } };
  }
  db.prepare(
    `INSERT INTO items (id, type, title, body, meta_json, source_id, locator, tags_json, pinned, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, NULL, '', ?, 0, ?, ?, NULL)`,
  ).run(item.id, item.type, item.title, item.body, JSON.stringify(item.meta), JSON.stringify([item.tag]), item.nowIso, item.nowIso);
  return { status: 201, result: { ok: true, id: item.id, type: item.type, duplicate: false } };
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return preflight(res);
    if (!authorized(req)) return json(res, 401, { error: 'Unauthorized' });

    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return json(res, 200, { ok: true, service: 'kno-os-local-api', version: VERSION, db: DB_PATH });
    }

    if (req.method === 'GET' && url.pathname === '/api/search') {
      const q = cleanText(url.searchParams.get('q') || '');
      if (!q) return json(res, 200, { query: '', hits: [] });
      if (q.length > 100) return json(res, 400, { error: '关键词太长（最多 100 字）' });
      const like = `%${escapeLike(q)}%`;
      const rows = db.prepare(
        `SELECT id, type, title, substr(body, 1, 200) AS snippet, locator, updated_at
         FROM items
         WHERE deleted_at IS NULL AND (title LIKE ? ESCAPE '!' OR body LIKE ? ESCAPE '!')
         ORDER BY updated_at DESC, rowid DESC LIMIT 20`,
      ).all(like, like);
      return json(res, 200, { query: q, hits: rows });
    }

    if (req.method === 'POST' && url.pathname === '/api/inbox') {
      const payload = await readJsonBody(req);
      const { status, result } = insertInboxItem(payload);
      return json(res, status, result);
    }

    return json(res, 404, { error: 'Not found' });
  } catch (e) {
    if (e instanceof HttpError) return json(res, e.status, { error: e.message });
    console.error('[kno-api] request failed:', e?.message || e);
    return json(res, 500, { error: '本地收件箱写入失败，请查看 local-api 窗口的错误信息' });
  }
});

server.on('error', err => {
  console.error(`[kno-api] 监听 ${HOST}:${PORT} 失败：${err?.message || err}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[kno-api] KNO-OS 本地 HTTP API ${VERSION} 已启动：http://${HOST}:${PORT}`);
  console.log(`[kno-api] 数据库：${DB_PATH}`);
  if (LOOPBACK_HOSTS.has(HOST)) {
    console.log('[kno-api] 当前仅本机可访问（127.0.0.1）。手机使用请设 KNO_HOST=0.0.0.0 并设置 KNO_API_TOKEN。');
  } else if (TOKEN) {
    console.log('[kno-api] 已开放局域网并启用访问令牌（请求头 Authorization: Bearer <令牌>）。');
  } else {
    console.warn('[kno-api] 警告：你显式允许了无令牌的局域网访问，局域网内任何人都能向知工写入。');
  }
});

function shutdown() {
  try { server.close(); } catch { /* ignore */ }
  try { db.close(); } catch { /* ignore */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
