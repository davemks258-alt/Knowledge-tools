import Database from '@tauri-apps/plugin-sql';
import { isTauriRuntime } from './sqlite';
import { dateStr } from '../lib/date';
import { uid } from '../lib/misc';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface DialogueTurn {
  role: 'user' | 'ai';
  text: string;
}

export interface DialogueCard {
  id: string;
  title: string;
  sourceApp: string;
  date: string;
  nodeId: string;
  turns: DialogueTurn[];
  body: string;
}

export interface UnifiedSearchHit {
  id: string;
  type: 'dialogue_card' | 'video_ts' | 'review' | 'question' | 'note' | 'excerpt' | 'node';
  title: string;
  snippet: string;
  sourceId: string;
  locator: string;
}

const PREVIEW_KEY = 'kno_os_b_dialogues_preview_v1';

let dbPromise: Promise<Database> | null = null;
async function getDb(): Promise<Database> {
  if (!dbPromise) dbPromise = Database.load('sqlite:kno_os.db');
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

function readPreview(): DialogueCard[] {
  try {
    const raw = localStorage.getItem(PREVIEW_KEY);
    if (raw) return JSON.parse(raw) as DialogueCard[];
  } catch { /* ignore */ }
  return [];
}

function writePreview(list: DialogueCard[]): void {
  try {
    localStorage.setItem(PREVIEW_KEY, JSON.stringify(list));
  } catch { /* ignore */ }
}

export function parseRawDialogue(raw: string): DialogueTurn[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const turns: DialogueTurn[] = [];
  let cur: DialogueTurn | null = null;
  const userRe = /^(我|用户|user|you|q|提问)\s*[:：]\s*(.*)$/i;
  const aiRe = /^(ai|assistant|chatgpt|gemini|claude|deepseek|a|回答)\s*[:：]\s*(.*)$/i;

  for (const line of lines) {
    const mu = line.match(userRe);
    const ma = line.match(aiRe);
    if (mu) {
      cur = { role: 'user', text: mu[2] };
      turns.push(cur);
    } else if (ma) {
      cur = { role: 'ai', text: ma[2] };
      turns.push(cur);
    } else if (cur) {
      cur.text += (cur.text ? '\n' : '') + line;
    } else if (line.trim()) {
      cur = { role: 'ai', text: line };
      turns.push(cur);
    }
  }
  return turns.map(t => ({ role: t.role, text: t.text.trim() })).filter(t => t.text.length > 0);
}

export async function listDialogueCards(): Promise<DialogueCard[]> {
  if (!isTauriRuntime()) return readPreview();
  const db = await getDb();
  const rows = await db.select<any[]>(
    `SELECT i.id, i.title, i.body, i.meta_json, i.created_at,
            (SELECT l.to_id FROM links l WHERE l.from_id = i.id AND l.relation = 'evidence' LIMIT 1) AS linked_node_id
     FROM items i
     WHERE i.type = 'dialogue_card' AND i.deleted_at IS NULL
     ORDER BY i.created_at DESC, i.rowid DESC`,
  );
  return rows.map(r => {
    const m = parseJson<any>(r.meta_json, {});
    const turns: DialogueTurn[] = Array.isArray(m.turns) && m.turns.length
      ? m.turns.map((t: any) => ({ role: t?.role === 'user' ? 'user' : 'ai', text: String(t?.text ?? '') }))
      : String(r.body ?? '')
          .split(/\n{2,}/)
          .filter(Boolean)
          .map(chunk => ({ role: /^我[:：]/.test(chunk) ? 'user' : 'ai', text: chunk.replace(/^(我|AI)[:：]\s*/, '') }));
    return {
      id: String(r.id),
      title: String(r.title || 'AI 学习对话'),
      sourceApp: String(m.sourceApp || 'AI'),
      date: String(m.date || String(r.created_at ?? '').slice(0, 10) || dateStr(0)),
      nodeId: String(r.linked_node_id || ''),
      turns,
      body: String(r.body ?? ''),
    };
  });
}

export async function createDialogueCard(input: {
  title: string;
  sourceApp: string;
  nodeId: string;
  turns: DialogueTurn[];
}): Promise<DialogueCard> {
  const cleanTitle = input.title.trim() || input.turns[0]?.text.slice(0, 22) || 'AI 学习对话';
  const body = input.turns.map(t => `${t.role === 'user' ? '我' : 'AI'}：${t.text}`).join('\n\n');
  const card: DialogueCard = {
    id: uid('ac'),
    title: cleanTitle,
    sourceApp: input.sourceApp || 'AI',
    date: dateStr(0),
    nodeId: input.nodeId || '',
    turns: input.turns,
    body,
  };

  if (!isTauriRuntime()) {
    writePreview([card, ...readPreview()]);
    return card;
  }

  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute(
    `INSERT INTO items (id, type, title, body, meta_json, source_id, locator, tags_json, pinned, created_at, updated_at, deleted_at)
     VALUES ($1,'dialogue_card',$2,$3,$4,NULL,'',$5,0,$6,$6,NULL)`,
    [
      card.id,
      card.title,
      card.body,
      JSON.stringify({ sourceApp: card.sourceApp, date: card.date, nodeId: card.nodeId, turns: card.turns }),
      JSON.stringify([card.sourceApp]),
      now,
    ],
  );
  if (card.nodeId) {
    await db.execute(
      "INSERT OR IGNORE INTO links(id, from_id, to_id, relation, created_at) VALUES ($1,$2,$3,'evidence',$4)",
      [uid('lk'), card.id, card.nodeId, now],
    );
  }
  return card;
}

export async function updateDialogueNodeLink(cardId: string, nodeId: string): Promise<void> {
  if (!isTauriRuntime()) {
    writePreview(readPreview().map(c => (c.id === cardId ? { ...c, nodeId } : c)));
    return;
  }
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute("DELETE FROM links WHERE from_id = $1 AND relation = 'evidence'", [cardId]);
  if (nodeId) {
    await db.execute(
      "INSERT OR IGNORE INTO links(id, from_id, to_id, relation, created_at) VALUES ($1,$2,$3,'evidence',$4)",
      [uid('lk'), cardId, nodeId, now],
    );
  }
  const rows = await db.select<Array<{ meta_json: string }>>('SELECT meta_json FROM items WHERE id = $1 LIMIT 1', [cardId]);
  if (rows[0]) {
    const meta = parseJson<any>(rows[0].meta_json, {});
    await db.execute('UPDATE items SET meta_json = $2, updated_at = $3 WHERE id = $1', [
      cardId,
      JSON.stringify({ ...meta, nodeId }),
      now,
    ]);
  }
}

export async function deleteDialogueCard(cardId: string): Promise<void> {
  if (!isTauriRuntime()) {
    writePreview(readPreview().filter(c => c.id !== cardId));
    return;
  }
  const db = await getDb();
  await db.execute('DELETE FROM links WHERE from_id = $1', [cardId]);
  await db.execute("DELETE FROM items WHERE id = $1 AND type = 'dialogue_card'", [cardId]);
}

/** Hybrid search: SQLite FTS5 + parameterized LIKE fallback for Chinese substrings. */
export async function searchExtendedItems(query: string): Promise<UnifiedSearchHit[]> {
  const clean = query.trim();
  if (!clean || !isTauriRuntime()) return [];
  const db = await getDb();
  const seen = new Set<string>();
  const hits: UnifiedSearchHit[] = [];

  const pushRows = (rows: any[]) => {
    for (const r of rows) {
      const id = String(r.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const body = String(r.body ?? '').replace(/\s+/g, ' ');
      hits.push({
        id,
        type: r.type as UnifiedSearchHit['type'],
        title: String(r.title ?? ''),
        snippet: body.slice(0, 56),
        sourceId: String(r.source_id ?? ''),
        locator: String(r.locator ?? ''),
      });
    }
  };

  try {
    const safeToken = `"${clean.replace(/"/g, '""')}"`;
    const ftsRows = await db.select<any[]>(
      `SELECT i.id, i.type, i.title, i.body, i.source_id, i.locator
       FROM items_fts f
       JOIN items i ON i.id = f.item_id
       WHERE items_fts MATCH $1 AND i.deleted_at IS NULL
         AND i.type IN ('dialogue_card','video_ts','review','question')
       LIMIT 20`,
      [safeToken],
    );
    pushRows(ftsRows);
  } catch {
    // FTS syntax or tokenizer fallback handled by LIKE query below.
  }

  const like = `%${clean}%`;
  const likeRows = await db.select<any[]>(
    `SELECT id, type, title, body, source_id, locator
     FROM items
     WHERE deleted_at IS NULL
       AND type IN ('dialogue_card','video_ts','review','question')
       AND (title LIKE $1 OR body LIKE $1 OR locator LIKE $1)
     ORDER BY updated_at DESC
     LIMIT 20`,
    [like],
  );
  pushRows(likeRows);
  return hits;
}
