/* ───────────────────────────────────────────────────────────────────────────
 * Learner — a single-file webapp that implements the probe → plan → teach
 * learning philosophy.
 *
 * Architecture:
 *   - State in localStorage (key: 'learner.v1')
 *   - OpenAI-compatible /chat/completions API (configurable base URL + key)
 *   - 3 phases per topic: Probe (1a quiz + 1b goal fork) → Plan (DAG) → Teach (node loop)
 *   - Math typeset on demand from math-aware markdown (see renderInlineMd),
 *     all graphs by Mermaid
 * ─────────────────────────────────────────────────────────────────────────── */

'use strict';

// ─── Build stamp ───────────────────────────────────────────────────────────
// Shown in Settings and appended to every js/*.js URL in index.html. This app
// has no build step and is opened straight from disk, so a browser will
// cheerfully serve a cached script from a previous edit — which makes "the fix
// is on disk" and "the fix is running" two different questions, with identical
// on-screen errors either way. This stamp is how they get told apart: if
// Settings does not show the build you expect, you are looking at cached code.
// KEEP IN SYNC with the ?v= on the <script> tags in index.html.
const LEARNER_BUILD = '2026-10-07.1';

// ─── State & persistence ───────────────────────────────────────────────────
const STORAGE_KEY = 'learner.v1';
const SETTINGS_KEY = 'learner.settings.v1';

const defaultSettings = {
  apiKey: '',
  // Default study depth for NEW topics: 'undergrad' (standard university
  // level) or 'jee' (JEE-Advanced grade: full derivations, conditions, traps).
  // Each topic can override this on the topic page.
  depth: 'undergrad',
  // Play a short chime when a probe question finishes generating (handy when
  // you tab away while waiting).
  probeChime: true,
  // Reasoning for QUESTION generation only — probe questions and the per-step
  // check quizzes, where the output is one small JSON object and the wait is
  // felt directly.
  //
  // The default is 'low', taken from measurement on deepseek-v4-flash with a
  // real lesson-sized JEE quiz prompt: 'high' produced clean questions in
  // 30-35s, 'low' in 22-30s, and 'off' was bimodal — 2-3s when it worked, but
  // it degenerated into visible narration (19-23k chars), overshot the 8k
  // budget and truncated at ~26s in roughly a third of runs. 'off' stays
  // available because when it lands it is an order of magnitude faster, and a
  // question that runs away is now detected and retried with reasoning
  // re-enabled for that single call rather than shown broken.
  //
  // This setting CANNOT affect authoring. Plans, lessons, content verification,
  // syllabus mapping and memory extraction always reason in full — those calls
  // send no thinking fields at all, so the provider default (thinking on,
  // effort high) applies untouched — because their output is the material you
  // actually study from.
  quizThinking: 'low',
  // Any OpenAI-compatible /chat/completions provider works (OpenAI,
  // DeepSeek, OpenRouter, Ollama, …). The values below are just defaults —
  // change them on the Settings screen, or pick a provider preset there.
  // DeepSeek is the out-of-the-box example because its API is simple and
  // cheap; no part of the app depends on a specific provider.
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  // Optional override: if non-empty, used as the full chat-completions URL.
  // Lets you point at providers that don't follow the {baseUrl}/chat/completions
  // convention.
  endpoint: '',
};

// Convenience presets for the Settings screen. They only fill in the
// base URL + model fields (and clear the endpoint override) — you can always
// type anything you want instead.
const PROVIDER_PRESETS = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  openrouter: { label: 'OpenRouter (many models)', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat' },
  ollama: { label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', model: 'llama3.1' },
};
function currentProviderPreset() {
  if (settings.endpoint && settings.endpoint.trim()) return '';
  const u = (settings.baseUrl || '').toLowerCase();
  if (u.includes('openrouter.ai')) return 'openrouter';
  if (u.includes('openai.com')) return 'openai';
  if (u.includes('deepseek.com')) return 'deepseek';
  if (u.includes('11434')) return 'ollama';
  return '';
}

let settings = loadSettings();
let state = loadState();

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {}
  return { ...defaultSettings };
}
function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  // Mirror to the shared data file when the app is served by the local
  // server; a no-op when opened straight from disk (see js/sync.js).
  if (typeof scheduleSyncPush === 'function') scheduleSyncPush();
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (!s.memory) s.memory = {};
      return s;
    }
  } catch {}
  return { topics: {}, memory: {}, route: { name: 'topics' } };
}
function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  // Mirror to the shared data file when the app is served by the local
  // server; a no-op when opened straight from disk (see js/sync.js).
  if (typeof scheduleSyncPush === 'function') scheduleSyncPush();
}
function uid(prefix = 'id') {
  return prefix + '_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

// ─── Routing ──────────────────────────────────────────────────────────────
// Uses real history so the browser Back/Forward buttons work, AND a refresh
// keeps you on the same screen (state.route is mirrored to ?r=... in the URL).
function routeToHash(route) {
  if (route.name === 'topics') return '';
  if (route.name === 'newTopic') return 'new';
  if (route.name === 'settings') return 'settings';
  if (route.name === 'memory') return 'memory';
  if (route.name === 'notes') return 'notes' + (route.id ? '/' + route.id : '');
  if (route.name === 'syllabus') return 'syllabus';
  if (route.name === 'poster') return 'poster';
  if (route.name === 'pyq') return 'pyq' + (route.chapter ? '/' + String(route.chapter).replace(':', '-') : '');
  if (route.name === 'topic') return 't/' + route.id;
  if (route.name === 'goal') return 't/' + route.id + '/goal';
  if (route.name === 'probe') return 't/' + route.id + '/probe';
  if (route.name === 'plan') return 't/' + route.id + '/plan';
  if (route.name === 'teach') return 't/' + route.id + '/teach';
  return '';
}
function hashToRoute(hash) {
  const h = (hash || '').replace(/^#?\/?/, '');
  if (!h) return { name: 'topics' };
  if (h === 'settings') return { name: 'settings' };
  if (h === 'memory') return { name: 'memory' };
  const nm = h.match(/^notes(?:\/([\w-]+))?$/);
  if (nm) return nm[1] ? { name: 'notes', id: nm[1] } : { name: 'notes' };
  if (h === 'syllabus') return { name: 'syllabus' };
  // Both halves of the router are required: registering the route in
  // drawScreen alone would make #/poster render Today on load, on refresh and
  // on Back, because boot.js seeds state.route from currentRoute().
  if (h === 'poster') return { name: 'poster' };
  if (h === 'new') return { name: 'newTopic' };
  const pm = h.match(/^pyq(?:\/([a-z]{3,4}-(\d+)))?$/);
  if (h === 'pyq' || pm) {
    if (pm) return { name: 'pyq', chapter: pm[1] + ':' + pm[2] };
    return { name: 'pyq' };
  }
  const m = h.match(/^t\/([\w-]+)(?:\/(goal|probe|plan|teach))?$/);
  if (m) {
    const id = m[1], phase = m[2];
    if (state.topics[id]) {
      if (!phase) return { name: 'topic', id };
      if (phase === 'goal') return { name: 'goal', id };
      if (phase === 'probe') return { name: 'probe', id };
      if (phase === 'plan') return { name: 'plan', id };
      if (phase === 'teach') return { name: 'teach', id };
      return { name: 'topic', id };
    }
  }
  return { name: 'topics' };
}
function currentRoute() {
  return hashToRoute(location.hash);
}
function go(route, { replace = false, skipHistory = false } = {}) {
  // Defensive: if a route references a topic that doesn't exist (deleted,
  // stale bookmark, etc.), send the user to the topics list instead of a
  // blank screen.
  if (route.id && !state.topics[route.id]) {
    route = { name: 'topics' };
    replace = true;
  }
  state.route = route;
  if (!skipHistory) saveState();
  const newHash = '#/' + routeToHash(route);
  if (location.hash !== newHash) {
    if (replace) history.replaceState(null, '', newHash);
    else history.pushState(null, '', newHash);
  }
  render();
  window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => {
  // Browser back/forward — re-render the route the URL says we're on.
  // Don't pushState again; go() with replace=true would loop, so just set
  // state and re-render. The render() dispatcher handles missing topics.
  state.route = currentRoute();
  if (state.route.id && !state.topics[state.route.id]) state.route = { name: 'topics' };
  render();
});

// ─── DOM helpers ───────────────────────────────────────────────────────────
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
function el(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c == null || c === false) continue;
    e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return e;
}
function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

// A self-managing "working…" label that counts elapsed seconds, so a slow model
// reads as visible progress instead of a hang. It goes away two ways, because
// getting this wrong leaves a counter ticking under a finished question:
//   - automatically, the moment its node is detached (any re-render drops it);
//   - explicitly, via finish(), which callers MUST call once the content has
//     arrived — appending the result does NOT remove the label.
function loadingLabel(text) {
  const node = el('div', { class: 'muted loading', text });
  const t0 = Date.now();
  const timer = setInterval(() => {
    if (!node.isConnected) { clearInterval(timer); return; }
    node.textContent = `${text} — ${((Date.now() - t0) / 1000).toFixed(1)}s`;
  }, 100);
  node.finish = () => { clearInterval(timer); if (node.remove) node.remove(); };
  return node;
}

let toastTimer = null;
function toast(msg, kind = 'ok', ms = 3500) {
  const existing = $('.toast'); if (existing) existing.remove();
  const t = el('div', { class: 'toast ' + (kind === 'error' ? 'error' : 'ok'), text: msg });
  document.body.appendChild(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), ms);
}

// ─── Ready chime ───────────────────────────────────────────────────────────
// A short two-note "ding" played when a probe question finishes generating,
// so a learner who tabbed away knows it is ready. Pure Web Audio (no asset
// files); silent when settings.probeChime is off or audio is unavailable.
// Browsers only allow sound after the page has had a user gesture — by the
// time a probe question is generating, the user has already clicked around.
let chimeCtx = null;
function playReadyChime() {
  if (settings.probeChime === false) return;
  try {
    if (!chimeCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      chimeCtx = new AC();
    }
    if (chimeCtx.state === 'suspended') chimeCtx.resume();
    const now = chimeCtx.currentTime;
    const notes = [
      { f: 880, t: 0, d: 0.09 },     // A5
      { f: 1318.5, t: 0.12, d: 0.3 }, // E6
    ];
    for (const n of notes) {
      const osc = chimeCtx.createOscillator();
      const gain = chimeCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = n.f;
      gain.gain.setValueAtTime(0.0001, now + n.t);
      gain.gain.exponentialRampToValueAtTime(0.16, now + n.t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
      osc.connect(gain);
      gain.connect(chimeCtx.destination);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.05);
    }
  } catch {
    // Audio is best-effort — never let a chime break the app.
  }
}

// ─── KaTeX / Mermaid helpers ───────────────────────────────────────────────
// Math fragments arrive in the DOM as <span class="mth" data-tex="…"> markers
// produced by renderInlineMd (below). KaTeX loads asynchronously (defer), so
// typesetting is a deferred pass that can safely run any number of times:
// rendered spans are marked done and never re-parsed. A formula that fails to
// parse keeps its raw LaTeX visible instead of an error block, with a hover
// tooltip. This is the ONLY place math is typeset — no global auto-render.
function typesetMath(root) {
  if (!window.katex || !root || !root.querySelectorAll) return;
  for (const el of root.querySelectorAll('span.mth')) {
    if (el.dataset.done) continue;
    el.dataset.done = '1';
    const tex = el.dataset.tex != null ? el.dataset.tex : el.textContent;
    try {
      katex.render(tex, el, {
        displayMode: el.dataset.disp === '1',
        throwOnError: true,
        strict: false,
      });
    } catch (err) {
      el.classList.add('mth-failed');
      el.title = 'Could not render this LaTeX';
      el.textContent = tex;
      if (window.console) console.warn('[math] ' + (err && err.message), tex);
    }
  }
}
async function renderMermaidIn(root) {
  if (!window.mermaid) return;
  // mermaid v10: mermaid.run() picks up [data-mermaid-source] / .mermaid elements
  // We use a fresh init to keep things simple.
  try {
    mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'loose', flowchart: { curve: 'basis' } });
    const blocks = $$('.mermaid', root).filter(n => !n.dataset.rendered);
    for (const b of blocks) {
      const id = 'mm_' + Math.random().toString(36).slice(2, 9);
      const src = b.textContent;
      b.textContent = '';
      b.dataset.rendered = '1';
      try {
        const { svg } = await mermaid.render(id, src);
        b.innerHTML = svg;
      } catch (e) {
        b.innerHTML = '<pre style="color:#ff7a7a">Mermaid error: ' + escapeHtml(String(e.message || e)) + '\n\n' + escapeHtml(src) + '</pre>';
      }
    }
  } catch (e) {
    console.error(e);
  }
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

// Collapsible block showing the model's raw (unparseable) reply so a
// repeated JSON failure can actually be diagnosed. Returns null when the
// error carries no raw text.
function rawReplyBlock(e) {
  if (!e || !e.raw) return null;
  return el('details', { class: 'small', style: 'margin-top:8px' }, [
    el('summary', { class: 'muted', text: 'Show the model\'s raw reply (this is what it actually returned)' }),
    el('pre', { style: 'max-height:220px; overflow:auto; font-size:11px; margin-top:6px', text: e.raw }),
  ]);
}

