#!/usr/bin/env node
/**
 * KNO-OS local MCP Server (stdio JSON-RPC 2.0).
 * Uses Node's built-in node:sqlite (Node 22.13+/24) so there is no native module to compile.
 *
 * Tools:
 *   - search_knowledge      read-only search
 *   - get_node_evidence     read-only node details + evidence
 *   - list_due_reviews      read-only due quizzes / review nodes
 *   - propose_graph_patch   ONLY appends to settings.pending_graph_patches; never edits the graph directly.
 *
 * stdout is reserved for JSON-RPC; diagnostics go to stderr.
 * DB path: KNO_DB_PATH or %APPDATA%\com.knoos.desktop\kno_os.db (Linux/macOS: ~/.local/share/...).
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';

const VERSION = '0.8.0';
const DB_PATH = process.env.KNO_DB_PATH
  || path.join(process.env.APPDATA || path.join(os.homedir(), '.local/share'), 'com.knoos.desktop', 'kno_os.db');

if (!fs.existsSync(DB_PATH)) {
  console.error(`[kno-mcp] 找不到知工数据库：${DB_PATH}\n请先启动一次 KNO-OS 桌面版，或用 KNO_DB_PATH 指定数据库文件。`);
  process.exit(1);
}

let db;
try {
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 5000;');
} catch (e) {
  console.error(`[kno-mcp] 无法打开数据库 ${DB_PATH}：${e?.message || e}`);
  process.exit(1);
}

const NODE_TYPES = ['concept', 'skill', 'fact', 'doubt'];
const NODE_STATUSES = ['locked', 'available', 'learning'];
const PATCH_KEY = 'pending_graph_patches';

function localDateStr(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function stringList(value, label, maxItems, maxLen) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${label} 必须是字符串数组`);
  if (value.length > maxItems) throw new Error(`${label} 最多 ${maxItems} 项`);
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const s = cleanText(value[i]);
    if (!s) throw new Error(`${label}[${i}] 不能为空`);
    if (s.length > maxLen) throw new Error(`${label}[${i}] 太长（最多 ${maxLen} 字）`);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

/** Mirror of the app's validator: reject malformed/large patch payloads before they enter the queue. */
function normalizePatchArgs(args, source = 'MCP') {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('补丁参数必须是对象');
  if (JSON.stringify(args).length > 200_000) throw new Error('补丁太大（最多约 20 万字符）');
  const nodeList = args.addNodes === undefined || args.addNodes === null ? [] : args.addNodes;
  if (!Array.isArray(nodeList)) throw new Error('addNodes 必须是数组');
  if (nodeList.length > 50) throw new Error('addNodes 最多 50 项');
  const addNodes = nodeList.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`addNodes[${i}] 必须是对象`);
    const title = cleanText(item.title);
    if (!title) throw new Error(`addNodes[${i}].title 不能为空`);
    if (title.length > 80) throw new Error(`addNodes[${i}].title 太长（最多 80 字）`);
    const type = item.type === undefined || item.type === null ? 'concept' : item.type;
    if (!NODE_TYPES.includes(type)) throw new Error(`addNodes[${i}].type 只能是 ${NODE_TYPES.join(' / ')}`);
    const status = item.status === undefined || item.status === null ? 'locked' : item.status;
    if (!NODE_STATUSES.includes(status)) throw new Error(`addNodes[${i}].status 只能是 ${NODE_STATUSES.join(' / ')}`);
    return {
      title, type, status,
      prereqs: stringList(item.prereqs, `addNodes[${i}].prereqs`, 20, 80),
      tags: stringList(item.tags, `addNodes[${i}].tags`, 20, 30),
    };
  });

  const noteList = args.addNotes === undefined || args.addNotes === null ? [] : args.addNotes;
  if (!Array.isArray(noteList)) throw new Error('addNotes 必须是数组');
  if (noteList.length > 100) throw new Error('addNotes 最多 100 项');
  const addNotes = noteList.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`addNotes[${i}] 必须是对象`);
    const text = cleanText(item.text);
    if (!text) throw new Error(`addNotes[${i}].text 不能为空`);
    if (text.length > 4000) throw new Error(`addNotes[${i}].text 太长（最多 4000 字）`);
    const tag = cleanText(item.tag) || 'AI建议';
    if (tag.length > 30) throw new Error(`addNotes[${i}].tag 太长（最多 30 字）`);
    return { text, tag };
  });

  const quizList = args.addQuizzes === undefined || args.addQuizzes === null ? [] : args.addQuizzes;
  if (!Array.isArray(quizList)) throw new Error('addQuizzes 必须是数组');
  if (quizList.length > 100) throw new Error('addQuizzes 最多 100 项');
  const addQuizzes = quizList.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`addQuizzes[${i}] 必须是对象`);
    const nodeTitle = cleanText(item.nodeTitle);
    const q = cleanText(item.q);
    const a = cleanText(item.a);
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
    id: `patch_${crypto.randomUUID().slice(0, 8)}`,
    reason: cleanText(args.reason).slice(0, 200) || 'MCP 智能体提案',
    source: cleanText(source).slice(0, 40) || 'MCP',
    createdAt: localDateStr(),
    status: 'pending',
    addNodes, addNotes, addQuizzes,
  };
}

function parseMeta(raw) {
  try {
    const m = JSON.parse(raw || '{}');
    return m && typeof m === 'object' ? m : {};
  } catch { return {}; }
}

function escapeLike(s) {
  return String(s).replace(/[!%_]/g, m => `!${m}`);
}

const TOOLS = [
  {
    name: 'search_knowledge',
    description: '检索知工 KNO-OS 里的知识节点、摘录卡、便利签、AI 对话与网课时间戳（只读，按关键词模糊搜索，最多 20 条）',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: '搜索关键词（不能为空）', minLength: 1 } },
      required: ['query'],
    },
  },
  {
    name: 'get_node_evidence',
    description: '查询某个知识节点（按标题或 ID）的总结、状态、前置依赖、自测题与全部关联证据',
    inputSchema: {
      type: 'object',
      properties: { node: { type: 'string', description: '节点标题或 ID', minLength: 1 } },
      required: ['node'],
    },
  },
  {
    name: 'list_due_reviews',
    description: '列出当前到期的自测题，以及「待复习」且还没有自测题的节点',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'propose_graph_patch',
    description: '向知工提交图谱修改补丁（只进入待审批 Diff 队列，不会直接修改用户数据；必须由用户在知工「个人中心 → 补丁 Diff」批准后才会写入）',
    inputSchema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '为什么建议这个修改（必填）' },
        addNodes: {
          type: 'array',
          description: '新增知识节点；已存在同标题节点时只尝试补充前置依赖',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              type: { type: 'string', enum: NODE_TYPES },
              status: { type: 'string', enum: NODE_STATUSES },
              prereqs: { type: 'array', items: { type: 'string' }, description: '前置节点标题（已存在或同一补丁内新增）' },
              tags: { type: 'array', items: { type: 'string' } },
            },
            required: ['title'],
          },
        },
        addNotes: {
          type: 'array',
          items: {
            type: 'object',
            properties: { text: { type: 'string' }, tag: { type: 'string' } },
            required: ['text'],
          },
        },
        addQuizzes: {
          type: 'array',
          items: {
            type: 'object',
            properties: { nodeTitle: { type: 'string' }, q: { type: 'string' }, a: { type: 'string' } },
            required: ['nodeTitle', 'q'],
          },
        },
      },
      required: ['reason'],
    },
  },
];

function handleTool(name, rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};

  if (name === 'search_knowledge') {
    const q = cleanText(args.query);
    if (!q) return { error: 'query 不能为空' };
    const like = `%${escapeLike(q)}%`;
    const rows = db.prepare(
      `SELECT id, type, title, substr(body, 1, 240) AS snippet, locator, updated_at
       FROM items
       WHERE deleted_at IS NULL AND (title LIKE ? ESCAPE '!' OR body LIKE ? ESCAPE '!')
       ORDER BY updated_at DESC, rowid DESC LIMIT 20`,
    ).all(like, like);
    return { count: rows.length, query: q, hits: rows };
  }

  if (name === 'get_node_evidence') {
    const key = cleanText(args.node);
    if (!key) return { error: 'node 不能为空' };
    const node = db.prepare(
      `SELECT * FROM items WHERE type = 'node' AND deleted_at IS NULL
       AND (id = ? OR lower(title) = lower(?))
       ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, rowid ASC LIMIT 1`,
    ).get(key, key, key);
    if (!node) return { error: `未找到节点: ${key}` };
    const meta = parseMeta(node.meta_json);
    const evidence = db.prepare(
      `SELECT i.id, i.type, i.title, i.body, i.locator, i.source_id, i.created_at, i.updated_at
       FROM links l JOIN items i ON i.id = l.from_id
       WHERE l.to_id = ? AND l.relation = 'evidence' AND i.deleted_at IS NULL
       ORDER BY i.updated_at DESC`,
    ).all(node.id);
    const prereqIds = Array.isArray(meta.prereqs) ? meta.prereqs.map(String) : [];
    const prereqTitleStmt = db.prepare(`SELECT title FROM items WHERE id = ? AND type = 'node' LIMIT 1`);
    const prereqTitles = prereqIds.map(id => ({ id, title: prereqTitleStmt.get(id)?.title || id }));
    return {
      id: node.id,
      title: node.title,
      summary: node.body,
      status: meta.status || 'locked',
      manualUnverified: Boolean(meta.manualUnverified),
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      prereqs: prereqIds,
      prereqTitles,
      related: Array.isArray(meta.related) ? meta.related : [],
      quizzes: Array.isArray(meta.quizzes) ? meta.quizzes : [],
      evidence,
    };
  }

  if (name === 'list_due_reviews') {
    const today = localDateStr();
    const nodes = db.prepare(`SELECT id, title, body, meta_json FROM items WHERE type = 'node' AND deleted_at IS NULL ORDER BY rowid ASC`).all();
    const dueQuizzes = [];
    const reviewNodes = [];
    for (const n of nodes) {
      const m = parseMeta(n.meta_json);
      const quizzes = Array.isArray(m.quizzes) ? m.quizzes.filter(q => q && typeof q === 'object') : [];
      const dueQ = quizzes.filter(q => !q.passed || !q.nextReviewAt || String(q.nextReviewAt) <= today);
      if (dueQ.length) {
        dueQuizzes.push({
          nodeId: n.id,
          nodeTitle: n.title,
          dueQuizzes: dueQ.map(q => ({
            id: q.id || '', q: q.q || '', a: q.a || '', passed: Boolean(q.passed),
            intervalDays: Number(q.intervalDays) || 0, nextReviewAt: q.nextReviewAt || '',
          })),
        });
      } else if (m.status === 'review') {
        reviewNodes.push({ id: n.id, title: n.title, summary: n.body || '', status: m.status });
      }
    }
    return {
      today,
      dueQuizCount: dueQuizzes.reduce((sum, x) => sum + x.dueQuizzes.length, 0),
      dueQuizzes,
      reviewNodes,
    };
  }

  if (name === 'propose_graph_patch') {
    const patch = normalizePatchArgs(args, 'MCP');
    let queue = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare(`SELECT value FROM settings WHERE key = ? LIMIT 1`).get(PATCH_KEY);
      if (row?.value) {
        try {
          const parsed = JSON.parse(row.value);
          if (Array.isArray(parsed)) queue = parsed;
        } catch { /* corrupt queue -> start fresh; app will normalize too */ }
      }
      queue.unshift(patch);
      queue = queue.slice(0, 100);
      db.prepare(
        `INSERT INTO settings(key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      ).run(PATCH_KEY, JSON.stringify(queue));
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
    return {
      queued: true,
      patchId: patch.id,
      message: '已放入知工「个人中心 → 补丁 Diff」等待用户批准。它还没有写入知识图谱。',
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18'];

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', line => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    sendError(null, -32700, 'Parse error: request is not valid JSON');
    return;
  }
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    sendError(null, -32600, 'Invalid Request');
    return;
  }
  const { id, method, params } = req;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '';
    sendResult(id, {
      protocolVersion: SUPPORTED_PROTOCOLS.includes(requested) ? requested : '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'kno-os-mcp', version: VERSION },
      instructions: 'KNO-OS 本地只读查询工具。propose_graph_patch 只会把建议放进待审批队列，必须由用户在知工「个人中心 → 补丁 Diff」批准；不要声称已经修改了图谱。',
    });
    return;
  }
  if (method === 'notifications/initialized' || method === 'initialized' || isNotification) {
    return;
  }
  if (method === 'ping') {
    sendResult(id, {});
    return;
  }
  if (method === 'tools/list') {
    sendResult(id, { tools: TOOLS });
    return;
  }
  if (method === 'tools/call') {
    try {
      const toolName = params?.name;
      if (typeof toolName !== 'string' || !toolName) throw new Error('tools/call 缺少 name');
      const data = handleTool(toolName, params?.arguments ?? {});
      sendResult(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
    } catch (e) {
      sendResult(id, { isError: true, content: [{ type: 'text', text: String(e?.message || e) }] });
    }
    return;
  }
  sendError(id, -32601, `Method not found: ${String(method)}`);
});

rl.on('close', () => {
  try { db.close(); } catch { /* ignore */ }
  process.exit(0);
});

process.on('uncaughtException', err => {
  console.error('[kno-mcp] uncaughtException:', err?.stack || err);
  process.exit(1);
});
process.on('unhandledRejection', err => {
  console.error('[kno-mcp] unhandledRejection:', err?.stack || err);
});
