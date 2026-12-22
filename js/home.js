// ─── Render dispatcher ─────────────────────────────────────────────────────
// Tracks the last route we rendered and the topic stub created by the
// "New topic" screen. Used to discard an EMPTY stub when the user leaves
// that screen through browser back/forward (the explicit Back/Cancel buttons
// already discard it themselves).
let lastRenderedRoute = null;
let newTopicStub = null; // { topicId } — set while the New-topic screen owns the route

// Dynamic browser-tab title, so the tab always says where you are.
function pageTitleFor(r) {
  if (r.name === 'topics') return 'Today';
  if (r.name === 'settings') return 'Settings';
  if (r.name === 'newTopic') return 'New topic';
  if (r.name === 'memory') return 'Map';
  if (r.name === 'notes') return 'Notes';
  if (r.name === 'syllabus') return 'Syllabus';
  if (r.name === 'poster') return 'Poster';
  if (r.name === 'pyq') {
    const loc = r.chapter && chapterById(r.chapter);
    return loc ? 'PYQs · ' + loc.chapter.title : 'PYQs';
  }
  if (r.name === 'topic') {
    const t = state.topics[r.id];
    return t ? clipText(t.title, 42) : 'Topics';
  }
  const phase = { goal: 'Goal', probe: 'Probe', plan: 'Plan', teach: 'Teach' }[r.name];
  if (phase) {
    const t = state.topics[r.id];
    return (t ? clipText(t.title, 26) + ' · ' : '') + phase;
  }
  return 'Learner';
}

// ─── Shared chrome ─────────────────────────────────────────────────────────
// The app bar is rendered by the dispatcher for EVERY screen, so the primary
// destinations are always one click away and no screen can forget to add it.
// Before this, only the home screen had it: reaching Notes from Plan meant
// walking back to Today first. Each screen also hand-rolled its own back link +
// breadcrumbs, and those had already drifted (New topic used a different element
// and a different label for the same action).
const NAV_ITEMS = [
  { label: 'Today', route: { name: 'topics' } },
  { label: 'Notes', route: { name: 'notes' } },
  { label: 'Syllabus', route: { name: 'syllabus' } },
  { label: 'Map', route: { name: 'memory' } },
  { label: 'Settings', route: { name: 'settings' } },
];

// Which nav item reads as "you are here". Topic-scoped screens (goal, probe,
// plan, teach, a new topic) belong to Today.
function navLabelFor(r) {
  if (r.name === 'notes') return 'Notes';
  if (r.name === 'syllabus') return 'Syllabus';
  if (r.name === 'memory') return 'Map';
  if (r.name === 'settings') return 'Settings';
  // The poster is a VIEW OF THE SYLLABUS, so it reads as Syllabus rather than
// becoming a sixth nav tab — the desktop bar already needs ~780px for five.
if (r.name === 'pyq' || r.name === 'poster') return 'Syllabus';
  return 'Today';
}

function appBar(active) {
  const row = el('nav', { class: 'nav' });
  for (const item of NAV_ITEMS) {
    row.appendChild(el('a', {
      class: item.label === active ? 'current' : '',
      text: item.label,
      onclick: () => go(item.route),
    }));
  }
  return el('header', { class: 'app-bar' }, [
    el('div', { class: 'brand', title: 'Today', onclick: () => go({ name: 'topics' }) }, [
      el('span', { class: 'brand-dot' }, [el('i')]),
      el('h1', { text: 'Learner' }),
    ]),
    row,
  ]);
}

// One screen header for every screen: back, page title, this screen's actions,
// then breadcrumbs. `back`: undefined = real browser back (Topics as fallback),
// null = no back link, or a route for an explicit destination.
function screenChrome({ crumbs = [], title = null, actions = [], back = undefined, onBack = null } = {}) {
  const line = el('div', { class: 'line' });
  // onBack wins where a screen must do something before leaving — the New topic
  // screen discards an untouched stub on the way out.
  if (onBack) line.appendChild(el('a', { class: 'back-btn', text: '← Back', onclick: (e) => { e.preventDefault(); onBack(); } }));
  else if (back !== null) line.appendChild(back ? backButton(back) : backButton());
  line.appendChild(el('span', { class: 'page-title', text: title || '' }));
  line.appendChild(el('span', { class: 'spacer' }));
  if (actions.length) line.appendChild(el('div', { class: 'actions' }, actions));
  const head = el('div', { class: 'screen-head' }, [line]);
  if (crumbs.length) head.appendChild(nav(crumbs));
  return head;
}

// Remember where you were on each screen so Back lands you where you left off
// rather than snapping to the top.
const scrollMemory = {};
function routeKey(r) {
  if (!r) return '';
  return [r.name, r.id, r.topicId, r.nodeId, r.chapter].filter(Boolean).join('/');
}
function scrollTo(y) {
  try {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo(0, y || 0);
  } catch {}
}

function render() {
  const root = $('#app');
  const r = state.route || currentRoute();
  document.title = 'Learner — ' + pageTitleFor(r);
  // The route as a body attribute, so the stylesheet can treat one screen
  // differently without a screen having to know it is special. The poster is
  // the only user: it drops the app bar so a saved PDF is the sheet rather than
  // a screenshot of a web page. Set here rather than inside renderPoster so it
  // is also cleared when leaving that screen — a stale attribute would keep
  // hiding the nav bar on every other route.
  try { document.body.setAttribute('data-route', r.name || 'topics'); } catch {}
  if (lastRenderedRoute && lastRenderedRoute.name === 'newTopic' && r.name !== 'newTopic') {
    // Left the New-topic screen by a path that doesn't discard the stub
    // itself (browser back/forward, refresh, etc.).
    const stub = newTopicStub && state.topics[newTopicStub.topicId];
    if (stub && !(stub.title || '').trim() && !(stub.description || '').trim() &&
        !(stub.goal.raw || '').trim() && !stub.goal.clarified && !stub.goal.chosen) {
      delete state.topics[stub.id];
      delete state.memory?.[stub.id];
      saveState();
    }
    newTopicStub = null;
  }
  // Bank the outgoing screen's scroll position before it is torn down.
  if (lastRenderedRoute) {
    try { scrollMemory[routeKey(lastRenderedRoute)] = window.scrollY || 0; } catch {}
  }
  lastRenderedRoute = r;
  clear(root);
  root.appendChild(appBar(navLabelFor(r)));
  drawScreen(root, r);
  scrollTo(scrollMemory[routeKey(r)] || 0);
  // Hand the finished DOM to the delight layer. It is loaded as its own script
  // AFTER this one, so the typeof guard is the difference between "decoration"
  // and "the app is broken because a decorative file did not load" — and it is
  // also why fx.js is not allowed to own anything the app reads.
  if (typeof fxAfterRender === 'function') { try { fxAfterRender(); } catch {} }
}

function drawScreen(root, r) {
  if (r.name === 'topics') return renderTopicsList(root);
  if (r.name === 'settings') return renderSettings(root);
  if (r.name === 'newTopic') return renderNewTopic(root);
  if (r.name === 'topic') {
    const t = state.topics[r.id];
    return t ? renderTopicOverview(root, r.id) : go({ name: 'topics' });
  }
  if (r.name === 'goal') {
    const t = state.topics[r.id];
    return t ? renderGoal(root, r.id) : go({ name: 'topics' });
  }
  if (r.name === 'probe') {
    const t = state.topics[r.id];
    return t ? renderProbe(root, r.id) : go({ name: 'topics' });
  }
  if (r.name === 'plan') {
    const t = state.topics[r.id];
    return t ? renderPlan(root, r.id) : go({ name: 'topics' });
  }
  if (r.name === 'teach') {
    const t = state.topics[r.id];
    return t ? renderTeach(root, r.id) : go({ name: 'topics' });
  }
  if (r.name === 'memory') return renderMemory(root);
  if (r.name === 'notes') return renderNotes(root, r.id || null);
  if (r.name === 'syllabus') return renderSyllabusScreen(root);
  if (r.name === 'poster') return renderPoster(root);
  if (r.name === 'pyq') return renderPyqScreen(root, r.chapter || null);
  go({ name: 'topics' });
}

// ─── Screen: Topic overview (a hub) ────────────────────────────────────────
function renderTopicOverview(root, id) {
  const t = getTopic(id); if (!t) return go({ name: 'topics' });
  ensurePlanSyllabusMapping(t);
  const phase = phaseOf(t);
  const grasp = t.grasp || 1;
  root.appendChild(screenChrome({
    back: { name: 'topics' },
    title: t.title || '(untitled)',
    crumbs: [crumb('Topics', { name: 'topics' }), t.title || '(untitled)'],
    // Destructive actions sit in the header, away from the forward actions at
    // the foot of the panel.
    actions: [el('button', { class: 'btn ghost small', onclick: () => {
      if (confirm('Delete this topic? This cannot be undone.')) {
        unregisterTopicSyllabus(id);
        delete state.topics[id];
        delete state.memory?.[id];
        saveState();
        go({ name: 'topics' });
      }
    } }, ['Delete topic'])],
  }));
  root.appendChild(phaseStrip(t));
  root.appendChild(el('div', {}, [
    el('div', { class: 'panel' }, [
      t.description ? el('p', { class: 'muted', text: t.description }) : null,
      // Grasp badge
      el('div', { style: 'margin:8px 0', class: 'row' }, [
        el('span', { class: 'grasp-badge', style: `background:${GRASP_COLORS[grasp]}; color:#0f1115`, text: `${grasp} · ${GRASP_LABELS[grasp]}` }),
        t.manualGrasp ? el('span', { class: 'pill', text: 'manual' }) : null,
        el('details', { class: 'small' }, [
          el('summary', { class: 'muted', text: 'change' }),
          el('div', { class: 'row', style: 'margin-top:6px' }, [
            ...[1, 2, 3, 4, 5].map(l => el('button', { class: 'btn ghost', text: String(l), onclick: () => {
              t.grasp = l; t.manualGrasp = true; saveCurrentTopic(); render();
            } })),
          ]),
          el('div', { style: 'margin-top:6px' }, [
            el('button', { class: 'btn ghost', text: 'Reset to auto', onclick: () => {
              t.manualGrasp = false; computeInitialGrasp(t); render();
            } }),
          ]),
        ]),
        el('span', { class: 'pill ' + (topicDepth(t) === 'jee' ? 'warn' : ''), style: 'margin-left:2px', text: depthLabel(topicDepth(t)) }),
        el('details', { class: 'small' }, [
          el('summary', { class: 'muted', text: 'depth' }),
          el('div', { class: 'row', style: 'margin-top:6px' }, [
            el('button', { class: 'btn ghost', text: 'Undergraduate', onclick: () => setDepth(t, 'undergrad') }),
            el('button', { class: 'btn ghost', text: 'JEE Advanced', onclick: () => setDepth(t, 'jee') }),
          ]),
          el('p', { class: 'muted small', style: 'margin-top:6px', text: 'JEE depth: full derivations, exact conditions, trap-level examples, multi-step checks, automatic content verification. Switching depth on a topic with generated lessons offers to re-author them immediately (it warns first if teaching has started).' }),
        ]),
      ]),
      el('h3', { text: 'Your goal' }),
      el('p', { html: t.goal.clarified ? renderInlineMd(t.goal.clarified) : '<span class="muted">Not set yet.</span>' }),
      el('div', { class: 'row', style: 'margin-top:10px' }, [
        !t.goal.clarified ? el('button', { class: 'btn primary', onclick: () => go({ name: 'goal', id }) }, ['Start: clarify goal →']) : null,
        // Syllabus-assigned topics skip probing by default (the audit +
        // registry already personalized them) — but probing stays one click
        // away for when you want to verify the audit's claim.
        (t.sy && !t.probe.complete && (!t.plan || !t.plan.approved))
          ? el('button', { class: 'btn primary', onclick: () => go({ name: 'plan', id }) }, ['Build the plan → (skip probe)'])
          : null,
        (t.sy && !t.probe.complete && (!t.plan || !t.plan.approved))
          ? el('button', { class: 'btn ghost', onclick: () => go({ name: 'probe', id }) }, ['Probe first instead →'])
          : null,
        (!t.sy && t.goal.clarified && !t.probe.complete) ? el('button', { class: 'btn primary', onclick: () => go({ name: 'probe', id }) }, ['Continue probing →']) : null,
        (t.probe.complete && (!t.plan || !t.plan.approved)) ? el('button', { class: 'btn primary', onclick: () => go({ name: 'plan', id }) }, ['Build the plan →']) : null,
        (t.plan && t.plan.approved) ? el('button', { class: 'btn primary', onclick: () => go({ name: 'teach', id }) }, ['Continue teaching →']) : null,
        (t.plan && t.plan.nodes.some(n => n.status === 'confirmed')) ? el('button', { class: 'btn', onclick: () => go({ name: 'notes', id }) }, ['Your notes']) : null,
      ]),
      phase === 'Done' ? el('p', { style: 'margin-top:10px', class: 'muted small', text: 'All nodes confirmed. 🎉' }) : null,
    ]),
    // Memory summary (if extracted)
    state.memory?.[id] ? el('div', { class: 'panel' }, [
      el('h3', { text: 'What this taught you' }),
      el('p', { class: 'muted small', html: state.memory[id].summary ? renderInlineMd(state.memory[id].summary) : '<span class="muted">(no summary)</span>' }),
      (state.memory[id].concepts || []).length ? el('div', { style: 'margin-top:6px' }, [
        el('div', { class: 'muted small', text: 'Concepts:' }),
        el('div', { style: 'margin-top:4px' }, state.memory[id].concepts.map(c =>
          el('span', { class: 'pill', style: 'margin:2px 4px 2px 0', html: escapeHtml(c.name) + (c.description ? ' — ' + renderInlineMd(c.description, { plain: true }) : '') })
        )),
      ]) : null,
    ]) : null,
    // Syllabus coverage of this topic's lessons (only when a syllabus is loaded)
    coversPanel(t),
  ]));
  typesetMath(root);
}

// ─── Screen: Topics list ───────────────────────────────────────────────────
function clipText(s, n) {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s;
}

function phasePillEl(label) {
  if (label === 'Not started') return el('span', { class: 'pill', text: 'Not started' });
  if (label === 'Probing') return el('span', { class: 'pill info', text: 'Probing' });
  if (label === 'Planning') return el('span', { class: 'pill info', text: 'Planning' });
  if (label === 'Teaching') return el('span', { class: 'pill warn', text: 'Teaching' });
  return el('span', { class: 'pill ok', text: 'Done' });
}

function syllabusCoveragePct() {
  const syl = state.syllabus;
  if (!syl) return { pct: 0, covered: 0, total: 0, subjects: [] };
  const subjects = [];
  let covered = 0, total = 0;
  for (const s of syl.subjects) {
    let c = 0, t = 0;
    for (const ch of s.chapters) {
      for (const it of ch.items) {
        t++;
        if (isItemCovered(it.id)) c++;
      }
    }
    covered += c; total += t;
    subjects.push({
      name: s.name, covered: c, total: t,
      pct: t ? Math.round(c / t * 100) : 0,
      color: SUBJECT_COLORS[s.code] || 'var(--ok)',
    });
  }
  return { pct: total ? Math.round(covered / total * 100) : 0, covered, total, subjects };
}

// A short line above the hero's heading, so the largest type on the page has
// something to sit on. Deliberately dull information: the day, and whether a
// syllabus is driving the course.
function todayLabel() {
  try {
    return new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  } catch {
    return '';
  }
}

function renderHomeHero(syllabusOn) {
  const hero = el('div', { class: 'home-hero' });
  const left = el('div', { class: 'grow' });
  hero.appendChild(left);

  if (!syllabusOn) {
    left.appendChild(el('div', { class: 'hero-kicker' }, [
      el('span', { class: 'kicker-pip' }),
      el('span', { text: 'STUDY SYSTEM // SELF-DIRECTED' }),
    ]));
    left.appendChild(el('h2', { text: 'Your study space' }));
    left.appendChild(el('p', { class: 'lede', text: 'Probe what you know, plan the dependency graph, teach it node by node — or import your JEE syllabus and let the app drive the course for you.' }));
    left.appendChild(el('div', { class: 'row' }, [
      el('button', { class: 'btn home-cta primary', onclick: () => go({ name: 'settings' }) }, ['Import syllabus']),
      el('button', { class: 'btn home-cta', onclick: () => go({ name: 'newTopic' }) }, ['+ New topic']),
    ]));
    return hero;
  }

  left.appendChild(el('div', { class: 'hero-kicker' }, [
    el('span', { class: 'kicker-pip' }),
    el('span', { text: 'ACTIVE MISSION // JEE ADVANCED ROTATION' }),
  ]));
  left.appendChild(el('h2', { text: 'Today' }));
  left.appendChild(el('div', { class: 'hero-date', text: todayLabel() }));

  const step = nextSyllabusStep();
  if (step && step.done) {
    left.appendChild(el('p', { class: 'lede', text: 'Every chapter covered. Revisit any topic\'s notes, restudy anything, or start something new.' }));
    left.appendChild(el('div', { class: 'row' }, [
      el('button', { class: 'btn home-cta primary', onclick: () => go({ name: 'syllabus' }) }, ['Syllabus board']),
      el('button', { class: 'btn home-cta', onclick: () => go({ name: 'newTopic' }) }, ['+ New topic']),
    ]));
  } else if (step && step.topic) {
    left.appendChild(el('p', { class: 'lede', text: `${step.subject.name} · in progress` }));
    left.appendChild(el('div', { class: 'row' }, [
      el('button', { class: 'btn home-cta primary', onclick: () => go({ name: 'teach', id: step.topic.id }) }, [`Continue: ${clipText(step.topic.title, 52)}`]),
      el('button', { class: 'btn home-cta', onclick: () => go({ name: 'syllabus' }) }, ['Syllabus board']),
    ]));
  } else if (step) {
    const partTxt = step.parts > 1 ? ` · part ${step.part}/${step.parts}` : '';
    left.appendChild(el('p', { class: 'lede', text: `${step.subject.name} · ${step.chapter.title}${partTxt}` }));
    left.appendChild(el('div', { class: 'row' }, [
      el('button', { class: 'btn home-cta primary', onclick: () => studyNextInSyllabus() }, ['Study next']),
      el('button', { class: 'btn home-cta', onclick: () => go({ name: 'syllabus' }) }, ['Syllabus board']),
    ]));
  }

  const cov = syllabusCoveragePct();
  const side = el('div', { class: 'hero-side' });

  side.appendChild(el('div', { class: 'line-fig' }, [
    el('div', { class: 'lf-num', 'data-count': String(cov.pct), 'data-suffix': '%', text: cov.pct + '%' }),
    el('div', { class: 'lf-cap', text: 'syllabus covered' }),
  ]));

  const lines = el('div', { class: 'route-lines' });
  for (const bar of cov.subjects) {
    lines.appendChild(el('div', { class: 'route-line' }, [
      el('div', { class: 'rl-head' }, [
        el('span', { class: 'rl-ink', style: `background:${bar.color}` }),
        el('span', { class: 'rl-name', text: bar.name }),
        el('span', { class: 'rl-val', text: `${bar.covered}/${bar.total}` }),
      ]),
      el('div', { class: 'rl-track' }, [
        el('i', { style: `width:${bar.pct}%; background:${bar.color}` }),
      ]),
    ]));
  }
  side.appendChild(lines);
  hero.appendChild(side);
  return hero;
}

function renderTopicsList(root) {
  const syllabusOn = !!state.syllabus;
  root.appendChild(renderHomeHero(syllabusOn));

  // ── Library
  const topics = Object.values(state.topics).sort((a, b) => b.createdAt - a.createdAt);
  const head = el('div', { class: 'library-head' }, [
    el('div', {}, [
      el('h2', { text: 'Your topics' }),
      el('div', { class: 'muted small', text: 'Topological learning nodes & active study frontiers' }),
    ]),
    el('div', { class: 'row' }, [
      topics.length > 0 ? el('span', { class: 'pill', text: topics.length + ' topic' + (topics.length === 1 ? '' : 's') }) : null,
      el('button', { class: 'btn primary', onclick: () => go({ name: 'newTopic' }) }, ['+ New topic']),
    ]),
  ]);
  root.appendChild(head);
  if (topics.length === 0) {
    root.appendChild(el('div', { class: 'panel' }, [el('p', { class: 'muted', html:
      'No topics yet — study something! A topic starts with <i>what you want to learn</i>, probes your level, plans the dependency graph, then teaches it node by node. Or import your syllabus in Settings to let the app build your course for you.' })]));
  } else {
    const list = el('div', { class: 'topic-grid' });
    for (const t of topics) list.appendChild(renderTopicCard(t));
    root.appendChild(list);
  }
}

function renderTopicCard(t) {
  const phaseLabel = phaseOf(t);
  const subj = t.sy && t.sy.subject ? SUBJECT_COLORS[t.sy.subject] : null;
  const card = el('div', {
    class: 'topic-card',
    'data-tilt': '1',
    onclick: () => go({ name: 'topic', id: t.id }),
  });
  if (subj) card.style.borderLeftColor = subj;
  else card.style.borderLeftColor = 'var(--keyline-hi)';

  const topRow = el('div', { class: 'topic-card-top' });
  const subjectName = t.sy ? (t.sy.subject === 'chem' ? 'Chemistry' : t.sy.subject === 'phy' ? 'Physics' : 'Mathematics') : 'General';
  topRow.appendChild(el('span', { class: 'topic-subject-tag', style: subj ? `color:${subj}` : '', text: subjectName }));
  topRow.appendChild(el('div', { class: 'grow' }));
  topRow.appendChild(phasePillEl(phaseLabel));
  card.appendChild(topRow);

  const left = el('div', { class: 'grow' });
  left.appendChild(el('div', { class: 'tt truncate', text: t.title || '(untitled)' }));

  const chips = el('div', { class: 'chip-line' });
  if (topicDepth(t) === 'jee') chips.appendChild(el('span', { class: 'pill warn', text: 'JEE' }));
  if (t.sy) {
    const loc = chapterById(t.sy.chapterId);
    const name = loc ? loc.chapter.title : t.sy.chapterId;
    chips.appendChild(el('span', { class: 'pill info', text: clipText(t.sy.parts > 1 ? name + ' · ' + t.sy.part + '/' + t.sy.parts : name, 46) }));
  }
  if (t.plan && Array.isArray(t.plan.nodes) && t.plan.nodes.length > 0) {
    const strand = el('div', { class: 'topic-strand', title: `${t.plan.nodes.length} learning nodes in plan` });
    for (const n of t.plan.nodes) {
      const isConfirmed = n.status === 'confirmed';
      const isDerived = n.kind === 'derived';
      const pipCls = 'topic-pip' + (isConfirmed ? ' confirmed' : isDerived ? ' derived' : ' unconditional');
      strand.appendChild(el('span', { class: pipCls, title: (n.label || n.id) + (isConfirmed ? ' (confirmed)' : '') }));
    }
    chips.appendChild(strand);
  }
  left.appendChild(chips);

  const goal = t.goal.clarified || t.goal.raw || '';
  if (goal) left.appendChild(el('div', { class: 'sub truncate', text: goal }));
  card.appendChild(left);

  const bottomRow = el('div', { class: 'topic-card-bottom' });
  const meta = el('div', { class: 'topic-meta' });
  meta.appendChild(el('span', { class: 'grasp-badge', style: `background:${GRASP_COLORS[t.grasp || 1]}; color:#0f1115`, text: `L${t.grasp || 1} · ${GRASP_LABELS[t.grasp || 1]}` }));
  if (phaseLabel === 'Teaching' && t.plan && t.plan.approved) {
    const doneN = t.plan.nodes.filter(n => n.status === 'confirmed').length;
    const totalN = t.plan.nodes.length;
    const pct = totalN ? Math.round(doneN / totalN * 100) : 0;
    meta.appendChild(el('div', { class: 'mini-bar' }, [el('i', { style: 'width:' + pct + '%' })]));
    meta.appendChild(el('div', { class: 'muted small', text: `${doneN}/${totalN} confirmed` }));
  } else if (phaseLabel === 'Done') {
    meta.appendChild(el('div', { class: 'muted small', text: '✓ complete' }));
  }
  bottomRow.appendChild(meta);

  bottomRow.appendChild(el('button', { class: 'btn ghost small del', title: 'Delete this topic', text: '✕', onclick: (ev) => {
    ev.stopPropagation();
    if (confirm('Delete this topic?')) { unregisterTopicSyllabus(t.id); delete state.topics[t.id]; delete state.memory?.[t.id]; saveState(); render(); }
  } }));
  card.appendChild(bottomRow);
  return card;
}

function phaseOf(t) {
  if (!t.goal.clarified && !t.goal.raw) return 'Not started';
  // Syllabus-assigned topics go straight to plan generation without probing;
  // they only look "unprobed" until a plan exists.
  if (!t.probe.complete && !(t.sy && t.plan)) return 'Probing';
  if (!t.plan || !t.plan.approved) return 'Planning';
  if (t.plan && t.plan.approved && remainingNodes(t).length > 0) return 'Teaching';
  return 'Done';
}
function remainingNodes(t) {
  if (!t.plan) return [];
  return t.plan.nodes.filter(n => n.status !== 'confirmed');
}

// ─── Screen: Settings ──────────────────────────────────────────────────────
// Five sections instead of one column. The flat version was ~13 sibling
// controls: connection config, study preferences, syllabus data and the button
// that erases everything all read as equals, the reasoning explanation ran
// ~650 characters inline between two selects, and "Reset all data" sat
// immediately right of "Test connection". What every control DOES is
// unchanged — same settings fields, same handlers, same confirms, same hidden
// file inputs, same routes.
function renderSettings(root) {
  root.appendChild(screenChrome({
    back: { name: 'topics' },
    title: 'Settings',
    crumbs: [crumb('Topics', { name: 'topics' }), 'Settings'],
  }));

  const SECTIONS = [
    { id: 'set-connection', label: 'Connection' },
    { id: 'set-study', label: 'Study defaults' },
    { id: 'set-syllabus', label: 'Syllabus' },
    { id: 'set-backup', label: 'Backup' },
    { id: 'set-danger', label: 'Danger zone' },
  ];

  // Status strip first: sync state and the running build used to be loose
  // paragraphs in the middle of the page, competing with the controls.
  const synced = typeof syncStatusText === 'function' && syncAvailable;
  root.appendChild(el('div', { class: 'panel settings-status' }, [
    el('div', { class: 'row' }, [
      el('span', { class: 'pill ' + (synced ? 'ok' : ''), text: synced ? 'Shared data file' : 'This browser only' }),
      el('span', { class: 'small', text: typeof syncStatusText === 'function' ? syncStatusText() : 'Sync layer not loaded.' }),
    ]),
    el('div', { class: 'muted small', text: 'Build ' + LEARNER_BUILD + ' · stored in your browser (localStorage). The key never leaves your machine except to call the API you point at.' }),
    el('details', { class: 'why' }, [
      el('summary', { text: 'Is this the build you just installed?' }),
      el('div', { class: 'body', text: 'If the number above is not the build you just installed, your browser is serving a cached copy of the app — reload with Ctrl+Shift+R.' }),
    ]),
  ]));

  // Jump nav: this page is several screens tall once explanations are open.
  // Real `href="#id"` links (keyboard + screen readers), but the click is
  // intercepted so scrolling never writes a fragment into the URL — the router
  // reads location.hash, and "#set-backup" is not a route.
  const jump = el('nav', { class: 'jump-nav', 'aria-label': 'Jump to a settings section' });
  for (const s of SECTIONS) {
    jump.appendChild(el('a', {
      href: '#' + s.id,
      text: s.label,
      onclick: (e) => {
        e.preventDefault();
        const target = typeof document.getElementById === 'function' ? document.getElementById(s.id) : null;
        if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
    }));
  }
  root.appendChild(jump);

  // ── Connection ───────────────────────────────────────────────────────────
  // Provider presets: point at a known OpenAI-compatible provider without
  // typing URLs/model names by hand. Purely a convenience — the fields
  // below always take any value you type.
  const presetSel = el('select', {});
  presetSel.appendChild(el('option', { value: '', text: 'Custom — type your own URL + model below' }));
  for (const [key, p] of Object.entries(PROVIDER_PRESETS)) {
    presetSel.appendChild(el('option', { value: key, text: p.label }));
  }
  presetSel.value = currentProviderPreset() || '';

  // The test result lands next to the button, so a failure is still readable
  // after the toast has gone; the button is disabled while the call is out.
  const testResult = el('span', { class: 'settings-test-result muted small', role: 'status' });
  const testBtn = el('button', { class: 'btn primary', onclick: async () => {
    testBtn.disabled = true;
    testResult.className = 'settings-test-result muted small';
    testResult.textContent = 'Testing…';
    try {
      await callLLM({ system: 'You are a helpful assistant. Reply with valid JSON.', user: 'Reply with {"ok":true}.', maxTokens: 4000, jsonMode: true });
      testResult.className = 'settings-test-result ok small';
      testResult.textContent = 'Connection OK.';
      toast('Connection OK.', 'ok');
    } catch (e) {
      testResult.className = 'settings-test-result bad small';
      testResult.textContent = 'Failed: ' + e.message;
      toast('Failed: ' + e.message, 'error', 6000);
    } finally {
      testBtn.disabled = false;
    }
  } }, ['Test connection']);

  root.appendChild(el('section', { class: 'panel set-section', id: 'set-connection' }, [
    el('h3', { class: 'set-title', text: 'Connection' }),
    el('p', { class: 'set-hint muted', text: 'Where requests go. Any OpenAI-compatible provider works — OpenAI, DeepSeek, OpenRouter, Ollama, and others.' }),
    field('API key', el('input', { type: 'password', value: settings.apiKey, placeholder: 'Your API key',
      oninput: (e) => { settings.apiKey = e.target.value; saveSettings(); } })),
    field('Provider (optional shortcut)', el('div', {}, [
      presetSel,
      el('div', { class: 'row', style: 'margin-top:6px' }, [
        el('button', { class: 'btn', text: 'Apply preset', onclick: () => {
          const p = PROVIDER_PRESETS[presetSel.value];
          if (!p) return;
          settings.baseUrl = p.baseUrl;
          settings.model = p.model;
          settings.endpoint = ''; // presets all follow the {baseUrl}/chat/completions convention
          saveSettings();
          render();
        } }),
        el('span', { class: 'muted small', text: 'fills in Base URL + Model — never touches your API key' }),
      ]),
    ])),
    field('Base URL', el('input', { type: 'url', value: settings.baseUrl, placeholder: 'any OpenAI-compatible endpoint, e.g. https://api.deepseek.com',
      oninput: (e) => { settings.baseUrl = e.target.value; saveSettings(); } })),
    field('Model', el('input', { type: 'text', value: settings.model, placeholder: 'a model your provider offers, e.g. deepseek-chat',
      oninput: (e) => { settings.model = e.target.value; saveSettings(); } })),
    field('Endpoint override (optional)', el('input', { type: 'text', value: settings.endpoint, placeholder: 'leave blank to use {baseUrl}/chat/completions',
      oninput: (e) => { settings.endpoint = e.target.value; saveSettings(); } })),
    el('div', { class: 'row', style: 'margin-top:14px' }, [testBtn, testResult]),
  ]));

  // ── Study defaults ───────────────────────────────────────────────────────
  const depthField = (() => {
    const depthSel = el('select', {});
    depthSel.appendChild(el('option', { value: 'undergrad', text: 'Undergraduate — standard university level' }));
    depthSel.appendChild(el('option', { value: 'jee', text: 'JEE Advanced — full derivations, trap examples, verification' }));
    depthSel.value = settings.depth === 'jee' ? 'jee' : 'undergrad';
    depthSel.addEventListener('change', () => { settings.depth = depthSel.value; saveSettings(); });
    return field('Default study depth (for new topics)', depthSel);
  })();

  const reasoningField = (() => {
    const sel = el('select', {});
    sel.appendChild(el('option', { value: 'off', text: 'Off — fastest when it lands (~3s), but can ramble and need a retry' }));
    sel.appendChild(el('option', { value: 'low', text: 'Low effort — reliable, shortest reasoning pass (~25s) — default' }));
    sel.appendChild(el('option', { value: 'high', text: 'Full effort — the model\'s own depth (~30s)' }));
    sel.value = settings.quizThinking || 'low';
    sel.addEventListener('change', () => { settings.quizThinking = sel.value; saveSettings(); });
    return el('div', { class: 'field' }, [
      el('label', { text: 'Reasoning for questions (probe + check quizzes)' }),
      sel,
      // Same text as before, one disclosure click away instead of wedged
      // between two selects.
      el('details', { class: 'why' }, [
        el('summary', { text: 'Why these options?' }),
        el('div', { class: 'body', text: thinkingSupported()
          ? 'Measured on a real lesson-sized prompt: High gave clean questions in 30-35s, Low in 22-30s, and Off was 2-3s when it landed but degenerated into visible rambling and truncated in roughly a third of runs. Off is kept because that 3s is an order of magnitude faster — a question that runs away is now detected and retried with reasoning re-enabled for that call, so you never see the broken one. Every question is also checked before it reaches you: one whose keyed answer matches none of its own options is rejected and regenerated. Authoring — plans, lessons, verification, syllabus mapping — ALWAYS reasons in full and is never affected by this setting.'
          : 'Your provider is not known to accept a thinking toggle, so this setting is ignored and requests go out unchanged. Plans, lessons and verification always reason in full regardless.' }),
      ]),
    ]);
  })();

  const chimeField = (() => {
    const chimeBox = el('input', { type: 'checkbox', checked: settings.probeChime !== false,
      onchange: (e) => { settings.probeChime = e.target.checked; saveSettings(); } });
    return el('div', { class: 'field' }, [
      el('label', { class: 'switch' }, [
        chimeBox,
        el('span', { text: 'Chime when a probe question is ready (useful when you tab away)' }),
      ]),
    ]);
  })();

  root.appendChild(el('section', { class: 'panel set-section', id: 'set-study' }, [
    el('h3', { class: 'set-title', text: 'Study defaults' }),
    el('p', { class: 'set-hint muted', text: 'How new topics are taught. Each topic can still override its depth on its own page.' }),
    depthField,
    reasoningField,
    chimeField,
  ]));

  // ── Syllabus ─────────────────────────────────────────────────────────────
  const syllabusField = (() => {
    const hid = el('input', { type: 'file', accept: '.md,.markdown,.txt', style: 'display:none',
      onchange: (e) => importSyllabusFile(e.target.files[0]) });
    const rows = [
      el('div', { class: 'row' }, [
        el('button', { class: 'btn', text: state.syllabus ? 'Replace syllabus file…' : 'Import syllabus file…', onclick: () => hid.click() }),
        state.syllabus ? el('button', { class: 'btn ghost', text: 'Remove syllabus', onclick: () => {
          if (confirm('Remove the syllabus and the learned-items registry?')) { clearAllSyllabus(); saveState(); render(); }
        } }) : null,
        hid,
      ]),
    ];
    // What is actually loaded, spelled out per subject. It used to be one pill
    // whose text ran off the row it shared with the buttons.
    if (state.syllabus) {
      const subs = state.syllabus.subjects || [];
      const chCount = s => (s.chapters || []).length;
      const chapters = subs.reduce((a, s) => a + chCount(s), 0);
      const items = subs.reduce((a, s) => a + (s.chapters || []).reduce((b, c) => b + ((c.items || []).length), 0), 0);
      rows.push(el('div', { class: 'kv' }, [
        el('span', { class: 'k', text: 'Loaded' }),
        ...subs.map(s => el('span', { class: 'pill ok', text: s.name + ' · ' + chCount(s) + ' ch' })),
      ]));
      rows.push(el('div', { class: 'kv' }, [
        el('span', { class: 'k', text: 'Total' }),
        el('span', { class: 'small muted', text: chapters + ' chapters · ' + items + ' syllabus items' }),
      ]));
    } else {
      rows.push(el('p', { class: 'help', text: 'Not loaded — lesson-to-syllabus mapping stays off until you import it.' }));
    }
    return el('div', { class: 'field' }, [
      el('label', { text: 'JEE syllabus file (markdown: ## subjects, ### numbered chapters, - items)' }),
      ...rows,
    ]);
  })();

  root.appendChild(el('section', { class: 'panel set-section', id: 'set-syllabus' }, [
    el('h3', { class: 'set-title', text: 'Syllabus' }),
    el('p', { class: 'set-hint muted', text: 'Import your JEE syllabus and "Study next" walks its chapters in subject rotation.' }),
    syllabusField,
  ]));

  // ── Backup ───────────────────────────────────────────────────────────────
  const backupField = (() => {
    const hid = el('input', { type: 'file', id: 'importFile', accept: '.json', style: 'display:none',
      onchange: (e) => importAll(e.target.files[0]) });
    return el('div', { class: 'field' }, [
      el('label', { text: 'Backup (topics, memory, syllabus registry)' }),
      el('div', { class: 'row' }, [
        el('button', { class: 'btn', text: '⇩ Export all data', onclick: () => exportAll() }),
        el('button', { class: 'btn', text: '⇧ Import backup', onclick: () => hid.click() }),
        hid,
      ]),
      el('p', { class: 'help', text: 'One JSON file. Importing merges the topics and memory it holds into what you already have — it never deletes anything first.' }),
    ]);
  })();

  root.appendChild(el('section', { class: 'panel set-section', id: 'set-backup' }, [
    el('h3', { class: 'set-title', text: 'Backup' }),
    el('p', { class: 'set-hint muted', text: 'Move your work between browsers, or keep a copy before a big change.' }),
    backupField,
  ]));

  // ── Danger zone ──────────────────────────────────────────────────────────
  // Its own panel, away from "Test connection", in the one colour that does not
  // read as just another button.
  root.appendChild(el('section', { class: 'panel set-section danger-zone', id: 'set-danger' }, [
    el('h3', { class: 'set-title', text: 'Danger zone' }),
    el('p', { class: 'set-hint muted', text: 'This cannot be undone. Export a backup above if you are not sure.' }),
    el('div', { class: 'row' }, [
      el('button', { class: 'btn danger', onclick: () => {
        if (!confirm('Erase ALL local data — topics AND your API key?')) return;
        if (!confirm('Really? This cannot be undone.')) return;
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(SETTINGS_KEY);
        settings = { ...defaultSettings };
        state = { topics: {}, route: { name: 'topics' } };
        go({ name: 'topics' });
        toast('All data erased.', 'ok');
      } }, ['Reset all data']),
      el('span', { class: 'muted small', text: 'Erases every topic, the memory summaries, the syllabus registry and the stored API key.' }),
    ]),
  ]));
}

function field(label, control) {
  return el('div', { class: 'field' }, [el('label', { text: label }), control]);
}
function nav(parts) {
  // parts: array of strings (non-clickable current segment) or {label, to} objects (clickable).
  const e = el('nav', { class: 'crumbs' });
  parts.forEach((p, i) => {
    if (i > 0) e.appendChild(el('span', { class: 'sep', text: '›' }));
    if (typeof p === 'string') e.appendChild(document.createTextNode(p));
    else e.appendChild(p);
  });
  return e;
}
function backLink(label, to) {
  return el('a', { text: label, onclick: () => go(to) });
}
function crumb(label, to) {
  return backLink(label, to);
}
function goBack() {
  // Use the browser's back button if we have history; otherwise fall back to
  // going to the topics list. This makes the "← Back" link work the way the
  // user expects.
  if (history.length > 1) history.back();
  else go({ name: 'topics' });
}
function backButton(to) {
  // A small "← Back" link you can drop anywhere. Defaults to a real browser
  // back, or pass `to` to always go to a specific route.
  if (to) return el('a', { class: 'back-btn', text: '← Back', onclick: () => go(to) });
  return el('a', { class: 'back-btn', text: '← Back', onclick: (e) => { e.preventDefault(); goBack(); } });
}

// ─── Screen: New topic ─────────────────────────────────────────────────────
function renderNewTopic(root) {
  const t = newTopic();
  state.topics[t.id] = t; saveState();
  newTopicStub = { topicId: t.id };

  const titleInput = el('input', { type: 'text', placeholder: 'e.g. How transformers work', value: t.title });
  titleInput.addEventListener('input', () => { t.title = titleInput.value; saveCurrentTopic(); });
  const descInput = el('textarea', { placeholder: 'Anything else you know about what you want — current background, why now, etc. (optional)' });
  descInput.addEventListener('input', () => { t.description = descInput.value; saveCurrentTopic(); });
  const goalInput = el('textarea', { placeholder: 'What do you actually want to walk away with? (Don\'t overthink it — the next step will disambiguate.)' });
  goalInput.addEventListener('input', () => { t.goal.raw = goalInput.value; saveCurrentTopic(); });

  // If the user navigates away from "New topic" without typing anything,
  // discard the empty stub. If they typed something, keep it (so they can
  // come back via the topics list).
  const discardIfEmpty = () => {
    if (!t.title.trim() && !t.description.trim() && !t.goal.raw.trim()) {
      delete state.topics[t.id]; saveState();
    }
  };
  const backToTopics = () => { discardIfEmpty(); newTopicStub = null; go({ name: 'topics' }); };

  root.appendChild(screenChrome({
    onBack: backToTopics,
    title: 'New topic',
    crumbs: [crumb('Topics', { name: 'topics' }), 'New topic'],
  }));
  root.appendChild(el('div', { class: 'panel' }, [
      field('Title', titleInput),
      field('Description (optional)', descInput),
      field('Your learning goal (your words)', goalInput),
      el('p', { class: 'help', text: 'A topic starts here: you will clarify the goal, be probed on what you already know, then get an ordered plan and lessons.' }),
      el('div', { class: 'row', style: 'margin-top:12px' }, [
        el('button', { class: 'btn ghost', onclick: () => {
          if (t.title.trim() || t.description.trim() || t.goal.raw.trim()) {
            if (!confirm('Discard this topic?')) return;
          }
          delete state.topics[t.id]; saveState(); newTopicStub = null; go({ name: 'topics' });
        } }, ['Cancel']),
        el('button', { class: 'btn primary', onclick: async () => {
          if (!t.title.trim()) return toast('Give the topic a title first.', 'error');
          if (!t.goal.raw.trim()) return toast('Tell me, even loosely, what you want to learn.', 'error');
          go({ name: 'goal', id: t.id });
        } }, ['Next: clarify your goal →']),
      ]),
  ]));
}

