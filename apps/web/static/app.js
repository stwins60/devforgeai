// DevForge local dashboard. Plain JS, no framework, no network access beyond this origin.
// All data is rendered with textContent / DOM nodes — never innerHTML — so stored content cannot inject markup.
'use strict';

(() => {
  /* ------------------------------------------------------------ storage (best effort) */
  const safeGet = (store, k) => { try { return window[store].getItem(k); } catch { return null; } };
  const safeSet = (store, k, v) => { try { window[store].setItem(k, v); } catch { /* private mode etc. */ } };

  /* ------------------------------------------------------------ token */
  // The CLI prints http://127.0.0.1:PORT/#token=XYZ. Take the token from the fragment, keep it in memory
  // (and sessionStorage for reloads), then remove it from the address bar.
  let token = null;
  const m = /(?:^#|&)token=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (m) {
    token = m[1];
    safeSet('sessionStorage', 'devforge.token', token);
    // Keep any route that came with the token (e.g. #/skills&token=…); drop the token itself.
    const rest = location.hash.replace(/(?:^#|&)token=[A-Za-z0-9_-]+/, '').replace(/^#?&?/, '');
    history.replaceState(null, '', location.pathname + (rest.startsWith('/') ? '#' + rest : '#/overview'));
  } else {
    token = safeGet('sessionStorage', 'devforge.token');
  }

  /* ------------------------------------------------------------ theme */
  const THEMES = ['system', 'light', 'dark'];
  const themeBtn = document.getElementById('theme');
  function applyTheme(t) {
    if (t === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    const label = t[0].toUpperCase() + t.slice(1);
    themeBtn.textContent = (t === 'dark' ? '☾ ' : t === 'light' ? '☀ ' : '◐ ') + label;
    themeBtn.setAttribute('aria-label', `Theme: ${label}. Activate to change.`);
  }
  let theme = safeGet('localStorage', 'devforge.theme');
  if (!THEMES.includes(theme)) theme = 'system';
  applyTheme(theme);
  themeBtn.addEventListener('click', () => {
    theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    safeSet('localStorage', 'devforge.theme', theme);
    applyTheme(theme);
  });

  /* ------------------------------------------------------------ DOM helpers */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        // CSP forbids inline style attributes; CSSOM property assignment is permitted.
        else if (k === 'style') for (const decl of String(v).split(';')) {
          const i = decl.indexOf(':');
          if (i > 0) el.style.setProperty(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
        }
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c === undefined || c === null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const main = document.getElementById('main');
  function render(...nodes) {
    main.replaceChildren(...nodes.flat());
    main.setAttribute('aria-busy', 'false');
  }
  function loading(msg = 'Loading…') {
    main.setAttribute('aria-busy', 'true');
    main.replaceChildren(h('p', { class: 'muted' }, msg));
  }
  function errorView(err) {
    const msg = err && err.status === 401
      ? 'This page needs the access token. Open the full URL printed by `devforge dashboard` (it ends in #token=…).'
      : `Could not load data: ${err && err.message ? err.message : String(err)}`;
    render(h('div', { class: 'callout error', role: 'alert' }, msg));
  }
  function empty(title, hint) {
    return h('div', { class: 'empty' }, h('strong', null, title), hint ? h('span', null, hint) : null);
  }
  const fmtDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  };
  const pct = (n) => `${Math.round(n * 100)}%`;
  const LEVEL_NAMES = ['Independent', 'Guiding questions', 'Conceptual hints', 'Detailed guidance', 'Pseudocode', 'Partial implementation', 'Complete implementation'];

  /* ------------------------------------------------------------ API */
  async function api(path, init = {}) {
    if (!token) { const e = new Error('missing token'); e.status = 401; throw e; }
    const res = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', credentials: 'omit' });
    let body = null;
    try { body = await res.json(); } catch { /* empty */ }
    if (!res.ok) {
      const e = new Error((body && body.error && body.error.message) || `HTTP ${res.status}`);
      e.status = res.status;
      throw e;
    }
    return body;
  }

  /* ------------------------------------------------------------ components */
  function stat(label, value, hint) {
    return h('div', { class: 'card stat' }, h('div', { class: 'value' }, value), h('div', { class: 'label' }, label), hint ? h('div', { class: 'small muted' }, hint) : null);
  }
  /** Accessible bar list: values are readable text; the bar itself is decorative. */
  function bars(entries, { format = (v) => String(v), labelFor = (k) => k } = {}) {
    const max = Math.max(1, ...entries.map(([, v]) => v));
    if (!entries.length) return h('p', { class: 'muted small' }, 'No data yet.');
    return h('ul', { class: 'bars' }, entries.map(([k, v]) =>
      h('li', { class: 'bar-row' },
        h('span', { class: 'bar-label', title: labelFor(k) }, labelFor(k)),
        h('span', { class: 'bar-track', 'aria-hidden': 'true' }, h('span', { class: 'bar-fill', style: `width:${(v / max) * 100}%` })),
        h('span', { class: 'bar-value' }, format(v)))));
  }
  function modeBadge(mode) {
    if (!mode) return h('span', { class: 'badge' }, 'unknown');
    const cls = mode === 'production' || mode === 'incident' ? 'badge accent' : mode === 'independent' || mode === 'assessment' ? 'badge warn' : 'badge ok';
    return h('span', { class: cls }, mode);
  }
  function sessionLink(s) {
    return h('a', { href: `#/sessions/${s.projectId}/${s.id}` }, s.title || s.id);
  }

  /* ------------------------------------------------------------ views */
  async function viewOverview() {
    const d = await api('/api/overview');
    const t = d.totals;
    const stats = h('div', { class: 'grid stats' },
      stat('Projects', t.projects),
      stat('Sessions', t.sessions),
      stat('Verification results', t.qualifyingEvidence, 'move competency estimates'),
      stat('AI-assisted activity', t.aiAssistedActivity, 'recorded, never scored'));
    const projects = d.projects.length
      ? h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Project'), h('th', { scope: 'col' }, 'Mode'), h('th', { scope: 'col', class: 'num' }, 'Sessions'), h('th', { scope: 'col', class: 'hide-sm' }, 'Last activity'))),
          h('tbody', null, d.projects.map((p) => h('tr', null,
            h('td', null, h('a', { href: `#/sessions/${p.id}` }, p.name), h('div', { class: 'mono small muted' }, p.root, p.rootExists ? '' : ' (missing)')),
            h('td', null, modeBadge(p.mode), p.modeSource === 'config' ? h('span', { class: 'small muted' }, ' default') : null),
            h('td', { class: 'num' }, p.sessionCount),
            h('td', { class: 'hide-sm' }, fmtDate(p.lastActivity)))))))
      : empty('No projects yet', 'Run `devforge init` and `devforge ask` in a repository.');
    const recent = d.recentSessions.length
      ? h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Session'), h('th', { scope: 'col' }, 'Kind'), h('th', { scope: 'col' }, 'Mode / level'), h('th', { scope: 'col', class: 'hide-sm' }, 'When'))),
          h('tbody', null, d.recentSessions.map((s) => h('tr', null,
            h('td', null, sessionLink(s), h('div', { class: 'small muted' }, s.projectName)),
            h('td', null, s.kind),
            h('td', null, modeBadge(s.mode), ' ', h('span', { class: 'small muted', title: LEVEL_NAMES[s.level] }, `L${s.level}`)),
            h('td', { class: 'hide-sm' }, fmtDate(s.createdAt)))))))
      : empty('No sessions yet');
    render(
      h('h1', null, 'Overview'),
      h('p', { class: 'lede' }, 'Your local DevForge activity. Everything here is read from ', h('code', null, d.dataDir), ' on this machine.'),
      stats,
      h('div', { class: 'grid two' }, h('section', { class: 'card', 'aria-labelledby': 'h-projects' }, h('h2', { id: 'h-projects' }, 'Projects'), projects),
        h('section', { class: 'card', 'aria-labelledby': 'h-recent' }, h('h2', { id: 'h-recent' }, 'Recent sessions'), recent)));
  }

  const PROF_CLASS = { not_assessed: 'badge', foundational: 'badge', developing: 'badge accent', proficient: 'badge ok', advanced: 'badge ok', expert: 'badge ok' };
  const PROF_LABEL = { not_assessed: 'Not assessed', foundational: 'Foundational', developing: 'Developing', proficient: 'Proficient', advanced: 'Advanced', expert: 'Expert' };

  async function viewSkills() {
    const d = await api('/api/skills');
    const intro = h('div', { class: 'callout' },
      'Only verification and independent results move a proficiency estimate. AI-assisted work is shown as activity and never lowers (or raises) it. ',
      'Skills with fewer than two results are marked ', h('strong', null, 'insufficient evidence'), '.');
    if (!d.profiles.length) {
      return render(h('h1', null, 'Competency'), intro, h('div', { class: 'card' }, empty('No competency evidence yet', 'Run `devforge verify` after a session to answer a few questions about it.')));
    }
    const rows = d.profiles.map((p) => {
      const due = p.refreshDue && Date.parse(p.refreshDue) < Date.now();
      const status = p.proficiency === 'not_assessed'
        ? h('span', { class: 'badge' }, 'Not assessed')
        : p.insufficientEvidence
          ? h('span', null, h('span', { class: 'badge warn' }, 'Insufficient evidence'), h('span', { class: 'small muted' }, ` early signal: ${PROF_LABEL[p.proficiency]}`))
          : h('span', { class: PROF_CLASS[p.proficiency] }, PROF_LABEL[p.proficiency]);
      return h('div', { class: 'skill', role: 'listitem' },
        h('div', null, h('div', { class: 'skill-name' }, p.name), h('div', { class: 'skill-meta' }, `${p.qualifyingEvidence} result(s) · ${p.aiAssistedActivity} AI-assisted session(s)`)),
        h('div', null, status, due ? h('div', null, h('span', { class: 'badge accent' }, 'Refresh suggested')) : null,
          p.lastDemonstrated ? h('div', { class: 'skill-meta' }, `Last demonstrated ${fmtDate(p.lastDemonstrated)}`) : null),
        h('div', null,
          h('div', { class: 'skill-meta' }, `Confidence ${pct(p.confidence)}`),
          h('div', { class: 'bar-track', 'aria-hidden': 'true' }, h('div', { class: 'bar-fill', style: `width:${p.confidence * 100}%` }))),
        h('details', null, h('summary', null, 'How this was derived'), h('p', null, p.derivation)));
    });
    render(h('h1', null, 'Competency'), h('p', { class: 'lede' }, 'An evidence-based, private profile. Estimates come with confidence and an explanation — they are self-development signals, not certification.'),
      intro, h('section', { class: 'card', 'aria-label': 'Skills' }, h('div', { role: 'list' }, rows)));
  }

  async function viewSessions(projectId) {
    const ov = await api('/api/overview');
    if (!ov.projects.length) return render(h('h1', null, 'Sessions'), h('div', { class: 'card' }, empty('No projects yet', 'Run `devforge ask` in a repository.')));
    const pid = projectId && ov.projects.some((p) => p.id === projectId) ? projectId : ov.projects[0].id;
    const d = await api(`/api/projects/${pid}/sessions`);
    const filters = { kind: safeGet('sessionStorage', 'devforge.f.kind') || '', mode: safeGet('sessionStorage', 'devforge.f.mode') || '' };

    const projectSel = h('select', { id: 'f-project', onchange: (e) => { location.hash = `#/sessions/${e.target.value}`; } },
      ov.projects.map((p) => h('option', { value: p.id, selected: p.id === pid }, p.name)));
    const kinds = [...new Set(d.sessions.map((s) => s.kind))].sort();
    const modes = [...new Set(d.sessions.map((s) => s.mode))].sort();
    const kindSel = h('select', { id: 'f-kind' }, h('option', { value: '' }, 'All kinds'), kinds.map((k) => h('option', { value: k, selected: filters.kind === k }, k)));
    const modeSel = h('select', { id: 'f-mode' }, h('option', { value: '' }, 'All modes'), modes.map((k) => h('option', { value: k, selected: filters.mode === k }, k)));
    const tableHost = h('div');

    function draw() {
      const list = d.sessions.filter((s) => (!kindSel.value || s.kind === kindSel.value) && (!modeSel.value || s.mode === modeSel.value));
      tableHost.replaceChildren(list.length
        ? h('div', { class: 'table-wrap' }, h('table', null,
            h('caption', { class: 'small muted', style: 'text-align:left;padding-bottom:6px' }, `${list.length} of ${d.sessions.length} session(s)`),
            h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Session'), h('th', { scope: 'col' }, 'Kind'), h('th', { scope: 'col' }, 'Mode / level'), h('th', { scope: 'col', class: 'num hide-sm' }, 'Turns'), h('th', { scope: 'col', class: 'hide-sm' }, 'Created'))),
            h('tbody', null, list.map((s) => h('tr', null,
              h('td', null, sessionLink({ ...s, projectId: pid }), h('div', { class: 'mono small muted' }, s.id)),
              h('td', null, s.kind),
              h('td', null, modeBadge(s.mode), ' ', h('span', { class: 'small muted', title: LEVEL_NAMES[s.level] }, `L${s.level}`), s.withheldBlocks ? h('div', { class: 'small muted' }, `${s.withheldBlocks} block(s) withheld`) : null),
              h('td', { class: 'num hide-sm' }, s.turns),
              h('td', { class: 'hide-sm' }, fmtDate(s.createdAt)))))))
        : empty(d.sessions.length ? 'No sessions match these filters' : 'No sessions in this project yet'));
    }
    for (const [sel, key] of [[kindSel, 'kind'], [modeSel, 'mode']]) {
      sel.addEventListener('change', () => { safeSet('sessionStorage', `devforge.f.${key}`, sel.value); draw(); });
    }
    draw();
    render(h('h1', null, 'Sessions'), h('p', { class: 'lede' }, 'Transcripts store your requests and the answers as shown — never the repository files that were sent as context.'),
      h('div', { class: 'toolbar', role: 'search', 'aria-label': 'Filter sessions' },
        h('label', { class: 'field', for: 'f-project' }, 'Project', projectSel),
        h('label', { class: 'field', for: 'f-kind' }, 'Kind', kindSel),
        h('label', { class: 'field', for: 'f-mode' }, 'Mode', modeSel)),
      h('section', { class: 'card' }, tableHost));
  }

  /** Split stored text into paragraphs and fenced code blocks (rendered as <pre>, never as HTML). */
  function renderText(text) {
    const out = [];
    const lines = String(text).split('\n');
    let para = [];
    let code = null;
    let lang = '';
    const flushPara = () => {
      const t = para.join('\n').trim();
      if (t) out.push(h('p', { class: /^> \[DevForge\]/.test(t) ? 'notice' : null }, t.replace(/^> /, '')));
      para = [];
    };
    for (const line of lines) {
      const fence = /^\s{0,3}(```|~~~)\s*([\w+-]*)/.exec(line);
      if (fence && code === null) { flushPara(); code = []; lang = fence[2] || ''; continue; }
      if (fence && code !== null) { out.push(h('div', null, lang ? h('div', { class: 'lang' }, lang) : null, h('pre', null, h('code', null, code.join('\n'))))); code = null; continue; }
      if (code !== null) code.push(line);
      else if (line.trim() === '') flushPara();
      else para.push(line);
    }
    if (code !== null) out.push(h('pre', null, h('code', null, code.join('\n'))));
    flushPara();
    return out;
  }

  async function viewSession(projectId, sessionId) {
    const { session: s } = await api(`/api/projects/${projectId}/sessions/${sessionId}`);
    const del = h('button', { type: 'button', class: 'danger', onclick: async () => {
      if (!window.confirm(`Permanently delete session ${s.id}? Competency evidence it produced is kept.`)) return;
      del.disabled = true;
      try {
        await api(`/api/projects/${projectId}/sessions/${sessionId}`, { method: 'DELETE' });
        location.hash = `#/sessions/${projectId}`;
      } catch (e) { del.disabled = false; errorView(e); }
    } }, 'Delete session');

    const meta = h('dl', { class: 'kv' },
      h('dt', null, 'Kind'), h('dd', null, s.kind),
      h('dt', null, 'Mode'), h('dd', null, modeBadge(s.policy.mode)),
      h('dt', null, 'Level'), h('dd', null, `${s.policy.level} — ${LEVEL_NAMES[s.policy.level] || ''} (max ${s.policy.maxLevel})`),
      h('dt', null, 'Model'), h('dd', { class: 'mono' }, `${s.provider}/${s.model}`),
      h('dt', null, 'Prompt version'), h('dd', { class: 'mono' }, s.promptVersion || '—'),
      h('dt', null, 'Tokens'), h('dd', null, `${s.usage.inputTokens} in · ${s.usage.outputTokens} out`),
      h('dt', null, 'Created'), h('dd', null, fmtDate(s.createdAt)),
      h('dt', null, 'Skills'), h('dd', null, s.skills.length ? s.skills.join(', ') : '—'));

    const reasons = s.policy.reasons && s.policy.reasons.length ? h('ul', { class: 'plain' }, s.policy.reasons.map((r) => h('li', null, r))) : h('p', { class: 'muted small' }, 'No reasons recorded.');

    const ctx = h('div', null,
      s.context.included.length
        ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Sent'), h('th', { scope: 'col', class: 'num' }, '≈ tokens'), h('th', { scope: 'col', class: 'num' }, 'Redactions'))),
            h('tbody', null, s.context.included.map((f) => h('tr', null, h('td', { class: 'mono' }, f.path), h('td', { class: 'num' }, f.tokens), h('td', { class: 'num' }, f.redactions))))))
        : h('p', { class: 'muted small' }, 'No repository files were sent.'),
      s.context.excluded.length
        ? h('div', { class: 'table-wrap', style: 'margin-top:12px' }, h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Withheld'), h('th', { scope: 'col' }, 'Reason'))),
            h('tbody', null, s.context.excluded.map((f) => h('tr', null, h('td', { class: 'mono' }, f.path), h('td', null, h('span', { class: f.reason === 'sensitive' ? 'badge warn' : 'badge' }, f.reason)))))))
        : null);

    const transcript = s.messages.length
      ? h('div', { class: 'transcript' }, s.messages.map((msg) => h('article', { class: `msg ${msg.role}` },
          h('div', { class: 'msg-head' }, h('span', null, msg.role === 'user' ? 'You' : 'DevForge'), h('time', { datetime: msg.at }, fmtDate(msg.at))),
          h('div', { class: 'msg-body' }, renderText(msg.content)))))
      : empty('No messages', 'This request was not sent to a model (for example, blocked by the assistance policy).');

    const events = s.events.length
      ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Event'), h('th', { scope: 'col' }, 'Details'), h('th', { scope: 'col', class: 'hide-sm' }, 'When'))),
          h('tbody', null, s.events.map((e) => h('tr', null, h('td', { class: 'mono' }, e.type), h('td', { class: 'mono small' }, e.data ? JSON.stringify(e.data) : ''), h('td', { class: 'hide-sm' }, fmtDate(e.at)))))))
      : h('p', { class: 'muted small' }, 'No events.');

    render(
      h('a', { class: 'back', href: `#/sessions/${projectId}` }, '← All sessions'),
      h('div', { class: 'toolbar', style: 'justify-content:space-between' }, h('div', null, h('h1', null, s.title || s.id), h('div', { class: 'mono small muted' }, s.id)), del),
      h('div', { class: 'grid two' },
        h('section', { class: 'card', 'aria-labelledby': 'h-meta' }, h('h2', { id: 'h-meta' }, 'Details'), meta),
        h('section', { class: 'card', 'aria-labelledby': 'h-policy' }, h('h2', { id: 'h-policy' }, 'Why this assistance level'), reasons)),
      h('section', { class: 'card', 'aria-labelledby': 'h-ctx' }, h('h2', { id: 'h-ctx' }, 'Context'), ctx),
      h('section', { class: 'card', 'aria-labelledby': 'h-tr' }, h('h2', { id: 'h-tr' }, 'Transcript'), transcript),
      h('section', { class: 'card', 'aria-labelledby': 'h-ev' }, h('h2', { id: 'h-ev' }, 'Events'), events));
  }

  async function viewInsights() {
    const d = await api('/api/insights');
    if (!d.sessions && !d.verification.answered) {
      return render(h('h1', null, 'AI usage'), h('div', { class: 'card' }, empty('No usage yet', 'Insights appear after a few `devforge ask` / `explain` / `review` sessions.')));
    }
    const sortDesc = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
    const levels = Object.entries(d.levelDistribution).sort((a, b) => Number(a[0]) - Number(b[0]));
    render(
      h('h1', null, 'AI usage'),
      h('p', { class: 'lede' }, 'How you have been working with DevForge. These are descriptive patterns for your own reflection — there is no "dependency score", and using complete-solution levels is a normal, valid way to work.'),
      h('div', { class: 'grid stats' },
        stat('Sessions', d.sessions),
        stat('Hint escalations', d.hintEscalations, 'asked for more help'),
        stat('Code blocks withheld', d.guard.withheldBlocks, `in ${d.guard.sessionsWithWithheld} session(s)`),
        stat('Verification answers', d.verification.answered, d.verification.averageScore === null ? 'no scores yet' : `average ${pct(d.verification.averageScore)}`)),
      h('div', { class: 'grid two' },
        h('section', { class: 'card', 'aria-labelledby': 'h-modes' }, h('h2', { id: 'h-modes' }, 'Assistance modes'), bars(sortDesc(d.modeDistribution))),
        h('section', { class: 'card', 'aria-labelledby': 'h-levels' }, h('h2', { id: 'h-levels' }, 'Assistance levels'), bars(levels, { labelFor: (k) => `${k} · ${LEVEL_NAMES[Number(k)]}` })),
        h('section', { class: 'card', 'aria-labelledby': 'h-kinds' }, h('h2', { id: 'h-kinds' }, 'Session kinds'), bars(sortDesc(d.kinds))),
        h('section', { class: 'card', 'aria-labelledby': 'h-models' }, h('h2', { id: 'h-models' }, 'Models'), bars(sortDesc(d.models)),
          h('p', { class: 'small muted', style: 'margin:12px 0 0' }, `Tokens: ${d.tokens.input.toLocaleString()} in · ${d.tokens.output.toLocaleString()} out`))),
      h('section', { class: 'card', style: 'margin-top:16px', 'aria-labelledby': 'h-other' }, h('h2', { id: 'h-other' }, 'Other signals'),
        h('dl', { class: 'kv' },
          h('dt', null, 'Requests refused by policy'), h('dd', null, d.blockedByPolicy, h('span', { class: 'small muted' }, ' (independent / assessment modes)')),
          h('dt', null, 'Validation commands run'), h('dd', null, d.commandsRun),
          h('dt', null, 'Verification questions skipped'), h('dd', null, d.verification.skipped, h('span', { class: 'small muted' }, ' (not counted against you)')))));
  }

  async function viewActivity() {
    const d = await api('/api/audit?limit=200');
    const riskCls = { low: 'badge ok', moderate: 'badge warn', high: 'badge danger' };
    render(
      h('h1', null, 'Activity'),
      h('p', { class: 'lede' }, 'Every command DevForge was asked to run and the permission decision. Command output is never stored here.'),
      h('section', { class: 'card' }, d.records.length
        ? h('div', { class: 'table-wrap' }, h('table', null,
            h('caption', { class: 'small muted', style: 'text-align:left;padding-bottom:6px' }, `Showing ${d.records.length} of ${d.total} decision(s), newest first`),
            h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Command'), h('th', { scope: 'col' }, 'Risk'), h('th', { scope: 'col' }, 'Decision'), h('th', { scope: 'col' }, 'Reason'), h('th', { scope: 'col', class: 'num' }, 'Exit'), h('th', { scope: 'col', class: 'hide-sm' }, 'When'))),
            h('tbody', null, d.records.map((r) => h('tr', null,
              h('td', { class: 'mono' }, (r.argv || []).join(' ')),
              h('td', null, r.risk ? h('span', { class: riskCls[r.risk] || 'badge' }, r.risk) : '—'),
              h('td', null, h('span', { class: r.decision === 'allow' ? 'badge ok' : 'badge danger' }, r.decision)),
              h('td', { class: 'mono small' }, r.reason),
              h('td', { class: 'num' }, r.exitCode === undefined || r.exitCode === null ? '—' : r.exitCode),
              h('td', { class: 'hide-sm' }, fmtDate(r.at)))))))
        : empty('No command decisions yet', 'Run `devforge test` to execute a validation command through the permission system.')));
  }

  /* ------------------------------------------------------------ router */
  const ROUTES = {
    overview: () => viewOverview(),
    skills: () => viewSkills(),
    insights: () => viewInsights(),
    activity: () => viewActivity(),
    sessions: (a, b) => (a && b ? viewSession(a, b) : viewSessions(a)),
  };
  const ID = /^[A-Za-z0-9_]+$/;
  async function route() {
    const [name, a, b] = location.hash.replace(/^#\/?/, '').split('/');
    const key = ROUTES[name] ? name : 'overview';
    for (const link of document.querySelectorAll('.nav a')) {
      if (link.dataset.route === key) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if ((a && !ID.test(a)) || (b && !ID.test(b))) return errorView(new Error('Invalid link.'));
    loading();
    try {
      await ROUTES[key](a, b);
      document.title = `${document.querySelector('.nav a[aria-current="page"]')?.textContent || 'Overview'} · DevForge`;
    } catch (e) {
      errorView(e);
    }
  }
  window.addEventListener('hashchange', () => { route(); main.focus({ preventScroll: true }); });
  route();
})();
