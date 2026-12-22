// ─── Syllabus driver ───────────────────────────────────────────────────────
// Turns the parsed syllabus into a course the app drives: audit what you
// know, then "Study next" creates chapter-part topics (big chapters split
// into consecutive parts), rotates between the two subject tracks, and
// completing a part registers its syllabus items as learned.
//
// Aware, not a fence: every "next" is a suggestion; any chapter is one click
// away; probing is always available for a topic before its plan is built.

const SYL_MAX_PART = 6;   // items per chapter part (chunk size)
const SYL_MIN_TAIL = 3;   // a trailing part shorter than this merges into the previous

// Which chapters are expanded on the board. Deliberately module-local, NOT on
// `state`: it is transient view state, and `state` is mirrored to
// data/learner.json and written into every exported backup.
//
// It has to exist because the board's registry buttons ("Know", "Undo",
// "Unlearn") all end in render(), and render() clears #app and rebuilds it —
// so a bare <details> with no remembered open state slams shut on every click,
// which read as "the board closed and reset". Restoring `open` also stops the
// bogus scroll restore in render(), which was re-applying the pre-collapse
// scrollY to a page that had just become much shorter.
const SYL_OPEN_CHAPTERS = new Set();
let sylFilterSubject = 'all';
let sylSearchQuery = '';

// ---- chunking -------------------------------------------------------------

function computeChapterParts(chapter) {
  const items = chapter.items || [];
  const n = items.length;
  if (n <= SYL_MAX_PART) return [items.map(i => i.id)];
  const parts = [];
  let i = 0;
  while (i < n) {
    const take = Math.min(SYL_MAX_PART, n - i);
    parts.push(items.slice(i, i + take).map(x => x.id));
    i += take;
  }
  if (parts.length > 1 && parts[parts.length - 1].length < SYL_MIN_TAIL) {
    const tail = parts.pop();
    parts[parts.length - 1] = parts[parts.length - 1].concat(tail);
  }
  return parts;
}

function chapterIdOf(subject, chapter) { return subject.code + ':' + chapter.num; }

function chapterById(id) {
  const [code, numStr] = String(id).split(':');
  const subj = state.syllabus && state.syllabus.subjects.find(s => s.code === code);
  if (!subj) return null;
  const chapter = subj.chapters.find(c => String(c.num) === String(numStr));
  return chapter ? { subject: subj, chapter } : null;
}

// ---- item state -----------------------------------------------------------

function syRec(itemId) { return syRegistry()[itemId]; }

function isItemCovered(itemId) {
  const r = syRec(itemId);
  return !!r && (r.known === true || (Array.isArray(r.learnedIn) && r.learnedIn.length > 0));
}

function makeSyRec(loc, id) {
  return {
    id,
    name: syllabusItemName(loc.item.text),
    subject: loc.subject.code,
    chapter: loc.chapter.title,
    text: loc.item.text,
    mastery: 0,
    known: false,
    learnedIn: [],
  };
}

// "I know this" audit marking. Prior knowledge = level 2, no topic created.
function markItemKnown(itemId, val) {
  if (!state.syllabus) return;
  const loc = syllabusLookup(itemId);
  if (!loc) return;
  const reg = syRegistry();
  let rec = reg[itemId];
  if (val) {
    if (!rec) rec = reg[itemId] = makeSyRec(loc, itemId);
    rec.known = true;
    rec.mastery = Math.max(rec.mastery, 2);
  } else if (rec) {
    rec.known = false;
    if (!(Array.isArray(rec.learnedIn) && rec.learnedIn.length)) delete reg[itemId];
    else rec.mastery = Math.max.apply(null, rec.learnedIn.map(l => l.level));
  }
}

function unlearnItem(itemId) {
  const reg = syRegistry();
  delete reg[itemId];
}

function unlearnedItemCount() {
  if (!state.syllabus) return 0;
  let n = 0;
  for (const s of state.syllabus.subjects) {
    for (const c of s.chapters) {
      for (const it of c.items) if (!isItemCovered(it.id)) n++;
    }
  }
  return n;
}

// ---- driver topics --------------------------------------------------------

function topicDone(t) {
  return !!(t && t.plan && t.plan.approved &&
    Array.isArray(t.plan.nodes) && t.plan.nodes.length > 0 &&
    t.plan.nodes.every(n => n.status === 'confirmed'));
}

// Syllabus assignment context injected into plan generation for driver
// topics: the plan must cover every assigned item.
function syllabusAssignmentBlock(t) {
  if (!t || !t.sy || !state.syllabus || !Array.isArray(t.sy.items) || t.sy.items.length === 0) return '';
  const texts = [];
  for (const id of t.sy.items) {
    const loc = syllabusLookup(id);
    if (loc) texts.push(loc.item.text);
  }
  if (texts.length === 0) return '';
  return '\n\nTHIS TOPIC IS A SYLLABUS ASSIGNMENT. The learner must be taught the following syllabus items — structure the plan so EVERY item below is covered by at least one node (use each item\'s own language; prune a node only when two items are truly the same idea, and never drop an item silently):\n' +
    texts.map(x => '- ' + x).join('\n');
}

// totalParts: either the total part COUNT (from nextSyllabusStep) or the
// parts ARRAY (from chapterStudyAction) — normalized defensively.
function createDriverTopic(subject, chapter, partIdx, totalParts, items) {
  const total = typeof totalParts === 'number'
    ? totalParts
    : (Array.isArray(totalParts) ? totalParts.length : 1);
  const single = total === 1;
  const t = newTopic();
  t.title = single ? chapter.title : chapter.title + ' — part ' + (partIdx + 1) + '/' + total;
  const goal = 'Master the syllabus items of ' + subject.name + ' chapter "' + chapter.title + '"' +
    (single ? '' : ' (part ' + (partIdx + 1) + ' of ' + total + ')') + ' at JEE Advanced depth.';
  t.goal.raw = goal;
  t.goal.clarified = goal; // clarify step is skipped for driver topics
  t.depth = 'jee';
  t.sy = { chapterId: chapterIdOf(subject, chapter), subject: subject.code, part: partIdx + 1, parts: total, items };
  state.topics[t.id] = t;
  saveCurrentTopic();
  return t;
}

// First actionable step for one chapter: continue an active part topic,
// create the next part topic, or nothing (chapter fully covered).
function chapterStudyAction(subject, chapter) {
  const cid = chapterIdOf(subject, chapter);
  const parts = computeChapterParts(chapter);
  for (let pi = 0; pi < parts.length; pi++) {
    if (!parts[pi].some(id => !isItemCovered(id))) continue;
    const active = Object.values(state.topics).find(t =>
      t.sy && t.sy.chapterId === cid && t.sy.part === pi + 1 && !topicDone(t));
    if (active) return { continue: active };
    return { create: { subject, chapter, partIdx: pi, parts, items: parts[pi] } };
  }
  return { done: true };
}

// Next suggested step, rotating between the subject tracks. Returns a
// NORMALIZED object (all consumers read the same shape):
//   { code, subject, chapter, part, parts, topic }            -> continue that topic
//   { code, subject, chapter, part, parts, partIdx, items }   -> create a part topic
//   { done: true }
function nextSyllabusStep() {
  if (!state.syllabus) return null;
  const codes = state.syllabus.subjects.map(s => s.code);
  const hasUnlearned = codes.filter(c => state.syllabus.subjects.find(s => s.code === c)
    .chapters.some(ch => ch.items.some(it => !isItemCovered(it.id))));
  if (hasUnlearned.length === 0) return { done: true };

  const last = state.sylTrack && state.sylTrack.last;
  let code;
  if (hasUnlearned.length === 1) {
    code = hasUnlearned[0];
  } else {
    // Rotate through EVERY subject that still has unlearned items, in syllabus
    // order, continuing after whichever one was studied last. The previous
    // "first subject that isn't `last`" form could only ever alternate between
    // the first two subjects, so a third track was unreachable.
    const i = last ? hasUnlearned.indexOf(last) : -1;
    code = i === -1 ? hasUnlearned[0] : hasUnlearned[(i + 1) % hasUnlearned.length];
  }

  const subject = state.syllabus.subjects.find(s => s.code === code);
  for (const chapter of subject.chapters) {
    const cid = chapterIdOf(subject, chapter);
    const parts = computeChapterParts(chapter);
    for (let pi = 0; pi < parts.length; pi++) {
      if (!parts[pi].some(id => !isItemCovered(id))) continue;
      const active = Object.values(state.topics).find(t =>
        t.sy && t.sy.chapterId === cid && t.sy.part === pi + 1 && !topicDone(t));
      if (active) return { code, subject, chapter, part: pi + 1, parts: parts.length, topic: active };
      return { code, subject, chapter, part: pi + 1, parts: parts.length, partIdx: pi, items: parts[pi] };
    }
  }
  return { done: true };
}

// The "Study next →" button behavior.
function studyNextInSyllabus() {
  const step = nextSyllabusStep();
  if (!step) { toast('Import the syllabus file first (Settings).', 'error'); return; }
  if (step.done) { toast('All chapters covered. 🎉', 'ok'); return; }
  if (step.topic) { go({ name: 'teach', id: step.topic.id }); return; }
  const t = createDriverTopic(step.subject, step.chapter, step.partIdx, step.parts, step.items);
  state.sylTrack = { last: step.code, at: Date.now() };
  saveCurrentTopic();
  go({ name: 'plan', id: t.id }); // driver topics skip probing by default
}

// Completion guarantee: finishing a driver topic registers every syllabus
// item its part was assigned, at the topic's level (taught + quiz-checked).
function registerSliceCoverage(topic) {
  if (!state.syllabus || !topic.sy || !Array.isArray(topic.sy.items)) return;
  const reg = syRegistry();
  const level = (topic.grasp || 3) >= 4 ? 4 : 3;
  for (const itemId of topic.sy.items) {
    const loc = syllabusLookup(itemId);
    if (!loc) continue;
    let rec = reg[itemId];
    if (!rec) rec = reg[itemId] = makeSyRec(loc, itemId);
    rec.known = false;
    const seen = rec.learnedIn.find(l => l.topicId === topic.id);
    const row = { topicId: topic.id, nodeId: '(chapter part)', level, at: Date.now() };
    if (seen) Object.assign(seen, row);
    else rec.learnedIn.push(row);
    rec.mastery = Math.max(rec.mastery, level);
  }
}

// ─── The frontier ─────────────────────────────────────────────────────────
//
// "You have covered 7% of the syllabus" is true and useless as a next action.
// The actionable set is much smaller and it is already in the state: chapters
// you have STARTED and not finished, and — inside those — the specific items
// still uncovered. Those are the ones a "Study next" click would pick up, so
// this panel is a preview of that decision rather than a second opinion.
//
// Derived entirely from the syllabus and the registry. No model call, no write.
function syllabusFrontier() {
  if (!state.syllabus) return [];
  const rows = [];
  for (const subject of state.syllabus.subjects) {
    for (const chapter of subject.chapters) {
      const items = chapter.items || [];
      if (!items.length) continue;
      const covered = items.filter(it => isItemCovered(it.id));
      if (!covered.length) continue;                       // never opened
      const open = items.filter(it => !isItemCovered(it.id));
      if (!open.length) continue;                          // finished
      const cid = chapterIdOf(subject, chapter);
      const topics = Object.values(state.topics).filter(t => t.sy && t.sy.chapterId === cid);
      const active = topics.find(t => !topicDone(t)) || null;
      rows.push({ subject, chapter, cid, total: items.length, covered: covered.length, open, topics, active });
    }
  }
  // Most nearly-finished first: the chapter where one more lesson closes it out
  // is worth more than the one that needs six, and ordering by openness is what
  // makes the panel a list of decisions rather than a list of facts.
  rows.sort((a, b) => (b.covered / b.total) - (a.covered / a.total) || b.covered - a.covered);
  return rows;
}

function frontierPanel(step) {
  const rows = syllabusFrontier();
  const panel = el('div', { class: 'panel' });

  panel.appendChild(el('div', { class: 'row between' }, [
    el('h2', { text: 'In progress' }),
    el('span', { class: 'pill ' + (rows.length ? 'info' : 'ok'), text: rows.length ? `${rows.length} chapter${rows.length === 1 ? '' : 's'}` : 'nothing open' }),
  ]));

  if (!rows.length) {
    panel.appendChild(el('p', { class: 'muted small', text: 'Every chapter you have started is finished, or you have not started one yet. “Study next” picks the next untouched chapter in the rotation.' }));
    return panel;
  }

  panel.appendChild(el('p', { class: 'muted small', text:
    'Chapters part-covered, nearest to done first. Each lists what is still uncovered in it, and continues the topic you already have open.' }));

  const ul = el('ul', { class: 'list' });
  for (const r of rows) {
    const ink = SUBJECT_COLORS[r.subject.code] || 'var(--muted)';
    const li = el('li', {});
    li.appendChild(el('div', { class: 'grow' }, [
      el('div', { class: 'row', style: 'gap:8px' }, [
        el('span', { class: 'subject-swatch', style: 'background:' + ink }),
        el('span', { class: 'small', text: `${r.subject.name} · ${r.chapter.num}. ${r.chapter.title}` }),
      ]),
      // The uncovered items, named. A count alone does not tell you what is
      // left; these are the actual lines of the syllabus still open.
      el('ul', { class: 'frontier-items' }, r.open.map(it =>
        el('li', { text: syllabusItemName(it.text) }))),
    ]));
    li.appendChild(el('span', { class: 'pill', text: `${r.covered}/${r.total}` }));
    if (r.active) {
      li.appendChild(el('button', { class: 'btn ghost small', text: 'Continue →', onclick: () => go({ name: 'teach', id: r.active.id }) }));
    } else {
      li.appendChild(el('button', { class: 'btn ghost small', text: 'Open →', onclick: () => go({ name: 'syllabus' }) }));
    }
    ul.appendChild(li);
  }
  panel.appendChild(ul);
  return panel;
}

// ---- the Syllabus screen (board + today's plan) ----------------------------

function renderSyllabusScreen(root) {
  const step = nextSyllabusStep();

  // No syllabus yet: the forward action is the import, which is a body-level
  // panel with its own explanation. It stays there — this early return has no
  // header action to offer, but it must still get the chrome (back + crumbs).
  if (!state.syllabus) {
    root.appendChild(screenChrome({
      back: { name: 'topics' },
      title: 'Syllabus',
      crumbs: [crumb('Topics', { name: 'topics' }), 'Syllabus'],
    }));
    root.appendChild(el('div', { class: 'panel' }, [
      el('h2', { text: 'No syllabus loaded' }),
      el('p', { class: 'muted', text: 'Import your JEE syllabus markdown file in Settings to switch on syllabus-driven studying.' }),
      el('button', { class: 'btn primary', onclick: () => go({ name: 'settings' }) }, ['Open Settings →']),
    ]));
    return;
  }

  // "What do I do next" is answered by exactly one button, and it now sits in
  // the same corner of every screen. Both forms route exactly where the body
  // button did: continue the active topic, or run studyNextInSyllabus().
  const stepActions = [];
  if (step && step.done) {
    // nothing to do — the Today panel reports it as a pill
  } else if (step && step.topic) {
    stepActions.push(el('button', { class: 'btn primary', onclick: () => go({ name: 'teach', id: step.topic.id }) }, [`Continue: ${step.topic.title} →`]));
  } else if (step) {
    const label = `Study next: ${step.subject.name} · ${step.chapter.title}` + (step.parts > 1 ? ` (part ${step.part}/${step.parts})` : '') + ' →';
    stepActions.push(el('button', { class: 'btn primary', onclick: () => studyNextInSyllabus() }, [label]));
  }

  root.appendChild(screenChrome({
    back: { name: 'topics' },
    title: 'Syllabus',
    crumbs: [crumb('Topics', { name: 'topics' }), 'Syllabus'],
    actions: [
      el('button', { class: 'btn ghost small', text: 'Poster →', title: 'The whole syllabus as one printable route map', onclick: () => go({ name: 'poster' }) }),
      ...stepActions,
    ],
  }));

  // ── Today panel
  const today = el('div', { class: 'panel' });
  const todayRow = el('div', { class: 'row', style: 'margin-top:8px' });
  if (step && step.done) {
    todayRow.appendChild(el('span', { class: 'pill ok', text: 'All chapters covered 🎉' }));
  } else {
    // The step itself is now the header action; this line keeps the chapter it
    // refers to visible on the page.
    todayRow.appendChild(el('span', { class: 'muted small', text: step && step.topic
      ? `In progress: ${step.topic.title}`
      : `Next: ${step.subject.name} · ${step.chapter.title}` + (step.parts > 1 ? ` (part ${step.part}/${step.parts})` : '') }));
  }
  today.appendChild(todayRow);
  today.appendChild(el('p', { class: 'muted small', style: 'margin-top:10px' }, [
    'Audit once: open a chapter and mark what you already know ("Know ✓"). Then the driver feeds you the next chapter part; finishing a part registers its items, and you can always probe a topic before its plan instead of skipping straight to it.',
  ]));
  root.appendChild(today);

  // The frontier sits directly under "what next", because it answers the same
  // question at a different resolution: not which chapter comes next in the
  // rotation, but which of the ones already open is closest to closing.
  root.appendChild(frontierPanel(step));

  // ── Mission control subject track switcher & search
  const boardCockpit = el('div', { class: 'panel syl-cockpit' });
  const allSubjs = state.syllabus.subjects;

  const subjStats = allSubjs.map(s => {
    const cov = s.chapters.reduce((a, c) => a + c.items.filter(it => isItemCovered(it.id)).length, 0);
    const tot = s.chapters.reduce((a, c) => a + c.items.length, 0);
    const p = tot ? Math.round((cov / tot) * 100) : 0;
    return { subject: s, covered: cov, total: tot, pct: p };
  });

  const grandTotal = subjStats.reduce((a, s) => a + s.total, 0);
  const grandCovered = subjStats.reduce((a, s) => a + s.covered, 0);
  const grandPct = grandTotal ? Math.round((grandCovered / grandTotal) * 100) : 0;

  const trackSwitcher = el('div', { class: 'syl-track-switcher' });
  const tabDefs = [
    { code: 'all', name: 'All Tracks', covered: grandCovered, total: grandTotal, pct: grandPct, color: '' },
    ...subjStats.map(st => ({
      code: st.subject.code,
      name: st.subject.name,
      covered: st.covered,
      total: st.total,
      pct: st.pct,
      color: (typeof SUBJECT_COLORS !== 'undefined' ? SUBJECT_COLORS[st.subject.code] : '') || 'var(--muted)',
    }))
  ];

  const switcherBtns = [];
  tabDefs.forEach(td => {
    const btn = el('button', {
      type: 'button',
      class: 'syl-track-tab' + (sylFilterSubject === td.code ? ' active' : ''),
      onclick: () => {
        sylFilterSubject = td.code;
        switcherBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        paintBoard();
      }
    }, [
      td.color ? el('span', { class: 'tab-pip', style: `background:${td.color}` }) : null,
      el('span', { class: 'tab-name', text: td.name }),
      el('span', { class: 'tab-telemetry', text: `${td.covered}/${td.total} · ${td.pct}%` }),
    ]);
    switcherBtns.push(btn);
    trackSwitcher.appendChild(btn);
  });

  const searchInput = el('input', {
    type: 'search',
    class: 'syl-search-input',
    placeholder: 'Filter chapters or syllabus topics (e.g. thermodynamics, optics, calculus)…',
    'aria-label': 'Filter syllabus',
  });
  searchInput.value = sylSearchQuery;

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      sylSearchQuery = searchInput.value.trim().toLowerCase();
      paintBoard();
    }, 120);
  });
  searchInput.addEventListener('search', () => {
    sylSearchQuery = searchInput.value.trim().toLowerCase();
    paintBoard();
  });

  boardCockpit.appendChild(trackSwitcher);
  boardCockpit.appendChild(el('div', { style: 'margin-top:12px' }, [searchInput]));
  root.appendChild(boardCockpit);

  const boardHost = el('div', { class: 'syl-board-host' });
  root.appendChild(boardHost);

  function paintBoard() {
    clear(boardHost);
    const q = sylSearchQuery;
    const subjectsToDraw = allSubjs.filter(s => sylFilterSubject === 'all' || s.code === sylFilterSubject);

    let totalMatchedChapters = 0;

    for (const subject of subjectsToDraw) {
      const ink = (typeof SUBJECT_COLORS !== 'undefined' ? SUBJECT_COLORS[subject.code] : null) || 'var(--muted)';
      const chaptersToDraw = subject.chapters.filter(c => {
        if (!q) return true;
        const inTitle = c.title.toLowerCase().includes(q);
        const inNum = String(c.num) === q;
        const inItems = (c.items || []).some(it => it.text.toLowerCase().includes(q));
        return inTitle || inNum || inItems;
      });

      if (!chaptersToDraw.length) continue;
      totalMatchedChapters += chaptersToDraw.length;

      const panel = el('div', { class: 'panel syl-subject-panel' });
      const covered = subject.chapters.reduce((a, c) => a + c.items.filter(it => isItemCovered(it.id)).length, 0);
      const totalItems = subject.chapters.reduce((a, c) => a + c.items.length, 0);

      panel.appendChild(el('div', { class: 'row between' }, [
        el('div', { class: 'row', style: 'gap:8px; align-items:center' }, [
          el('span', { class: 'subject-swatch', style: 'background:' + ink }),
          el('h2', { text: subject.name }),
        ]),
        el('span', { class: 'pill ' + (covered >= totalItems ? 'ok' : 'info'), text: `${covered}/${totalItems} covered` }),
      ]));

      for (const chapter of chaptersToDraw) {
        const cid = chapterIdOf(subject, chapter);
        const chapWrap = el('div', { style: 'margin-top:8px' });
        const headRow = el('div', { class: 'row between' });
        const details = el('details', { class: 'grow' });

        // Auto-expand if explicitly remembered open OR matching a search query
        const matchesInItems = q && (chapter.items || []).some(it => it.text.toLowerCase().includes(q));
        if (SYL_OPEN_CHAPTERS.has(cid) || matchesInItems) details.setAttribute('open', '');

        details.addEventListener('toggle', () => {
          if (details.open) SYL_OPEN_CHAPTERS.add(cid); else SYL_OPEN_CHAPTERS.delete(cid);
        });

        const cCovered = chapter.items.filter(it => isItemCovered(it.id)).length;
        details.appendChild(el('summary', {}, [
          el('span', { text: chapter.num + '. ' + chapter.title }),
          el('span', { class: 'pill ' + (cCovered >= chapter.items.length ? 'ok' : ''), style: 'margin-left:8px', text: `${cCovered}/${chapter.items.length}` }),
        ]));

        const list = el('ul', { class: 'list', style: 'margin-top:8px' });
        for (const it of chapter.items) {
          const rec = syRec(it.id);
          const learnedRows = rec && Array.isArray(rec.learnedIn) ? rec.learnedIn.filter(l => state.topics[l.topicId]) : [];
          const itMatch = q && it.text.toLowerCase().includes(q);

          const li = el('li', { style: itMatch ? 'border-left: 2px solid var(--accent); padding-left: 8px;' : '' }, [
            el('div', { class: 'grow' }, [
              el('div', { class: 'small', text: it.text }),
              learnedRows.length ? el('div', { class: 'row', style: 'margin-top:4px; gap:6px' }, learnedRows.map(l => {
                const t2 = state.topics[l.topicId];
                return el('button', { class: 'btn ghost small', text: `${t2.title || '?'} · lvl ${l.level}`, onclick: () => go({ name: 'topic', id: t2.id }) });
              })) : null,
            ]),
          ]);
          if (rec && rec.known && learnedRows.length === 0) {
            li.appendChild(el('span', { class: 'pill info', text: 'prior knowledge · lvl 2' }));
            li.appendChild(el('button', { class: 'btn ghost', text: 'Undo', onclick: () => { markItemKnown(it.id, false); saveCurrentTopic(); render(); } }));
          } else if (learnedRows.length > 0) {
            li.appendChild(el('span', { class: 'pill ok', text: 'learned' }));
            li.appendChild(el('button', { class: 'btn ghost', text: 'Unlearn', onclick: () => {
              if (confirm('Unlearn this item? It will count as not covered again.')) { unlearnItem(it.id); saveCurrentTopic(); render(); }
            } }));
          } else {
            li.appendChild(el('button', { class: 'btn ghost', text: 'Know ✓', onclick: () => { markItemKnown(it.id, true); saveCurrentTopic(); render(); } }));
          }
          list.appendChild(li);
        }
        details.appendChild(list);

        const action = chapterStudyAction(subject, chapter);
        let chapBtn = null;
        if (action.continue) {
          chapBtn = el('button', { class: 'btn primary small', text: 'Continue →', onclick: () => go({ name: 'teach', id: action.continue.id }) });
        } else if (action.create) {
          const total = action.create.parts.length;
          const label = total === 1 ? 'Study' : `Study part ${action.create.partIdx + 1}/${total}`;
          chapBtn = el('button', { class: 'btn small', text: label + ' →', onclick: () => {
            const t = createDriverTopic(subject, chapter, action.create.partIdx, action.create.parts, action.create.items);
            state.sylTrack = { last: subject.code, at: Date.now() };
            saveCurrentTopic();
            go({ name: 'plan', id: t.id });
          } });
        } else {
          chapBtn = el('span', { class: 'pill ok', text: 'done' });
        }
        headRow.appendChild(details);

        // Past-paper entry for this chapter (verified official PYQ banks)
        const pyqN = (typeof pyqChapterCounts === 'function') ? (pyqChapterCounts()[cid] || 0) : 0;
        if (pyqN > 0) {
          headRow.appendChild(el('button', {
            class: 'btn ghost small',
            style: 'flex-shrink:0',
            text: `PYQs · ${pyqN}`,
            title: 'Past-paper questions of this chapter',
            onclick: () => go({ name: 'pyq', chapter: cid }),
          }));
        }

        headRow.appendChild(chapBtn);
        chapWrap.appendChild(headRow);
        panel.appendChild(chapWrap);
      }
      boardHost.appendChild(panel);
    }

    if (totalMatchedChapters === 0) {
      boardHost.appendChild(el('div', { class: 'panel' }, [
        el('p', { class: 'muted', text: q ? `No chapters or syllabus items match “${q}”.` : 'No chapters found in this track.' }),
      ]));
    }
  }

  paintBoard();
}
