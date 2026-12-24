/* global chrome, KnoExtract */
const out = document.getElementById('out');
const msg = document.getElementById('msg');
const titleEl = document.getElementById('title');
const apiEl = document.getElementById('api');
const tokenEl = document.getElementById('token');
const grabBtn = document.getElementById('grab');
const pushBtn = document.getElementById('push');

const DEFAULT_API = 'http://127.0.0.1:4177';
let lastSite = '';
let pushId = '';
let pushing = false;

function setMsg(text, isError = false) {
  msg.textContent = text;
  msg.className = isError ? 'err' : '';
}

function newPushId() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') {
    return 'ac_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }
  return 'ac_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function sanitizeFilename(name) {
  return String(name || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 50) || 'ai-chat';
}

function storageGet(keys) {
  return new Promise(resolve => {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get(keys, result => resolve(result || {}));
      } else resolve({});
    } catch { resolve({}); }
  });
}

function storageSet(obj) {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) chrome.storage.local.set(obj);
  } catch { /* ignore */ }
}

(function init() {
  apiEl.value = DEFAULT_API;
  storageGet(['knoApi', 'knoToken']).then(saved => {
    if (typeof saved.knoApi === 'string' && saved.knoApi.trim()) apiEl.value = saved.knoApi;
    if (typeof saved.knoToken === 'string') tokenEl.value = saved.knoToken;
  });
})();

apiEl.addEventListener('change', () => storageSet({ knoApi: apiEl.value.trim() }));
tokenEl.addEventListener('change', () => storageSet({ knoToken: tokenEl.value.trim() }));

out.addEventListener('input', () => {
  // Text edited after grab: new identity so a retry is a new card rather than deduping the old one.
  pushId = newPushId();
});

grabBtn.addEventListener('click', async () => {
  if (grabBtn.disabled) return;
  grabBtn.disabled = true;
  setMsg('正在抓取当前页对话…');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) throw new Error('找不到当前标签页');
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: KnoExtract.extractConversation,
    });
    const data = results && results[0] && results[0].result;
    if (!data || !Array.isArray(data.turns) || !data.turns.length) throw new Error('页面里没有找到对话内容，请先用鼠标选中文字再试');
    lastSite = data.site || '';
    out.value = data.turns.map(t => `${t.role}：${t.text}`).join('\n\n');
    titleEl.value = String(data.title || tab.title || '网页 AI 对话').replace(/\s+[-–—|]\s+(ChatGPT|Gemini|Claude|DeepSeek).*$/i, '').trim().slice(0, 120);
    pushId = newPushId();
    setMsg(`已抓取 ${data.turns.length} 轮对话 · ${out.value.length} 字（${lastSite}）`);
  } catch (e) {
    setMsg('抓取失败：' + (e && e.message ? e.message : String(e)), true);
  } finally {
    grabBtn.disabled = false;
  }
});

document.getElementById('copy').addEventListener('click', async () => {
  if (!out.value.trim()) { setMsg('还没有内容可复制，先点「抓取当前页」。', true); return; }
  try {
    await navigator.clipboard.writeText(out.value);
    setMsg('已复制 Markdown 到剪贴板。');
  } catch (e) {
    setMsg('复制失败：' + (e && e.message ? e.message : String(e)) + '；可以点「下载 .md」。', true);
  }
});

document.getElementById('download').addEventListener('click', () => {
  if (!out.value.trim()) { setMsg('还没有内容可下载，先点「抓取当前页」。', true); return; }
  const stamp = new Date();
  const pad = n => String(n).padStart(2, '0');
  const filename = `${sanitizeFilename(titleEl.value || 'kno-os-ai-chat')}-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}.md`;
  const blob = new Blob([out.value + '\n'], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  setMsg(`已下载 ${filename}`);
});

pushBtn.addEventListener('click', async () => {
  if (pushing) return;
  if (!out.value.trim()) { setMsg('还没有内容可推送，先点「抓取当前页」。', true); return; }
  pushing = true;
  pushBtn.disabled = true;
  const api = (apiEl.value.trim() || DEFAULT_API).replace(/\/+$/, '');
  const token = tokenEl.value.trim();
  storageSet({ knoApi: api, knoToken: token });
  if (!pushId) pushId = newPushId();
  setMsg('正在推送到知工本地收件箱…');
  try {
    const resp = await fetch(`${api}/api/inbox`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        id: pushId,
        type: 'dialogue_card',
        title: titleEl.value.trim() || '网页抓取对话',
        sourceApp: '浏览器插件',
        body: out.value,
      }),
    });
    let data = {};
    try { data = await resp.json(); } catch { /* non-json error */ }
    if (!resp.ok) throw new Error(data && data.error ? data.error : `HTTP ${resp.status}`);
    setMsg(data.duplicate ? '这条对话之前已经推送过了，没有重复写入。' : '已推送到知工「收集 → 对话导入」！');
  } catch (e) {
    setMsg('未连上本地 API（' + (e && e.message ? e.message : String(e)) + '）。先运行 mcp-server/start-local-api.cmd，或先点「下载 .md」保存；令牌不正确也会失败。', true);
  } finally {
    pushing = false;
    pushBtn.disabled = false;
  }
});
