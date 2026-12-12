// DevForge Mentor webview. Model output is untrusted: everything is rendered with textContent/DOM APIs.
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const log = $('log'), input = $('input'), modeSel = $('mode'), empty = $('empty');
  const turns = new Map(); // id -> { el, answerEl, raw, metaEl, ctxEl, pending }
  let busy = false;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function inline(parent, text) {
    // `code` and **bold** only; everything else literal.
    const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      parent.appendChild(tok[0] === '`' ? el('code', '', tok.slice(1, -1)) : el('strong', '', tok.slice(2, -2)));
      last = m.index + tok.length;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function codeBlock(lang, code, done) {
    const wrap = el('div', 'code');
    const tools = el('div', 'tools');
    tools.appendChild(el('span', 'lang', lang || 'code'));
    if (done) {
      const copy = el('button', 'link', 'Copy');
      copy.addEventListener('click', () => { navigator.clipboard.writeText(code).then(() => { copy.textContent = 'Copied'; setTimeout(() => (copy.textContent = 'Copy'), 1200); }); });
      tools.appendChild(copy);
      if (!/^(pseudocode|pseudo|text|plaintext|txt|mermaid)$/i.test(lang)) {
        const apply = el('button', 'link', 'Preview & apply…');
        apply.title = 'Show a diff against the active editor (insert at cursor / replace selection), then confirm';
        apply.addEventListener('click', () => vscode.postMessage({ type: 'applyCode', code, lang }));
        tools.appendChild(apply);
      }
    }
    wrap.appendChild(tools);
    const pre = el('pre');
    pre.appendChild(el('code', '', code));
    wrap.appendChild(pre);
    return wrap;
  }

  function renderMarkdown(target, raw, done) {
    target.textContent = '';
    const lines = raw.split('\n');
    let para = null, list = null, fence = null;
    const flush = () => { para = null; list = null; };
    for (const line of lines) {
      const f = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
      if (fence) {
        if (f && f[1][0] === fence.marker[0] && f[1].length >= fence.marker.length && !f[2]) {
          target.appendChild(codeBlock(fence.lang, fence.lines.join('\n'), true));
          fence = null;
        } else fence.lines.push(line);
        continue;
      }
      if (f) { flush(); fence = { marker: f[1], lang: f[2] || '', lines: [] }; continue; }
      if (/^> \[DevForge\]/.test(line)) { flush(); target.appendChild(el('div', 'guard', line.replace(/^> /, ''))); continue; }
      if (!line.trim()) { flush(); continue; }
      const h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) { flush(); const e = el(h[1].length <= 2 ? 'h3' : 'h4'); inline(e, h[2]); target.appendChild(e); continue; }
      const li = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
      if (li) { para = null; if (!list) { list = el('ul'); target.appendChild(list); } const e = el('li'); inline(e, li[1]); list.appendChild(e); continue; }
      list = null;
      if (!para) { para = el('p'); target.appendChild(para); } else para.appendChild(document.createElement('br'));
      inline(para, line);
    }
    if (fence) target.appendChild(codeBlock(fence.lang, fence.lines.join('\n'), done)); // still streaming
  }

  function scroll() { log.scrollTop = log.scrollHeight; }

  function setBusy(b) {
    busy = b;
    $('send').disabled = b; $('hint').disabled = b; $('verify').disabled = b;
    $('stop').hidden = !b;
  }

  function ensureTurn(id) {
    let t = turns.get(id);
    if (!t) {
      const wrap = el('section', 'turn');
      wrap.setAttribute('aria-label', 'DevForge answer');
      const metaEl = el('div', 'meta');
      const ctxEl = el('div');
      const answerEl = el('div', 'answer');
      wrap.append(metaEl, ctxEl, answerEl);
      log.appendChild(wrap);
      t = { el: wrap, metaEl, ctxEl, answerEl, raw: '', pending: false };
      turns.set(id, t);
    }
    return t;
  }

  function addUser(text) {
    empty.hidden = true;
    const d = el('div', 'turn');
    d.appendChild(el('div', 'you', text));
    log.appendChild(d);
    scroll();
  }

  function send() {
    const text = input.value.trim();
    if (!text || busy) return;
    addUser(text);
    input.value = '';
    vscode.postMessage({ type: 'ask', text });
  }

  $('send').addEventListener('click', send);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  $('hint').addEventListener('click', () => { addUser('(more help)'); vscode.postMessage({ type: 'hint' }); });
  $('verify').addEventListener('click', () => vscode.postMessage({ type: 'verify' }));
  $('stop').addEventListener('click', () => vscode.postMessage({ type: 'stop' }));
  $('new').addEventListener('click', () => vscode.postMessage({ type: 'newChat' }));
  modeSel.addEventListener('change', () => vscode.postMessage({ type: 'setMode', mode: modeSel.value }));

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || typeof m.type !== 'string') return;
    switch (m.type) {
      case 'state': {
        modeSel.textContent = '';
        for (const md of m.modes) { const o = el('option', '', md.id); o.value = md.id; o.title = md.description; if (md.id === m.mode) o.selected = true; modeSel.appendChild(o); }
        $('modeDesc').textContent = m.modeDescription;
        $('provider').textContent = m.provider + ' · ' + m.model;
        break;
      }
      case 'cleared':
        log.textContent = ''; turns.clear(); empty.hidden = false; break;
      case 'start': {
        empty.hidden = true;
        const t = ensureTurn(m.id);
        if (m.kind !== 'chat' && m.kind !== 'hint') t.el.insertBefore(el('div', 'you', m.title), t.metaEl);
        scroll();
        break;
      }
      case 'policy': {
        const t = ensureTurn(m.id);
        t.metaEl.textContent = '';
        t.metaEl.appendChild(document.createTextNode(m.mode + ' · '));
        const b = el('span', 'lvl', 'L' + m.level + ' ' + m.levelName);
        b.title = m.reasons.join('\n');
        t.metaEl.appendChild(b);
        if (m.clamped) t.metaEl.appendChild(document.createTextNode(' · capped by policy'));
        break;
      }
      case 'context': {
        const t = ensureTurn(m.id);
        const d = el('details', 'ctx');
        const sensitive = m.excluded.filter((x) => x.reason === 'sensitive');
        const red = m.files.reduce((a, f) => a + f.redactions, 0);
        d.appendChild(el('summary', '', m.files.length + ' file(s) → ' + m.destination + (red ? ' · ' + red + ' secret(s) redacted' : '') + (sensitive.length ? ' · ' + sensitive.length + ' sensitive excluded' : '')));
        const ul = el('ul');
        for (const f of m.files) ul.appendChild(el('li', '', f.path + ' (~' + f.tokens + ' tok' + (f.redactions ? ', ' + f.redactions + ' redacted' : '') + ')'));
        for (const x of m.excluded) ul.appendChild(el('li', x.reason === 'sensitive' ? 'sensitive' : '', '✕ ' + x.path + ' — ' + x.reason));
        d.appendChild(ul);
        t.ctxEl.replaceChildren(d);
        break;
      }
      case 'text': {
        const t = ensureTurn(m.id);
        t.raw += m.text;
        if (!t.pending) { t.pending = true; requestAnimationFrame(() => { t.pending = false; renderMarkdown(t.answerEl, t.raw, false); scroll(); }); }
        break;
      }
      case 'notice': ensureTurn(m.id).el.appendChild(el('div', 'notice', '! ' + m.message)); break;
      case 'blocked': ensureTurn(m.id).el.appendChild(el('div', 'guard', m.message)); scroll(); break;
      case 'done': {
        const t = ensureTurn(m.id);
        renderMarkdown(t.answerEl, t.raw, true);
        const f = el('div', 'footer');
        const bits = [m.inputTokens + '→' + m.outputTokens + ' tokens'];
        if (m.withheld) bits.push(m.withheld + ' code block(s) withheld at L' + m.level);
        if (m.truncated) bits.push(m.truncated + ' truncated');
        f.appendChild(el('span', '', bits.join(' · ')));
        if (m.level < m.maxLevel) { const b = el('button', 'link', 'More help (L' + (m.level + 1) + ')'); b.addEventListener('click', () => { addUser('(more help)'); vscode.postMessage({ type: 'hint' }); }); f.appendChild(b); }
        if (m.offerVerify) { const b = el('button', 'link', 'Test my understanding'); b.addEventListener('click', () => vscode.postMessage({ type: 'verify' })); f.appendChild(b); }
        t.el.appendChild(f);
        scroll();
        break;
      }
      case 'error': {
        const target = m.id ? ensureTurn(m.id).el : log;
        empty.hidden = true;
        const d = el('div', 'error', m.message);
        if (m.hint) d.appendChild(el('div', 'muted small', m.hint));
        target.appendChild(d);
        scroll();
        break;
      }
      case 'verifyResult': {
        empty.hidden = true;
        const box = el('section', 'verify');
        box.setAttribute('aria-label', 'Verification results');
        box.appendChild(el('strong', '', 'Understanding check'));
        for (const r of m.results) {
          box.appendChild(el('div', 'q', r.question));
          box.appendChild(el('div', 'score', r.score === null ? 'Skipped — not counted against you.' : 'Score ' + Math.round(r.score * 100) + '% · confidence ' + Math.round(r.confidence * 100) + '% · ' + r.skill));
          if (r.feedback) box.appendChild(el('p', '', r.feedback));
          if (r.missed && r.missed.length) box.appendChild(el('div', 'muted small', 'Missed: ' + r.missed.join('; ')));
        }
        box.appendChild(el('div', 'muted small', 'Recorded locally as competency evidence (see `devforge skills`).'));
        log.appendChild(box);
        scroll();
        break;
      }
      case 'busy': setBusy(m.busy); break;
    }
  });

  setBusy(false);
  vscode.postMessage({ type: 'ready' });
})();
