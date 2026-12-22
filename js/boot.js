// ─── Import / Export ───────────────────────────────────────────────────────
function exportAll() {
  // Strip the API key, exactly as the sync layer does. An export is a file the
  // learner keeps, copies or mails to themselves, and the key is meant to stay
  // in the browser that typed it — the shared data file deliberately holds none.
  // importAll() below preserves this browser's key rather than wiping it, so an
  // export/import round trip on the same machine still works with no key in it.
  const shareable = typeof settingsForSync === 'function'
    ? settingsForSync()
    : (() => { const c = { ...settings }; delete c.apiKey; return c; })();
  const blob = new Blob([JSON.stringify({ state, settings: shareable }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'learner-export-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click(); URL.revokeObjectURL(a.href);
}
async function importAll(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (data.state) {
      // Restore the WHOLE state, not just topics + memory. Restoring only
      // those two silently dropped the syllabus, the learned-items registry
      // (syItems) and the subject rotation track — so a backup round trip, or
      // a migration between browsers, quietly lost the learner's coverage
      // history while still looking like it had worked.
      const keepRoute = state.route; // the URL decides where we are now, not the file
      const merged = { ...state, ...data.state };
      // Topics and memory merge rather than replace, so importing one backup
      // cannot wipe unrelated work done since.
      merged.topics = { ...state.topics, ...(data.state.topics || {}) };
      merged.memory = { ...(state.memory || {}), ...(data.state.memory || {}) };
      merged.route = keepRoute;
      state = merged;
    }
    if (data.settings) settings = { ...defaultSettings, ...data.settings, apiKey: settings.apiKey || '' };
    reconcileSyllabusRegistry();
    saveState(); saveSettings();
    toast('Imported.', 'ok'); render();
  } catch (e) { toast('Import failed: ' + e.message, 'error'); }
}

// ─── Boot ──────────────────────────────────────────────────────────────────
mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'loose' });
// KaTeX is loaded with defer, so the very first render pass runs before the
// library exists. Re-typeset everything once it is actually available; every
// later render() typesets its own subtree.
document.addEventListener('DOMContentLoaded', () => {
  if (!window.katex) console.warn('KaTeX did not load (offline?) — LaTeX will show as raw text.');
  typesetMath(document.body);
});
// Dev aid: expose the renderer for headless verification (?devtest=1).
if (location.search.indexOf('devtest') >= 0) {
  window.__learnerTest = {
    renderInlineMd: renderInlineMd,
    typesetMath: typesetMath,
    renderQuiz: renderQuiz,
  };
}
// Say which build is running. With no build step and a browser cache in play,
// this is the quickest way to tell a real bug from stale code.
console.info('[Learner] build ' + LEARNER_BUILD + ' — if this is not the build you installed, hard-reload with Ctrl+Shift+R.');

// The delight layer's one-time setup: the stored theme, the scroll-progress
// hairline, the delegated ripple listener and the keyboard shortcuts. Loaded
// after this file, so it is only reachable through the typeof guard — and it
// owns nothing the app reads, so a failure here costs decoration, not function.
if (typeof fxInit === 'function') { try { fxInit(); } catch (e) { console.warn('[Learner] fx init failed:', e && e.message); } }

// Adopt the shared data file BEFORE the first paint, so a browser that is
// behind does not flash stale content first. When there is no server this
// resolves immediately and the app runs exactly as it did from disk.
(async () => {
  if (typeof syncStart === 'function') {
    try { await syncStart(); } catch (e) { console.warn('[Learner] sync start failed:', e && e.message); }
  }
  state.route = currentRoute();
  go(state.route, { replace: true });
})();

