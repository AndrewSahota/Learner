// ───────────────────────────────────────────────────────────────────────────
// fx.js — the delight layer.
//
// Everything here is ADDITIVE and OPTIONAL. It owns no state the app needs, it
// stores nothing the app reads, and every entry point is wrapped so that if
// this file fails to load — or throws on an unfamiliar browser — the app keeps
// working exactly as it did before. Nothing here touches state.topics,
// state.memory, the syllabus, the API key or the router; it only decorates
// what render() already produced.
//
// It is loaded as its own <script> (classic, not a module — this project has no
// build step) AFTER home.js so that `render`, `go`, `$` and `el` all exist, and
// it hooks in through one call at the end of render(): fxAfterRender().
//
// What it adds, in rough order of how much it earns its keep:
//   · scroll progress hairline        · staggered scroll reveals
//   · count-up numerals               · conic progress rings
//   · animated progress bars          · cursor spotlight on the app bar
//   · a sliding indicator behind the active nav tab
//   · pointer ripples on buttons      · 3D tilt on cards
//   · ⌘K / Ctrl+K command palette    · a keyboard-shortcut overlay
//   · quiz keyboard answering (1-4, Enter) with a visible hint
//   · a light theme, persisted separately from the synced settings
//   · a confetti burst when a topic is finished
//
// Conventions shared with the rest of the app: no ES modules, one global scope,
// and the class names it creates are namespaced (fx-*, cmdk-*) so a future
// screen cannot collide with them by accident.
// ───────────────────────────────────────────────────────────────────────────

'use strict';

const FX_THEME_KEY = 'learner.theme.v1';
const FX_REDUCED = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ─── Theme ─────────────────────────────────────────────────────────────────
// Deliberately NOT in `settings`. Settings are mirrored to data/learner.json
// and written into every exported backup; a colour preference has no business
// in either. Its own localStorage key keeps it out of both, and keeps
// exportAll()'s "strip anything private" contract untouched.
function fxStoredTheme() {
  try {
    const v = localStorage.getItem(FX_THEME_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch { return null; }
}
function fxApplyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem(FX_THEME_KEY, t); } catch {}
  return t;
}
function fxCurrentTheme() {
  return document.documentElement.getAttribute('data-theme') || 'dark';
}
function fxToggleTheme() {
  const next = fxCurrentTheme() === 'light' ? 'dark' : 'light';
  fxApplyTheme(next);
  // The nav indicator and every conic ring were measured against the old
  // palette; re-measure so nothing is a pixel out.
  try { fxAfterRender(); } catch {}
  toast(next === 'light' ? 'Light theme.' : 'Dark theme.', 'ok', 1600);
  return next;
}

// ─── Easing ────────────────────────────────────────────────────────────────
const easeOutExpo = (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

// The next frame, GUARANTEED. requestAnimationFrame alone is not a scheduler you
// can depend on: a backgrounded or hidden tab, and some headless environments,
// simply never service it — and a tween that never advances is worse than no
// tween at all, because the count-up writes "0%" before it starts. So every
// frame request races a short timeout, and the body runs exactly once either
// way. In a normal browser the rAF wins and the animation is smooth; in a
// starved one it still lands on the correct final state, just without motion.
function fxFrame(fn) {
  let ran = false;
  const go = () => { if (ran) return; ran = true; try { fn(); } catch {} };
  if (typeof requestAnimationFrame === 'function') { try { requestAnimationFrame(go); } catch {} }
  setTimeout(go, 32);
  return go;
}

// Animate one numeric style/text change. Deliberately tiny: a single frame
// request per tween, auto-stopped when the target node leaves the document, so
// a re-render mid-animation can never leave a loop running against a dead node.
//
// The deadline is the important part. A tween that has not reached p=1 by
// duration+300ms is snapped to p=1, so a starved frame loop degrades into an
// instant correct value rather than a frozen intermediate one.
function fxTween(durationMs, onStep, onDone) {
  const t0 = Date.now();
  let alive = true;
  function step() {
    if (!alive) return;
    const p = Math.min(1, (Date.now() - t0) / durationMs);
    try { onStep(p); } catch {}
    if (p < 1) fxFrame(step);
    else { alive = false; try { onDone && onDone(); } catch {} }
  }
  fxFrame(step);
  setTimeout(() => {
    if (!alive) return;
    alive = false;
    try { onStep(1); } catch {}
    try { onDone && onDone(); } catch {}
  }, durationMs + 300);
  return { cancel() { alive = false; } };
}

// ─── Numerals ──────────────────────────────────────────────────────────────
// <span data-count="42" data-suffix="%" data-dec="0">42%</span>
// counts up from zero the first time it is seen. Decimals and suffixes are
// read from the data attributes so the final string is byte-identical to what
// the renderer already produced — a counting animation must never change the
// text, only how it arrives.
function fxCountUp(node) {
  if (node.dataset.fxCounted === '1') return;
  const target = parseFloat(node.dataset.count);
  if (!isFinite(target)) return;
  node.dataset.fxCounted = '1';
  const dec = node.dataset.dec != null ? parseInt(node.dataset.dec, 10) : 0;
  const suffix = node.dataset.suffix || '';
  if (FX_REDUCED()) { node.textContent = target.toFixed(dec) + suffix; return; }
  node.textContent = (0).toFixed(dec) + suffix;
  fxTween(1100, (p) => {
    if (!node.isConnected) return;
    node.textContent = (target * easeOutExpo(p)).toFixed(dec) + suffix;
  });
}

// ─── Progress ──────────────────────────────────────────────────────────────
// Bars: the renderer writes an inline `width:N%`. Re-writing it to 0 and then
// straight back to N is what makes it animate — a transition needs a change
// between two frames, and the element arrives already at its final width.
function fxGrowBars(root) {
  const bars = Array.prototype.slice.call(
    (root || document).querySelectorAll('.subject-bar > i, .mini-bar > i, .fx-bar > i')
  );
  for (const bar of bars) {
    if (bar.dataset.fxGrown === '1') continue;
    const inline = bar.getAttribute('style') || '';
    const m = /width\s*:\s*([0-9.]+)%/.exec(inline);
    if (!m) continue;
    bar.dataset.fxGrown = '1';
    const pct = parseFloat(m[1]);
    if (FX_REDUCED() || pct <= 0) continue;
    bar.style.transition = 'none';
    bar.style.width = '0%';
    void bar.offsetWidth; // force the 0 to be laid out before the target
    bar.style.transition = '';
    bar.style.width = m[1] + '%';
  }
}

// Rings: --pctv is registered with @property in the stylesheet, so setting it
// from 0 to N is a real CSS transition rather than a jump. Browsers without
// @property support just land on the final value — the same degradation as an
// un-animated transition.
//
// The value goes on the ring's .ring-wrap, not on the ring: the sweep and the
// comet that rides its head are siblings, and only a value set on their shared
// ancestor reaches both (the @property is declared with inherits:true).
function fxGrowRings(root) {
  const rings = Array.prototype.slice.call((root || document).querySelectorAll('[data-pct]'));
  for (const ring of rings) {
    if (ring.dataset.fxGrown === '1') continue;
    const pct = parseFloat(ring.dataset.pct);
    if (!isFinite(pct)) continue;
    ring.dataset.fxGrown = '1';
    const host = ring.closest ? (ring.closest('.ring-wrap') || ring) : ring;
    host.style.setProperty('--pctv', '0');
    fxFrame(() => host.style.setProperty('--pctv', String(Math.max(0, Math.min(100, pct)))));
  }
}

// ─── Scroll reveals ────────────────────────────────────────────────────────
// Elements enter as they reach the viewport, parents before children.
//
// The important design decision here is that NOTHING is hidden by default.
// An earlier version marked every target .fx-reveal (opacity: 0) and relied on
// IntersectionObserver to un-hide it, with a 1.6s timeout as a backstop. That
// meant a blank screen on every single navigation for 1.6s whenever the
// observer was slow or unavailable — and a hidden-first design is exactly the
// kind of thing that leaves a blank page in front of someone if the script
// half-runs. So instead:
//
//   1. Anything already at or above the fold is shown SYNCHRONOUSLY, by
//      measuring it, before this function returns. No frame, no timer.
//   2. Only genuinely below-the-fold content is left to wait for the observer.
//   3. A backstop still shows everything after 1.6s, so nothing can be
//      stranded in a hidden state if the observer never fires.
//   4. prefers-reduced-motion never hides anything in the first place.
let fxRevealObserver = null;
function fxObserveReveals(root) {
  // `:not(details)` is load-bearing. A collapsed <details> reports
  // getBoundingClientRect().top as 0, so every closed one looks "at the fold"
  // and gets shown — which is fine — but a note-topic that IS closed reports
  // the same, and revealing its (invisible, zero-height) children is wasted
  // work on a Notes screen with many topics. Excluding them keeps the observer
  // list to things that are actually laid out.
  const targets = Array.prototype.slice.call(
    (root || document).querySelectorAll(
      '.panel:not(.lesson-card):not(.screen-head):not(details), .topic-card, .node-card, .stat, .library-head, .home-hero'
    )
  );
  if (!targets.length) return;
  const show = (n) => { if (n) n.classList.add('fx-in'); };
  const below = [];

  for (const n of targets) {
    // Measure first, decide second. A target with no layout yet (detached, or
    // inside a collapsed <details>) counts as above-the-fold — being wrong that
    // way costs one un-animated card, whereas being wrong the other way costs
    // an invisible one.
    let top = -1;
    try { top = n.getBoundingClientRect().top; } catch {}
    const hidden = top > (typeof window !== 'undefined' ? window.innerHeight || 0 : 0);
    if (hidden) { n.classList.add('fx-reveal'); below.push(n); }
    else show(n);
  }
  if (!below.length) return;

  if (FX_REDUCED() || typeof IntersectionObserver !== 'function') {
    for (const n of below) show(n);
    return;
  }
  if (!fxRevealObserver) {
    fxRevealObserver = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('fx-in');
        fxRevealObserver.unobserve(e.target);
      }
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.02 });
  }
  for (const n of below) fxRevealObserver.observe(n);
  setTimeout(() => { for (const n of below) show(n); }, 1600);
}

// ─── Pointer: ripple, tilt, spotlight ──────────────────────────────────────
// Ripples are one delegated listener, not one per button, and the nodes they
// create remove themselves. Every host needs position:relative + overflow
// hidden, which the stylesheet guarantees for .btn / .quiz-opt / .fork-opt.
function fxInitRipple() {
  if (typeof document === 'undefined' || document.__fxRipple) return;
  document.__fxRipple = true;
  document.addEventListener('pointerdown', (e) => {
    if (FX_REDUCED() || e.button) return;
    const host = e.target && e.target.closest ? e.target.closest('.btn, .quiz-opt, .fork-opt') : null;
    if (!host) return;
    const r = host.getBoundingClientRect();
    const d = Math.max(r.width, r.height) * 1.15;
    const s = document.createElement('span');
    s.className = 'fx-ripple';
    s.style.left = (e.clientX - r.left - d / 2) + 'px';
    s.style.top = (e.clientY - r.top - d / 2) + 'px';
    s.style.width = d + 'px';
    s.style.height = d + 'px';
    host.appendChild(s);
    setTimeout(() => s.remove(), 700);
  }, { passive: true });
}

// A very small tilt: ±4.5°, perspective on the parent. Enough to feel like the
// card is a physical object under the pointer; any more and long lesson text
// inside it becomes uncomfortable to read.
//
// RETIRED IN THE ENAMEL REDESIGN, but deliberately left in place rather than
// deleted. Nothing emits [data-tilt] any more — js/home.js used it on the topic
// card, and a row on a board does not swivel under the pointer. The function
// stays because removing it would mean editing fxInit's call list, and a dead
// no-op that costs one querySelectorAll on render is far cheaper than the risk
// of breaking fx.js's init order (which must stay before boot.js's fxInit call).
// If a future surface genuinely wants a tilt, this is the mechanism, already
// written and already respecting FX_REDUCED.
function fxInitTilt(root) {
  if (FX_REDUCED()) return;
  const cards = Array.prototype.slice.call((root || document).querySelectorAll('[data-tilt], .topic-card, .node-card'));
  for (const c of cards) {
    if (c.__fxTilt) continue;
    c.__fxTilt = true;
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      c.style.transition = 'none';
      c.style.setProperty('--tilt-x', (-py * 3.8).toFixed(2) + 'deg');
      c.style.setProperty('--tilt-y', (px * 3.8).toFixed(2) + 'deg');
      c.style.setProperty('--sheen-x', ((px + 0.5) * 100).toFixed(1) + '%');
      c.style.setProperty('--sheen-y', ((py + 0.5) * 100).toFixed(1) + '%');
    });
    c.addEventListener('pointerleave', () => {
      c.style.transition = 'transform 360ms var(--e-spring-fluid), --sheen-x 360ms, --sheen-y 360ms';
      c.style.setProperty('--tilt-x', '0deg');
      c.style.setProperty('--tilt-y', '0deg');
      c.style.setProperty('--sheen-x', '50%');
      c.style.setProperty('--sheen-y', '50%');
    });
  }
}

// ─── Magnetic buttons ──────────────────────────────────────────────────────
// Primary actions and key tools attract slightly towards the cursor when hovered.
function fxInitMagnetic(root) {
  if (FX_REDUCED()) return;
  const elements = Array.prototype.slice.call(
    (root || document).querySelectorAll('.btn.primary, .home-cta, .focus-btn, .pal-btn, .notes-tab-btn, .syl-track-tab')
  );
  for (const b of elements) {
    if (b.__fxMag) continue;
    b.__fxMag = true;
    b.addEventListener('pointermove', (e) => {
      const r = b.getBoundingClientRect();
      const x = e.clientX - (r.left + r.width / 2);
      const y = e.clientY - (r.top + r.height / 2);
      b.style.transition = 'none';
      b.style.transform = `translate(${(x * 0.22).toFixed(1)}px, ${(y * 0.22).toFixed(1)}px)`;
    });
    b.addEventListener('pointerleave', () => {
      b.style.transition = 'transform 380ms var(--e-spring)';
      b.style.transform = 'translate(0px, 0px)';
    });
  }
}

// The app bar's glass gets a highlight that follows the pointer, plus the
// nav indicator. Both are recomputed after every render because the app bar is
// rebuilt from scratch each time.
function fxDressAppBar(root) {
  const bar = (root || document).querySelector('header.app-bar');
  if (!bar) return;

  // ── tools: focus mode, theme toggle, command palette
  if (!bar.querySelector('.app-tools')) {
    const tools = document.createElement('div');
    tools.className = 'app-tools';

    // Focus mode. First because it is the one that changes the page, and
    // because the reader is the surface this app actually spends its time on.
    const focusBtn = document.createElement('button');
    focusBtn.className = 'icon-btn focus-btn';
    focusBtn.type = 'button';
    focusBtn.title = 'Focus mode — lesson only, no navigation (press F)';
    focusBtn.setAttribute('aria-label', 'Toggle focus mode');
    focusBtn.innerHTML = '<span class="focus-glyph" aria-hidden="true"></span>';
    focusBtn.addEventListener('click', () => fxToggleFocus());

    const themeBtn = document.createElement('button');
    themeBtn.className = 'icon-btn';
    themeBtn.type = 'button';
    themeBtn.title = 'Switch between the dark and light theme';
    themeBtn.setAttribute('aria-label', 'Switch theme');
    themeBtn.addEventListener('click', () => fxToggleTheme());

    const palBtn = document.createElement('button');
    palBtn.className = 'icon-btn pal-btn';
    palBtn.type = 'button';
    palBtn.title = 'Jump anywhere — or press Ctrl+K';
    palBtn.setAttribute('aria-label', 'Open the command palette');
    palBtn.innerHTML = '<span class="pal-glyph" aria-hidden="true"></span><span class="pal-key">K</span>';
    palBtn.addEventListener('click', () => fxOpenPalette());

    tools.appendChild(focusBtn);
    tools.appendChild(themeBtn);
    tools.appendChild(palBtn);
    bar.insertBefore(tools, bar.querySelector('.nav'));
  }
  const themeBtn = bar.querySelector('.app-tools .icon-btn:not(.focus-btn):not(.pal-btn)');

  // ── sliding indicator behind the active nav tab
  const nav = bar.querySelector('.nav');
  if (!nav) return;
  let ind = nav.querySelector('.nav-ind');
  if (!ind) {
    ind = document.createElement('span');
    ind.className = 'nav-ind';
    ind.setAttribute('aria-hidden', 'true');
    nav.insertBefore(ind, nav.firstChild);
  }
  const place = () => {
    const cur = nav.querySelector('a.current');
    if (!cur || !cur.isConnected) { ind.style.opacity = '0'; return; }
    const nr = nav.getBoundingClientRect();
    const cr = cur.getBoundingClientRect();
    // Width and position are set together on the SAME element and both are
    // transitioned, so the pill grows and slides as one object. (An earlier
    // version transitioned only `transform` and set the width instantly, which
    // read as the pill snapping to full width and then sliding — the exact
    // opposite of the intended effect.)
    //
    // The width transition is a layout property, so it is the one place in this
    // file that pays for it. It is a single absolutely-positioned element with
    // no siblings to reflow, inside a nav of five links; measured cost is
    // negligible, and the alternative (a scaleX strip) cannot produce a
    // pill-shaped fill whose corner radius stays circular as it grows.
    ind.style.width = cr.width + 'px';
    ind.style.opacity = '1';
    ind.style.transform = 'translateX(' + (cr.left - nr.left).toFixed(1) + 'px)';
  };
  if (FX_REDUCED()) { ind.style.opacity = '0'; return; }
  // Measure synchronously first, then twice more on the next frames. The
  // synchronous pass alone is enough in almost every case; the frame passes
  // exist for the one that matters — a bar inserted this tick, whose layout the
  // browser has not flushed yet, and where a zero-width indicator would be
  // left sitting under the wrong tab. fxFrame guarantees they happen even where
  // rAF is starved.
  place();
  fxFrame(() => { place(); fxFrame(place); });
  if (!bar.__fxSpot) {
    bar.__fxSpot = true;
    bar.addEventListener('pointermove', (e) => {
      const r = bar.getBoundingClientRect();
      bar.style.setProperty('--mx', (((e.clientX - r.left) / r.width) * 100).toFixed(1) + '%');
      bar.style.setProperty('--my', (((e.clientY - r.top) / r.height) * 100).toFixed(1) + '%');
    });
  }
}

// ─── Scroll anchor offset ──────────────────────────────────────────────────
// The Settings jump-nav and the lesson's own sub-headings scroll themselves into
// view, and both use scroll-margin-top so the target does not land underneath
// the sticky app bar. A hard-coded pixel offset is only correct at one zoom
// level: at 200% the bar is twice as tall and every anchored heading ends up
// hidden behind it. So the offset is derived from the bar's real height plus
// its gap from the top of the viewport, and re-derived whenever the bar is
// rebuilt or the window resizes.
let fxAnchorRaf = 0;
function fxUpdateScrollAnchors() {
  const bar = document.querySelector('header.app-bar');
  if (!bar) return;
  let h = 0;
  try { h = bar.getBoundingClientRect().height; } catch {}
  if (!h) return;
  const gap = 14; // the bar's own `top`, plus breathing room
  const px = Math.round(h + gap + 12);
  if (px === fxAnchorPx) return;
  fxAnchorPx = px;
  document.documentElement.style.setProperty('--anchor-offset', px + 'px');
}
let fxAnchorPx = 0;

// ─── Scroll progress hairline ──────────────────────────────────────────────
// Lives outside #app on purpose: #app is torn down and rebuilt on every route
// change, and this must survive that.
function fxInitScrollProgress() {
  if (typeof document === 'undefined' || document.__fxScroll) return;
  document.__fxScroll = true;
  const bar = document.createElement('div');
  bar.className = 'fx-scroll';
  bar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bar);
  let queued = false;
  const paint = () => {
    queued = false;
    const h = document.documentElement.scrollHeight - window.innerHeight;
    const pct = h > 0 ? Math.max(0, Math.min(1, window.scrollY / h)) : 0;
    bar.style.transform = 'scaleX(' + pct.toFixed(4) + ')';
  };
  window.addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    fxFrame(paint);
  }, { passive: true });
  window.addEventListener('resize', () => { paint(); fxUpdateScrollAnchors(); }, { passive: true });
  paint();
  fxUpdateScrollAnchors();
}

// ─── Quiz keyboard support ─────────────────────────────────────────────────
// Deliberately conservative: number keys only act for a short window after the
// pointer was last inside the quiz. Otherwise a learner reading a long lesson
// and idly tapping "2" would silently answer a question they never read.
let fxQuizKeyUntil = 0;
function fxBindQuizKeys(root) {
  for (const opts of Array.prototype.slice.call((root || document).querySelectorAll('.quiz-opts'))) {
    if (opts.__fxKeys) continue;
    opts.__fxKeys = true;
    opts.addEventListener('pointerdown', () => { fxQuizKeyUntil = Date.now() + 2500; }, { capture: true });
  }
}
function fxIsTyping() {
  const a = document.activeElement;
  if (!a) return false;
  const tag = (a.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || a.isContentEditable === true;
}
function fxQuizKeys(e) {
  if (e.metaKey || e.ctrlKey || e.altKey || fxIsTyping()) return false;
  if (Date.now() > fxQuizKeyUntil) return false;
  const opts = document.querySelector('.quiz-opts');
  if (!opts) return false;
  const btns = Array.prototype.slice.call(opts.querySelectorAll('.quiz-opt'));
  if (!btns.length) return false;
  if (e.key >= '1' && e.key <= '9') {
    const b = btns[parseInt(e.key, 10) - 1];
    if (b) { b.click(); fxQuizKeyUntil = Date.now() + 2500; return true; }
    return false;
  }
  if (e.key === 'Enter') {
    const submit = document.querySelector('.quiz-actions, .row .btn.primary');
    // Only the not-yet-submitted Submit button, never the post-answer "Next".
    const s = Array.prototype.slice.call(document.querySelectorAll('.btn.primary'))
      .find(b => b.textContent.trim() === 'Submit' && !b.disabled);
    if (s) { s.click(); return true; }
    return false;
  }
  return false;
}

// One hint chip per quiz, added after render. Purely informational.
function fxBindQuizHints(root) {
  for (const opts of Array.prototype.slice.call((root || document).querySelectorAll('.quiz-opts'))) {
    const host = opts.closest('.panel, .lesson-card') || opts.parentNode;
    if (!host || host.__fxHint || opts.nextElementSibling) continue;
    const hint = document.createElement('div');
    hint.className = 'fx-hint';
    hint.innerHTML = '<b>1–4</b> choose · <b>Enter</b> submit · <b>1–4</b> again to change';
    opts.insertAdjacentElement('afterend', hint);
    host.__fxHint = true;
  }
}

// ─── Confetti ──────────────────────────────────────────────────────────────
// A single shared canvas, created on first use and reused. Restrained on
// purpose: ~70 pieces, two shapes, no sound. It fires once per finished topic
// per session (see fxCelebrateOnce) so a re-render cannot machine-gun it.
let fxCanvas = null;
function fxCelebrate(opts) {
  if (FX_REDUCED()) return;
  if (typeof document === 'undefined') return;
  const o = typeof opts === 'number' ? { count: opts } : (opts || {});
  if (!fxCanvas || !fxCanvas.isConnected) {
    fxCanvas = document.createElement('canvas');
    fxCanvas.className = 'fx-confetti';
    fxCanvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(fxCanvas);
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = fxCanvas.clientWidth, H = fxCanvas.clientHeight;
  fxCanvas.width = Math.max(1, Math.round(W * dpr));
  fxCanvas.height = Math.max(1, Math.round(H * dpr));
  const ctx = fxCanvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const colors = o.colors || ['#6cb8ff', '#a78bfa', '#ff8ac0', '#4ade9b', '#fbbf5c'];
  const N = o.count || 70;
  const ox = o.x != null ? o.x : W / 2;
  const oy = o.y != null ? o.y : H * 0.34;
  const parts = [];
  for (let i = 0; i < N; i++) {
    const a = (-Math.PI / 2) + (Math.random() - 0.5) * 2.1;
    const sp = 7 + Math.random() * 15;
    parts.push({
      x: ox + (Math.random() - 0.5) * 40,
      y: oy + (Math.random() - 0.5) * 24,
      vx: Math.cos(a) * sp * (0.7 + Math.random() * 0.7),
      vy: Math.sin(a) * sp,
      w: 5 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.34,
      round: Math.random() < 0.28,
      c: colors[(Math.random() * colors.length) | 0],
      life: 0,
      ttl: 90 + Math.random() * 60,
    });
  }
  let raf = null;
  function clear() { try { ctx.clearRect(0, 0, W, H); } catch {} }
  function frame() {
    ctx.clearRect(0, 0, W, H);
    let alive = 0;
    for (const p of parts) {
      p.life++;
      p.vy += 0.34;            // gravity
      p.vx *= 0.992;           // drag
      p.vy *= 0.992;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      const fade = Math.max(0, 1 - Math.max(0, p.life - p.ttl * 0.55) / (p.ttl * 0.45));
      if (fade <= 0) continue;
      alive++;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.c;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }
    if (alive > 0) raf = requestAnimationFrame(frame);
    else { clear(); if (raf) cancelAnimationFrame(raf); }
  }
  raf = requestAnimationFrame(frame);
  // Hard stop. If frames stop being serviced mid-burst, a frozen half-drawn
  // confetti overlay would sit on top of the page forever — the one piece of
  // this file that can actively obstruct the app. Six seconds is well past the
  // longest particle's life, so this only ever fires in a degraded environment.
  setTimeout(() => { if (raf) { cancelAnimationFrame(raf); raf = null; } clear(); }, 6000);
}

const fxCelebrated = {};
function fxCelebrateOnce(key, opts) {
  if (!key) { fxCelebrate(opts); return; }
  if (fxCelebrated[key]) return;
  fxCelebrated[key] = true;
  // One beat after paint, so the burst reads as celebrating the panel the
  // learner is looking at rather than firing before anything is visible.
  setTimeout(() => fxCelebrate(opts), 260);
}

// ─── Focus mode ───────────────────────────────────────────────────────────
// A reading surface for the lesson. This app spends most of its time on one
// screen showing one long derivation, and that screen also carries an app bar,
// a stepper, a context header, an outline panel and a quiz. Focus mode hides
// the navigation and keeps the writing — which is the single highest-value
// surface in the product, and the reason someone comes back to it.
//
// Invariants, in priority order:
//   1. The lesson card is NEVER hidden, at any viewport, in either theme.
//   2. Everything hidden is chrome, and each is still reachable by keyboard or
//      the palette, so nothing becomes unreachable.
//   3. Esc always exits, so a learner who cannot find the button is not stuck.
const FX_FOCUS_KEY = 'learner.focus.v1';
function fxIsFocus() {
  return document.documentElement.classList.contains('fx-focus');
}
function fxSetFocus(on, announce) {
  const next = !!on;
  document.documentElement.classList.toggle('fx-focus', next);
  try { localStorage.setItem(FX_FOCUS_KEY, next ? '1' : '0'); } catch {}
  const btn = document.querySelector('.focus-btn');
  if (btn) {
    btn.classList.toggle('on', next);
    btn.setAttribute('aria-pressed', next ? 'true' : 'false');
    btn.title = next ? 'Leave focus mode (press F or Esc)' : 'Focus mode — lesson only, no navigation (press F)';
  }
  if (announce) toast(next ? 'Focus mode — press Esc or F to leave.' : 'Back to normal.', 'ok', 1800);
  return next;
}
function fxToggleFocus() { return fxSetFocus(!fxIsFocus(), true); }

// ─── Overlays: command palette + shortcuts ─────────────────────────────────
let fxOverlay = null;
function fxCloseOverlay() {
  if (!fxOverlay) return;
  const o = fxOverlay;
  fxOverlay = null;
  o.style.opacity = '0';
  setTimeout(() => { if (o.parentNode) o.remove(); }, 160);
}
function fxIsOverlayOpen() { return !!fxOverlay; }

function fxMountOverlay(build) {
  fxCloseOverlay();
  const o = document.createElement('div');
  o.className = 'fx-overlay';
  o.setAttribute('role', 'dialog');
  o.setAttribute('aria-modal', 'true');
  document.body.appendChild(o);
  o.addEventListener('pointerdown', (e) => { if (e.target === o) fxCloseOverlay(); });
  fxOverlay = o;
  build(o);
  return o;
}

// Every destination the app can reach, gathered from live data rather than
// hard-coded, so a topic the learner created yesterday is in the palette too.
function fxCommands() {
  const list = [];
  const push = (group, label, run) => list.push({ group, label, run });
  push('Go to', 'Today', () => go({ name: 'topics' }));
  push('Go to', 'Notes', () => go({ name: 'notes' }));
  push('Go to', 'Syllabus', () => go({ name: 'syllabus' }));
  push('Go to', 'Map', () => go({ name: 'memory' }));
  push('Go to', 'Settings', () => go({ name: 'settings' }));
  push('Do', 'New topic', () => go({ name: 'newTopic' }));
  if (typeof studyNextInSyllabus === 'function' && state.syllabus) {
    push('Do', 'Study next in syllabus', () => studyNextInSyllabus());
  }
  push('Do', 'Toggle light / dark theme', () => fxToggleTheme());
  push('Do', 'Keyboard shortcuts', () => fxOpenHelp());
  if (state.syllabus) {
    const step = typeof nextSyllabusStep === 'function' ? nextSyllabusStep() : null;
    if (step && !step.done && step.topic) {
      push('Continue', step.topic.title, () => go({ name: 'teach', id: step.topic.id }));
    }
  }
  const topics = Object.values(state.topics || {}).slice();
  topics.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  for (const t of topics) {
    const label = (t.title || '(untitled)').slice(0, 70);
    push('Topics', label, () => go({ name: 'topic', id: t.id }));
    if (t.plan && t.plan.approved && (t.plan.nodes || []).some(n => n.status === 'confirmed')) {
      push('Notes', label, () => go({ name: 'notes', id: t.id }));
    }
  }
  return list;
}

function fxScore(cmd, q) {
  if (!q) return 1;
  const hay = (cmd.label + ' ' + cmd.group).toLowerCase();
  const needle = q.toLowerCase();
  if (hay.indexOf(needle) === 0) return 1000;
  const i = hay.indexOf(needle);
  if (i > 0) return 500 - i;
  // subsequence, so "ntp" still finds "New topic"
  let p = 0, s = 0;
  for (const ch of needle) {
    const j = hay.indexOf(ch, p);
    if (j < 0) return -1;
    s += (j === p ? 2 : 1);
    p = j + 1;
  }
  return s;
}

function fxOpenPalette() {
  if (fxOverlay && fxOverlay.dataset.kind === 'cmdk') { fxCloseOverlay(); return; }
  const all = fxCommands();
  fxMountOverlay((o) => {
    o.dataset.kind = 'cmdk';
    const box = document.createElement('div');
    box.className = 'cmdk';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'cmdk-input';
    input.placeholder = 'Jump to a screen, a topic, or an action…';
    input.setAttribute('aria-label', 'Search commands');
    const list = document.createElement('div');
    list.className = 'cmdk-list';
    box.appendChild(input);
    box.appendChild(list);
    o.appendChild(box);

    let shown = [];
    let sel = 0;

    const draw = () => {
      list.textContent = '';
      if (!shown.length) {
        const e = document.createElement('div');
        e.className = 'cmdk-empty';
        e.textContent = 'Nothing matches that.';
        list.appendChild(e);
        return;
      }
      shown.forEach((c, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cmdk-item' + (i === sel ? ' sel' : '');
        const g = document.createElement('span');
        g.className = 'cmdk-group';
        g.textContent = c.group;
        if (c.group === 'Go to') {
          g.style.color = 'var(--go-t)';
          g.style.borderColor = 'color-mix(in srgb, var(--go) 35%, transparent)';
        } else if (c.group === 'Topics') {
          g.style.color = 'var(--ink-phy-t)';
          g.style.borderColor = 'color-mix(in srgb, var(--ink-phy) 35%, transparent)';
        } else if (c.group === 'Notes') {
          g.style.color = 'var(--ink-chem)';
          g.style.borderColor = 'color-mix(in srgb, var(--ink-chem) 35%, transparent)';
        } else if (c.group === 'Do') {
          g.style.color = 'var(--ink-math-t)';
          g.style.borderColor = 'color-mix(in srgb, var(--ink-math) 35%, transparent)';
        } else if (c.group === 'Continue') {
          g.style.color = 'var(--ok)';
          g.style.borderColor = 'color-mix(in srgb, var(--ok) 35%, transparent)';
        }
        const l = document.createElement('span');
        l.className = 'cmdk-label';
        l.textContent = c.label;
        const arr = document.createElement('span');
        arr.className = 'cmdk-arrow';
        arr.textContent = '→';
        arr.style.marginLeft = 'auto';
        arr.style.opacity = '0.4';
        arr.style.fontSize = '13px';
        b.appendChild(g);
        b.appendChild(l);
        b.appendChild(arr);
        b.addEventListener('click', () => { fxCloseOverlay(); setTimeout(c.run, 10); });
        list.appendChild(b);
      });
      const cur = list.children[sel];
      if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
    };

    const filter = () => {
      const q = input.value.trim();
      shown = all
        .map(c => ({ c, s: fxScore(c, q) }))
        .filter(x => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, 40)
        .map(x => x.c);
      sel = 0;
      draw();
    };

    input.addEventListener('input', filter);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        const c = shown[sel];
        if (c) { fxCloseOverlay(); setTimeout(c.run, 10); }
      } else if (e.key === 'Escape') { e.preventDefault(); fxCloseOverlay(); }
    });
    filter();
    setTimeout(() => input.focus(), 20);
  });
}

const FX_SHORTCUTS = [
  ['Ctrl / ⌘ + K', 'Open the command palette'],
  ['?', 'This list'],
  ['Esc', 'Close a dialog, else leave focus mode'],
  ['F', 'Focus mode — lesson only, no navigation'],
  ['g then t', 'Go to Today'],
  ['g then n', 'Go to Notes'],
  ['g then s', 'Go to Syllabus'],
  ['g then m', 'Go to Map'],
  ['g then c', 'Go to Settings'],
  ['g then p', 'Go to a new topic'],
  ['1 – 4', 'Answer the open quiz (right after you touch it)'],
  ['Enter', 'Submit the open quiz'],
  ['/', 'Jump to the first search box on the page'],
];

function fxOpenHelp() {
  if (fxOverlay && fxOverlay.dataset.kind === 'help') { fxCloseOverlay(); return; }
  fxMountOverlay((o) => {
    o.dataset.kind = 'help';
    const box = document.createElement('div');
    box.className = 'cmdk help';
    const h = document.createElement('div');
    h.className = 'cmdk-title';
    h.textContent = 'Keyboard shortcuts';
    box.appendChild(h);
    const list = document.createElement('div');
    list.className = 'cmdk-list static';
    for (const [k, d] of FX_SHORTCUTS) {
      const row = document.createElement('div');
      row.className = 'cmdk-item static';
      const kb = document.createElement('span');
      kb.className = 'cmdk-group';
      kb.textContent = k;
      const lb = document.createElement('span');
      lb.className = 'cmdk-label';
      lb.textContent = d;
      row.appendChild(kb);
      row.appendChild(lb);
      list.appendChild(row);
    }
    box.appendChild(list);
    const foot = document.createElement('div');
    foot.className = 'cmdk-foot';
    foot.textContent = 'Build ' + (typeof LEARNER_BUILD === 'string' ? LEARNER_BUILD : '?');
    box.appendChild(foot);
    o.appendChild(box);
  });
}

// ─── Global keys ───────────────────────────────────────────────────────────
// `g` is a chord prefix, exactly like vim: press it, then a destination letter.
// The prefix is cleared by any other key so a stray `g` cannot swallow one.
let fxChord = null;
function fxInitKeys() {
  if (typeof document === 'undefined' || document.__fxKeys) return;
  document.__fxKeys = true;
  const GO = {
    t: () => go({ name: 'topics' }),
    n: () => go({ name: 'notes' }),
    s: () => go({ name: 'syllabus' }),
    m: () => go({ name: 'memory' }),
    c: () => go({ name: 'settings' }),
    p: () => go({ name: 'newTopic' }),
  };
  document.addEventListener('keydown', (e) => {
    // Command palette works even while typing — that is the point of it.
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      fxOpenPalette();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (fxQuizKeys(e)) { e.preventDefault(); return; }

    if (fxIsTyping()) return;
    // Esc unwinds one layer at a time: close a dialog, else leave focus mode.
    // Leaving focus mode is the LAST thing Esc does, so it is the first thing
    // it undoes — a learner who is lost must never be more than one key away
    // from seeing the whole page again.
    if (e.key === 'Escape') {
      if (fxIsOverlayOpen()) { fxCloseOverlay(); return; }
      if (fxIsFocus()) { fxSetFocus(false, true); return; }
      return;
    }
    if (e.key === '?' || (e.key === '/' && e.shiftKey)) { e.preventDefault(); fxOpenHelp(); return; }
    if (e.key === '/') {
      const first = document.querySelector('input[type="text"]:not([type="hidden"]), input[type="search"]');
      if (first) { e.preventDefault(); first.focus(); first.select && first.select(); }
      return;
    }
    if (fxChord === 'g') {
      fxChord = null;
      const fn = GO[e.key.toLowerCase()];
      // Any navigation also leaves focus mode, otherwise "g then t" would
      // appear to do nothing — the nav is hidden, so the route would change
      // invisibly and the learner would think the key was broken.
      if (fn) { e.preventDefault(); fxSetFocus(false); fn(); }
      return;
    }
    if (e.key === 'g') { fxChord = 'g'; setTimeout(() => { fxChord = null; }, 1200); return; }
    // F for focus, but only when a lesson is actually on screen — the mode
    // exists for reading, and toggling it on a settings page would be noise.
    if ((e.key === 'f' || e.key === 'F') && document.querySelector('.lesson-card')) {
      e.preventDefault(); fxToggleFocus(); return;
    }
  });
}

// ─── Boot ──────────────────────────────────────────────────────────────────
// Called from render(). Wrapped body: a failure here is invisible by design,
// and the app is completely unaffected by it.
function fxAfterRender() {
  try {
    const root = typeof document !== 'undefined' ? (document.getElementById('app') || document) : null;
    if (!root) return;
    fxGrowBars(root);
    fxGrowRings(root);
    fxCountAll(root);
    fxBindQuizKeys(root);
    fxBindQuizHints(root);
    fxInitTilt(root);
    fxInitMagnetic(root);
    fxObserveReveals(root);
    fxDressAppBar(root);
    // Measure, not guess. Deferred one frame so the freshly built bar has been
    // laid out and reports a real height, and coalesced so a route that
    // re-renders twice does not thrash the property.
    if (!fxAnchorRaf) fxAnchorRaf = setTimeout(() => { fxAnchorRaf = 0; fxUpdateScrollAnchors(); }, 0);
  } catch (e) {
    if (window.console) console.warn('[fx] after-render decoration failed', e);
  }
}
function fxCountAll(root) {
  for (const n of Array.prototype.slice.call(root.querySelectorAll('[data-count]'))) fxCountUp(n);
}

function fxInit() {
  try {
    const stored = fxStoredTheme();
    // No stored preference and no OS preference = keep the dark default the
    // app has always had. Only an explicit light choice (or an OS that asks
    // for light) flips it, so a returning user is never surprised.
    if (stored) fxApplyTheme(stored);
    else if (typeof window.matchMedia === 'function' &&
             window.matchMedia('(prefers-color-scheme: light)').matches) {
      fxApplyTheme('light');
    }
    fxInitScrollProgress();
    fxInitRipple();
    fxInitKeys();
    // Focus mode is a reading preference, not an appearance one, so it gets its
    // own key — and it is restored rather than re-announced, so a reload does
    // not pop a toast at someone who deliberately left it on.
    try { if (localStorage.getItem(FX_FOCUS_KEY) === '1') fxSetFocus(true, false); } catch {}
  } catch (e) {
    if (window.console) console.warn('[fx] init failed', e);
  }
}
