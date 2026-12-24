/*
 * KNO-OS AI conversation extractor (classic script, shared by popup.js and unit tests).
 * `extractConversation` must stay fully self-contained: Chrome serializes its source for chrome.scripting.executeScript.
 */
(function (root) {
  function extractConversation() {
    const clean = (s) => String(s || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const visible = (el) => {
      if (!el || !el.getClientRects) return false;
      const rects = el.getClientRects();
      if (!rects || !rects.length) return false;
      try {
        const st = window.getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
      } catch { return true; }
    };
    const host = String(location.hostname || '').toLowerCase();
    let site = host.includes('chatgpt.com') || host.includes('chat.openai.com')
      ? 'chatgpt'
      : host.includes('gemini.google.com')
        ? 'gemini'
        : host.includes('claude.ai')
          ? 'claude'
          : host.includes('deepseek.com')
            ? 'deepseek'
            : 'generic';
    // Also recognise known DOM shapes (mirrors / self-hosted pages / local fixtures).
    if (site === 'generic') {
      if (document.querySelector('[data-message-author-role]')) site = 'chatgpt';
      else if (document.querySelector('user-query, model-response')) site = 'gemini';
      else if (document.querySelector('[data-testid="user-message"], [data-testid="assistant-message"], .font-claude-message')) site = 'claude';
      else if (document.querySelector('.ds-message, .ds-markdown')) site = 'deepseek';
    }

    // Keep the deepest matching element when a site nests wrappers (e.g. assistant-message > font-claude-message).
    const deepestOnly = (els) => els.filter(el => !els.some(other => other !== el && el.contains(other)));

    const roleHint = (el) => {
      const attr = el.getAttribute && (el.getAttribute('data-message-author-role') || el.getAttribute('data-role') || el.getAttribute('data-message-role'));
      if (attr) {
        const a = String(attr).toLowerCase();
        if (a.includes('user') || a.includes('human')) return '我';
        if (a.includes('assistant') || a.includes('model') || a.includes('ai') || a.includes('bot')) return 'AI';
      }
      const testid = String((el.getAttribute && el.getAttribute('data-testid')) || '');
      const cls = typeof el.className === 'string' ? el.className : '';
      const tag = String(el.tagName || '').toLowerCase();
      const hint = `${tag} ${testid} ${cls}`;
      if (/(^|[-_\s])(user|human|query|question)([-_\s]|$)|user-message|user-query/i.test(hint)) return '我';
      if (/assistant|model-response|font-claude-message|ds-markdown|response/i.test(hint)) return 'AI';
      return '';
    };

    const cleanTurns = (list) => {
      const out = [];
      let lastKey = '';
      for (const item of list) {
        const text = clean(item.text);
        if (!text || text.length < 2) continue;
        const role = item.role === '我' ? '我' : 'AI';
        const key = role + '\u0000' + text;
        if (key === lastKey) continue;
        lastKey = key;
        out.push({ role, text });
      }
      return out;
    };

    let turns = [];

    if (site === 'chatgpt') {
      const els = [...document.querySelectorAll('[data-message-author-role]')].filter(visible);
      turns = cleanTurns(els.map(el => ({
        role: String(el.getAttribute('data-message-author-role')).toLowerCase() === 'user' ? '我' : 'AI',
        text: el.innerText,
      })).filter(t => t.text.trim()));
    } else if (site === 'gemini') {
      const els = [...document.querySelectorAll('user-query, model-response')].filter(visible);
      turns = cleanTurns(els.map(el => ({
        role: el.tagName.toLowerCase() === 'user-query' ? '我' : 'AI',
        text: el.innerText,
      })).filter(t => t.text.trim()));
    } else if (site === 'claude') {
      const found = [...document.querySelectorAll('[data-testid="user-message"], [data-testid="assistant-message"], .font-claude-message')].filter(visible);
      const els = deepestOnly(found);
      turns = cleanTurns(els.map(el => {
        const testid = String(el.getAttribute('data-testid') || '');
        const cls = typeof el.className === 'string' ? el.className : '';
        const role = /user-message/i.test(testid) ? '我' : (/assistant|font-claude-message/i.test(testid + ' ' + cls) ? 'AI' : roleHint(el) || 'AI');
        return { role, text: el.innerText };
      }).filter(t => t.text.trim()));
    } else if (site === 'deepseek') {
      const found = [...document.querySelectorAll('.ds-message')].filter(visible);
      if (found.length) {
        let els = deepestOnly(found);
        let nextRole = '我';
        turns = cleanTurns(els.map(el => {
          let role = roleHint(el);
          // DeepSeek's DOM hash classes change often; without an explicit role attribute messages alternate user/AI.
          if (!role) {
            const hasAssistantMarkdown = !!el.querySelector('.ds-markdown');
            role = hasAssistantMarkdown && els.length === 1 ? 'AI' : nextRole;
          }
          nextRole = role === '我' ? 'AI' : '我';
          return { role, text: el.innerText };
        }).filter(t => t.text.trim()));
      } else {
        // Last resort for DeepSeek DOM: collect markdown answer blocks as AI turns.
        const md = [...document.querySelectorAll('.ds-markdown')].filter(visible);
        turns = cleanTurns(md.map(el => ({ role: 'AI', text: el.innerText })).filter(t => t.text.trim()));
      }
    } else {
      // Generic fallback for other OpenAI-compatible chat UIs / unknown DOM.
      const found = [...document.querySelectorAll('[data-message-author-role], [data-testid="user-message"], [data-testid="assistant-message"], .font-claude-message')].filter(visible);
      turns = cleanTurns(found.map(el => ({ role: roleHint(el) || 'AI', text: el.innerText })).filter(t => t.text.trim()));
    }

    if (!turns.length) {
      // If the page is unknown or selectors changed, use the current text selection, else the visible main text.
      const sel = String((document.getSelection && document.getSelection().toString()) || '').trim();
      const main = document.querySelector('main') || document.body;
      const fallback = sel || String((main && main.innerText) || '').slice(0, 12000);
      if (clean(fallback)) turns = [{ role: 'AI', text: clean(fallback) }];
    }

    // Drop leading/trailing UI noise (typically only in generic/fallback modes).
    while (turns.length && turns[0].text.length < 2) turns.shift();
    const title = clean(document.title || '').replace(/\s+[-–—|]\s+(ChatGPT|Gemini|Claude|DeepSeek).*$/i, '') || '网页 AI 对话';
    const text = turns.map(t => `${t.role}：${t.text}`).join('\n\n');
    return { site, title, url: String(location.href || ''), turns, text };
  }

  root.KnoExtract = { extractConversation };
  if (typeof module !== 'undefined' && module.exports) module.exports = { extractConversation };
})(typeof globalThis !== 'undefined' ? globalThis : this);
