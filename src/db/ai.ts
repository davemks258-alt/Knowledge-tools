import Database from '@tauri-apps/plugin-sql';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './sqlite';
import { clockTime, dateStr } from '../lib/date';
import { uid } from '../lib/misc';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type AIProviderId = 'deepseek' | 'openai' | 'gemini' | 'ollama' | 'custom';

export interface AIConfig {
  provider: AIProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface PromptTemplate {
  id: string;
  name: string;
  body: string;
}

export interface TopicPack {
  id: string;
  name: string;
  /** e.g. "excerpt:ex1", "note:nt1", "node:n_ml", "chat:ac1" */
  sourceKeys: string[];
  nodeId: string;
  updatedAt: string;
}

export interface AIUsageLog {
  id: string;
  date: string;
  time: string;
  model: string;
  promptName: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** True when the provider did not return usage and we had to estimate locally. */
  estimated?: boolean;
}

export interface AIResult {
  content: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  model: string;
  estimated?: boolean;
}

export interface QuizDraft {
  q: string;
  a: string;
}

export const PROVIDER_PRESETS: Record<AIProviderId, { label: string; baseUrl: string; model: string; estPer1kCny: number }> = {
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', estPer1kCny: 0.004 },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', estPer1kCny: 0.005 },
  gemini: { label: 'Gemini（兼容接口）', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', estPer1kCny: 0.003 },
  ollama: { label: 'Ollama 本地模型', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b', estPer1kCny: 0 },
  custom: { label: '自定义 OpenAI 兼容', baseUrl: '', model: '', estPer1kCny: 0.005 },
};

export const DEFAULT_PROMPTS: PromptTemplate[] = [
  {
    id: 'p_grounded',
    name: '严格基于资料（标出处）',
    body: '请严格只根据我提供的资料回答问题，并在每条结论后用 [出处标题] 标注来源。如果资料中没有提到，请直接说明“资料不足”，不要编造。',
  },
  {
    id: 'p_socratic',
    name: '苏格拉底引导',
    body: '请作为苏格拉底式导师，不要直接给我答案。每次只提出 1 个关键问题，引导我自己推导出结论。',
  },
  {
    id: 'p_feynman',
    name: '费曼检查器',
    body: '请像挑剔的同行一样审查我的理解：1) 指出哪里表述含糊或跳跃；2) 指出可能的概念混淆；3) 给我 1 个具体检验例子。',
  },
  {
    id: 'p_quiz_json',
    name: '自动出题（可一键入库）',
    body: '请严格根据以下资料出 3 道考察理解而非死记硬背的自测题。为了让我能一键导入软件，请只输出一个 JSON 数组，不要多余文字，格式如下：[{"q":"问题","a":"参考答案"}]',
  },
  {
    id: 'p_outline',
    name: '拆解前置学习路线',
    body: '请围绕我的目标输出一条循序渐进的学习路线大纲，只输出 Markdown 缩进列表（每行 "- " 开头，下级前置依赖缩进 2 个空格）。',
  },
];

const DEFAULT_CONFIG: AIConfig = {
  provider: 'deepseek',
  baseUrl: PROVIDER_PRESETS.deepseek.baseUrl,
  apiKey: '',
  model: PROVIDER_PRESETS.deepseek.model,
};

const PROVIDERS: AIProviderId[] = ['deepseek', 'openai', 'gemini', 'ollama', 'custom'];

let dbPromise: Promise<Database> | null = null;
async function getDb(): Promise<Database> {
  if (!dbPromise) dbPromise = Database.load('sqlite:kno_os.db');
  return dbPromise;
}

async function readSetting<T>(key: string, fallback: T): Promise<T> {
  if (!isTauriRuntime()) {
    try {
      const raw = localStorage.getItem(`kno_os_ai_${key}`);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch { return fallback; }
  }
  const db = await getDb();
  const rows = await db.select<Array<{ value: string }>>('SELECT value FROM settings WHERE key = $1 LIMIT 1', [key]);
  if (!rows[0]) return fallback;
  try { return JSON.parse(rows[0].value) as T; } catch { return fallback; }
}

async function writeSetting(key: string, value: unknown): Promise<void> {
  const raw = JSON.stringify(value);
  if (!isTauriRuntime()) {
    try { localStorage.setItem(`kno_os_ai_${key}`, raw); } catch { /* ignore */ }
    return;
  }
  const db = await getDb();
  await db.execute(
    'INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, raw],
  );
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
}

function normalizeProvider(value: unknown): AIProviderId {
  const raw = asString(value).trim().toLowerCase();
  if (PROVIDERS.includes(raw as AIProviderId)) return raw as AIProviderId;
  return raw ? 'custom' : DEFAULT_CONFIG.provider;
}

function normalizeAIConfig(raw: Partial<AIConfig> | null | undefined): AIConfig {
  const value = raw && typeof raw === 'object' ? raw : {};
  const provider = normalizeProvider(value.provider);
  const preset = PROVIDER_PRESETS[provider];
  return {
    provider,
    baseUrl: typeof value.baseUrl === 'string' ? value.baseUrl : preset.baseUrl,
    apiKey: typeof value.apiKey === 'string' ? value.apiKey : '',
    model: typeof value.model === 'string' ? value.model : preset.model,
  };
}

export async function loadAIConfig(): Promise<AIConfig> {
  const current = await readSetting<Partial<AIConfig> | null>('ai_config', null);
  if (current && typeof current === 'object') return normalizeAIConfig(current);
  // V2 stores its provider settings under aiConfig; sqlite.ts keeps it as legacy_v2_aiConfig.
  const legacy = await readSetting<Partial<AIConfig> | null>('legacy_v2_aiConfig', null);
  if (legacy && typeof legacy === 'object') return normalizeAIConfig(legacy);
  return { ...DEFAULT_CONFIG };
}

export async function saveAIConfig(cfg: AIConfig): Promise<void> {
  await writeSetting('ai_config', normalizeAIConfig(cfg));
}

export function normalizePromptTemplates(value: unknown): PromptTemplate[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: PromptTemplate[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const name = asString(r.name).trim();
    const body = asString(r.body).trim();
    if (!name || !body) continue;
    let id = asString(r.id).trim() || uid('p');
    if (seen.has(id)) id = uid('p');
    seen.add(id);
    out.push({ id, name, body });
  }
  return out;
}

export async function loadPromptTemplates(): Promise<PromptTemplate[]> {
  const current = await readSetting<unknown>('prompt_templates', null);
  const saved = normalizePromptTemplates(current);
  if (saved.length) return saved;

  // Inherit V2 user-edited prompts, then append any new M3 starters that V2 did not have
  // (notably the JSON quiz prompt used by "一键导入自测题" and the roadmap prompt).
  const legacy = await readSetting<unknown>('legacy_v2_prompts', null);
  const inherited = normalizePromptTemplates(legacy);
  if (inherited.length) {
    const ids = new Set(inherited.map(p => p.id));
    for (const item of DEFAULT_PROMPTS) {
      if (!ids.has(item.id)) inherited.push({ ...item });
    }
    return inherited;
  }
  return DEFAULT_PROMPTS.map(p => ({ ...p }));
}

export async function savePromptTemplates(list: PromptTemplate[]): Promise<void> {
  const clean = normalizePromptTemplates(list);
  if (!clean.length) throw new Error('至少保留一个 Prompt 模板');
  await writeSetting('prompt_templates', clean);
}

function normalizeTopicPack(raw: any): TopicPack | null {
  if (!raw || typeof raw !== 'object') return null;
  const name = asString(raw.name).trim();
  if (!name) return null;
  return {
    id: asString(raw.id).trim() || uid('tp'),
    name,
    sourceKeys: Array.isArray(raw.sourceKeys) ? Array.from(new Set(raw.sourceKeys.map(asString).filter(Boolean))) : [],
    nodeId: asString(raw.nodeId),
    updatedAt: asString(raw.updatedAt) || dateStr(0),
  };
}

function defaultTopicPack(): TopicPack {
  return { id: 'tp_default', name: '默认专题资料集', sourceKeys: [], nodeId: '', updatedAt: dateStr(0) };
}

export async function loadTopicPacks(): Promise<TopicPack[]> {
  const stored = await readSetting<unknown>('topic_packs', null);
  const packs: TopicPack[] = [];
  const seen = new Set<string>();
  if (Array.isArray(stored)) {
    for (const raw of stored) {
      const p = normalizeTopicPack(raw);
      if (!p) continue;
      if (seen.has(p.id)) p.id = uid('tp');
      seen.add(p.id);
      packs.push(p);
    }
  }
  return packs.length ? packs : [defaultTopicPack()];
}

export async function saveTopicPacks(list: TopicPack[]): Promise<void> {
  const packs = (Array.isArray(list) ? list : []).map(normalizeTopicPack).filter((p): p is TopicPack => Boolean(p));
  await writeSetting('topic_packs', packs);
}

function nonNegativeInt(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function normalizeUsageLog(raw: any): AIUsageLog | null {
  if (!raw || typeof raw !== 'object') return null;
  const promptTokens = nonNegativeInt(raw.promptTokens);
  const completionTokens = nonNegativeInt(raw.completionTokens);
  const totalTokens = nonNegativeInt(raw.totalTokens) || promptTokens + completionTokens;
  return {
    id: asString(raw.id) || uid('aiu'),
    date: asString(raw.date) || dateStr(0),
    time: asString(raw.time) || '00:00',
    model: asString(raw.model) || 'unknown',
    promptName: asString(raw.promptName) || '自定义',
    promptTokens,
    completionTokens,
    totalTokens,
    ...(raw.estimated ? { estimated: true } : {}),
  };
}

function localDateTime(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '', time: '' };
  return {
    date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
  };
}

/** Events are the durable source of truth for M3 usage; settings keeps a small browser-preview cache. */
export async function loadAIUsageLogs(): Promise<AIUsageLog[]> {
  if (!isTauriRuntime()) {
    const stored = await readSetting<unknown>('ai_usage_logs', []);
    if (!Array.isArray(stored)) return [];
    return stored.map(normalizeUsageLog).filter((x): x is AIUsageLog => Boolean(x));
  }

  const db = await getDb();
  const rows = await db.select<Array<{ id: string; ref_id: string; detail: string; created_at: string }>>(
    "SELECT id, ref_id, detail, created_at FROM events WHERE event_type = 'ai_call' ORDER BY created_at DESC, rowid DESC",
  );
  const logs: AIUsageLog[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    let detail: any = null;
    try { detail = JSON.parse(row.detail); } catch { /* legacy plain-text detail */ }
    let item: AIUsageLog | null = null;
    if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
      item = normalizeUsageLog({
        ...detail,
        id: asString(detail.id) || row.ref_id || row.id,
        model: detail.model,
        promptName: detail.promptName,
        promptTokens: detail.promptTokens,
        completionTokens: detail.completionTokens,
        totalTokens: detail.totalTokens,
        estimated: detail.estimated,
        date: asString(detail.date) || localDateTime(row.created_at).date,
        time: asString(detail.time) || localDateTime(row.created_at).time,
      });
    } else {
      // Compatibility with the first sketch of Step 3: "model · 123 tokens · prompt name".
      const m = asString(row.detail).match(/^(.*?) · (\d+) tokens · (.*)$/);
      const at = localDateTime(row.created_at);
      item = normalizeUsageLog({
        id: row.ref_id || row.id,
        date: at.date,
        time: at.time,
        model: m?.[1] || 'unknown',
        promptName: m?.[3] || 'AI 调用',
        totalTokens: m ? Number(m[2]) : 0,
      });
    }
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    logs.push(item);
  }

  // Merge the capped settings cache for entries that never reached events (older preview builds).
  try {
    const cached = await readSetting<unknown>('ai_usage_logs', []);
    if (Array.isArray(cached)) {
      for (const raw of cached) {
        const item = normalizeUsageLog(raw);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        logs.push(item);
      }
    }
  } catch { /* events remain authoritative */ }

  logs.sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  return logs;
}

export async function appendAIUsageLog(entry: Omit<AIUsageLog, 'id' | 'date' | 'time'>): Promise<AIUsageLog[]> {
  const item: AIUsageLog = {
    ...entry,
    id: uid('aiu'),
    date: dateStr(0),
    time: clockTime(),
    promptTokens: nonNegativeInt(entry.promptTokens),
    completionTokens: nonNegativeInt(entry.completionTokens),
    totalTokens: nonNegativeInt(entry.totalTokens) || nonNegativeInt(entry.promptTokens) + nonNegativeInt(entry.completionTokens),
    ...(entry.estimated ? { estimated: true } : {}),
  };

  if (!isTauriRuntime()) {
    const previous = await loadAIUsageLogs();
    const next = [item, ...previous].slice(0, 100);
    await writeSetting('ai_usage_logs', next);
    return next;
  }

  const db = await getDb();
  const detail = JSON.stringify({
    v: 1,
    id: item.id,
    date: item.date,
    time: item.time,
    model: item.model,
    promptName: item.promptName,
    promptTokens: item.promptTokens,
    completionTokens: item.completionTokens,
    totalTokens: item.totalTokens,
    estimated: Boolean(item.estimated),
  });
  await db.execute(
    'INSERT OR IGNORE INTO events(id, event_type, ref_id, xp_delta, detail, created_at) VALUES ($1,$2,$3,0,$4,$5)',
    [uid('ev'), 'ai_call', item.id, detail, new Date().toISOString()],
  );
  // Keep a capped copy for backward compatibility / quick reads; events hold the full history.
  try {
    const cached = await readSetting<unknown>('ai_usage_logs', []);
    const list = Array.isArray(cached) ? cached : [];
    await writeSetting('ai_usage_logs', [item, ...list].slice(0, 100));
  } catch { /* not fatal: the event row is already durable */ }
  return loadAIUsageLogs();
}

/** Rough token estimate for CJK + English mixed prompts before sending. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) > 127) cjk++;
    else other++;
  }
  return Math.max(1, Math.round(cjk * 0.72 + other / 3.8));
}

/** Reference input cost only (CNY). This is a rough pre-send estimate, not a bill. */
export function estimateCostCny(provider: AIProviderId, tokens: number): number {
  return (tokens / 1000) * (PROVIDER_PRESETS[provider]?.estPer1kCny ?? 0);
}

export async function callAI(cfg: AIConfig, systemOrUserPrompt: string, temperature = 0.4): Promise<AIResult> {
  const baseUrl = cfg.baseUrl.trim();
  const model = cfg.model.trim();
  const apiKey = cfg.apiKey.trim();
  if (!baseUrl || !model) {
    throw new Error('请先在「API 与模板设置」中填写 Base URL 与模型名');
  }
  if (!apiKey && cfg.provider !== 'ollama') {
    throw new Error('请先在「API 与模板设置」中填写 API Key（Ollama 本地模型可留空）');
  }

  const messages = [{ role: 'user', content: systemOrUserPrompt }];

  if (isTauriRuntime()) {
    const res = await invoke<AIResult>('ai_chat_completion', {
      req: {
        baseUrl,
        apiKey,
        model,
        messages,
        temperature,
      },
    });
    const content = asString(res?.content);
    if (!content.trim()) throw new Error('接口返回了空回答');
    const promptTokens = nonNegativeInt(res.promptTokens);
    const completionTokens = nonNegativeInt(res.completionTokens);
    const totalTokens = nonNegativeInt(res.totalTokens) || promptTokens + completionTokens;
    if (!totalTokens) {
      const p = estimateTokens(systemOrUserPrompt);
      const c = estimateTokens(content);
      return { ...res, content, promptTokens: p, completionTokens: c, totalTokens: p + c, estimated: true };
    }
    return { ...res, content, promptTokens, completionTokens, totalTokens };
  }

  // Browser preview fallback (subject to the provider's CORS policy; the desktop app uses Rust).
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model, messages, temperature }),
    });
  } catch (e) {
    throw new Error(`浏览器预览直连失败（可能是跨域限制，桌面版经 Rust 代理不受影响）: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 220)}`);
  const data = await resp.json() as any;
  const content = asString(data?.choices?.[0]?.message?.content);
  if (!content.trim()) throw new Error('接口返回了空回答');
  const rawP = data?.usage?.prompt_tokens;
  const rawC = data?.usage?.completion_tokens;
  const p = typeof rawP === 'number' ? nonNegativeInt(rawP) : estimateTokens(systemOrUserPrompt);
  const c = typeof rawC === 'number' ? nonNegativeInt(rawC) : estimateTokens(content);
  const t = typeof data?.usage?.total_tokens === 'number' ? nonNegativeInt(data.usage.total_tokens) : p + c;
  return {
    content,
    promptTokens: p,
    completionTokens: c,
    totalTokens: t || p + c,
    model: asString(data?.model) || model,
    ...(typeof rawP !== 'number' || typeof rawC !== 'number' ? { estimated: true } : {}),
  };
}

function normalizeQuizItems(value: unknown): QuizDraft[] {
  const list = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
  const out: QuizDraft[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    // Only accept quiz-shaped objects; an unrelated JSON array in the prose must not be mistaken for questions.
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const q = [r.q, r.question, r['问题'], r['题目']].map(asString).map(s => s.trim()).find(Boolean) ?? '';
    if (!q) continue;
    const a = [r.a, r.answer, r['答案'], r['参考答案']].map(asString).map(s => s.trim()).find(Boolean) ?? '';
    const key = `${q}\u0000${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ q, a });
  }
  return out;
}

function bracketCandidates(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '[') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < text.length; j++) {
      const ch = text[j];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) { out.push(text.slice(i, j + 1)); break; }
      }
    }
  }
  return out;
}

/** Extract [{q, a}] safely from an AI reply (plain JSON, fenced JSON, or JSON embedded in prose). */
export function parseQuizJsonFromReply(text: string): QuizDraft[] {
  const clean = (text ?? '').trim();
  if (!clean) return [];

  const candidates: string[] = [clean];
  const fenceRe = /```(?:json|JSON)?\s*([\s\S]*?)```/g;
  for (let m = fenceRe.exec(clean); m; m = fenceRe.exec(clean)) {
    if (m[1]?.trim()) candidates.push(m[1].trim());
  }
  candidates.push(...bracketCandidates(clean));

  const tried = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);
    let parsed: unknown;
    try { parsed = JSON.parse(candidate); } catch { continue; }
    let source: unknown = parsed;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      source = obj.quizzes ?? obj.questions ?? obj.items ?? obj.data ?? parsed;
    }
    const items = normalizeQuizItems(source);
    if (items.length) return items;
  }
  return [];
}
