// ─── Screen: Notes — every lesson you have been taught, revisitable ────────
//
// The teach screen is a one-shot presentation: you read a step, answer its
// check, and move on, and the writing scrolls away for good. But the study
// habit this app serves spends two or three days away from it solving
// problems — and that is exactly when the writing needs to come back. So the
// lessons live here permanently, in teaching order, rendered by the same
// math-aware pipeline they had in class.
//
// Steps you have not reached yet are deliberately collapsed rather than shown:
// each lesson builds on the last on purpose, and reading ahead spoils the
// derivation you are about to be walked through. Labels stay visible so you
// can see where you are going.

function topicsWithLessons() {
  return Object.values(state.topics)
    .filter(t => t.plan && t.plan.approved && Array.isArray(t.plan.nodes) && t.plan.nodes.length > 0)
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

// The current search text and subject filter, held OUTSIDE renderNotes on purpose. render() rebuilds
// this screen from scratch, so a query kept in a local would be erased by the
// first re-render — and the screen re-renders on every quiz answer and on every
// route change. Deliberately module-level and never persisted: this is a
// transient view filter, not learner data, so it must not reach data/learner.json
// or an export.
let notesQuery = '';
let notesSubjectFilter = 'all';

// ─── Search ────────────────────────────────────────────────────────────────
// Notes is the revision surface now that review is gone, and it grows every
// session for months — so the list needs a way in that is not "scroll and read
// the headings". The Map screen already filters its concept index; this is the
// same idea over the lessons themselves, and it searches the WRITING rather
// than the label, because the thing you half-remember is a line of derivation,
// not a title you could have picked from a list.
//
// Math is searched in the form it is written, not the form it renders: a query
// is matched against the raw markdown, with backslashes and braces dropped so
// that typing `alpha` finds `\alpha` and `frac{a}{b}` finds `fracab`. The
// alternative — stripping all non-alphanumerics — would make `dE` match `de`
// and turn the box into a liar.
function noteSearchable(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[\\{}$]/g, '');
}

function noteNodeMatches(node, f) {
  return noteSearchable(node.label).includes(f) ||
    noteSearchable(node.establishment).includes(f) ||
    noteSearchable(node.motivation).includes(f) ||
    noteSearchable(node.connection).includes(f);
}

function confirmedLessonCount(t) {
  return (t.plan.nodes || []).filter(n => n.status === 'confirmed').length;
}

// One lesson, rendered exactly as it was taught — same lead/substance/closing
// structure, same math renderer, so re-reading feels like the original page
// rather than a summary of it.
function noteLessonEl(t, node, index) {
  const art = el('article', { class: 'note-lesson' });
  art.appendChild(el('h3', { class: 'note-lesson-head' }, [
    el('span', { class: 'stepno', text: (index + 1) + '.' }),
    el('span', { class: 'grow', text: node.label }),
  ]));

  appendLessonContent(art, node);

  // The check question you actually answered, kept as a memory hook: recalling
  // the question is often faster than re-reading the whole derivation.
  const qh = (node.quizHistory || []).filter(h => h && !h.skipped && h.question);
  if (qh.length) {
    const last = qh[qh.length - 1];
    const status = last.isCorrect
      ? { cls: 'ok', text: '✓ answered correctly' }
      : last.dontKnow
        ? { cls: '', text: '· marked "I don\'t know" at the time' }
        : { cls: 'bad', text: '✗ missed first time' };
    const det = el('details', { class: 'note-quiz' });
    det.appendChild(el('summary', { class: 'muted small', text: 'The check for this step' }));
    det.appendChild(el('p', { style: 'margin:8px 0 0', html: renderInlineMd(String(last.question || '')) }));
    det.appendChild(el('div', { class: 'row', style: 'margin-top:6px' }, [
      el('span', { class: 'pill ' + status.cls, text: status.text }),
      qh.length > 1 ? el('span', { class: 'pill', text: qh.length + ' attempts' }) : null,
    ]));
    art.appendChild(det);
  }

  return art;
}

function renderTopicNotes(t, open, filter) {
  const order = topoOrder(t.plan);
  const learned = order.filter(n => n.status === 'confirmed');
  const ahead = order.filter(n => n.status !== 'confirmed');

  const box = el('details', { class: 'panel note-topic' });
  if (open) box.setAttribute('open', '');

  // While a search is running, a topic reports how many of its lessons matched
  // rather than how many it has — otherwise a hit reads as "this topic only
  // ever taught three things", which is exactly the wrong conclusion at the
  // moment someone is trying to find something.
  const shown = filter ? learned.filter(n => noteNodeMatches(n, filter)) : learned;
  const chips = [el('span', { class: 'pill ok', text: filter ? `${shown.length} of ${learned.length}` : `${learned.length} learned` })];
  if (ahead.length) chips.push(el('span', { class: 'pill', text: `${ahead.length} ahead` }));
  if (topicDepth(t) === 'jee') chips.push(el('span', { class: 'pill warn', text: 'JEE' }));

  const subjColor = t.sy && t.sy.subject ? (typeof SUBJECT_COLORS !== 'undefined' ? SUBJECT_COLORS[t.sy.subject] : null) : null;
  const subjectName = t.sy ? (t.sy.subject === 'chem' ? 'Chemistry' : t.sy.subject === 'phy' ? 'Physics' : 'Mathematics') : 'General';
  chips.unshift(el('span', { class: 'topic-subject-tag', style: subjColor ? `color:${subjColor}` : '', text: subjectName }));

  box.appendChild(el('summary', {}, [
    el('span', { class: 'grow' }, [
      el('span', { class: 'note-topic-title', text: t.title || '(untitled)' }),
      el('span', { class: 'note-chips' }, chips),
    ]),
  ]));

  const body = el('div', { class: 'note-topic-body' });

  if (!learned.length) {
    body.appendChild(el('p', { class: 'muted small', text: 'Nothing confirmed in this topic yet — start teaching it and the writing collects here.' }));
  } else if (filter && !shown.length) {
    body.appendChild(el('p', { class: 'muted small', text: `Nothing here matches “${filter}”.` }));
  }
  // Numbered by position in the unfiltered list either way, so a step keeps the
  // same number whether or not a search is narrowing the page around it.
  shown.forEach((n) => body.appendChild(noteLessonEl(t, n, learned.indexOf(n))));

  if (ahead.length) {
    const det = el('details', { class: 'note-ahead' });
    det.appendChild(el('summary', { class: 'muted small', text:
      `${ahead.length} step${ahead.length === 1 ? '' : 's'} not studied yet — the lesson build-up is deliberate, so these stay folded` }));
    const ul = el('ul', { class: 'list' });
    for (const n of ahead) {
      ul.appendChild(el('li', {}, [
        el('div', { class: 'grow' }, [el('div', { class: 'muted', text: n.label })]),
        el('span', { class: 'pill', text: 'up next' }),
      ]));
    }
    det.appendChild(ul);
    body.appendChild(det);
  }

  body.appendChild(el('div', { class: 'row', style: 'margin-top:12px' }, [
    el('button', { class: 'btn ghost small', text: 'Open topic →', onclick: () => go({ name: 'topic', id: t.id }) }),
  ]));

  box.appendChild(body);
  return box;
}

function renderNotes(root, focusId) {
  const topics = topicsWithLessons();
  const totalLessons = topics.reduce((s, t) => s + confirmedLessonCount(t), 0);

  // Arriving from a topic's "Your notes" button puts that topic first and
  // opens it, instead of making you hunt for it in the list.
  if (focusId) {
    const i = topics.findIndex(t => t.id === focusId);
    if (i > 0) topics.unshift(topics.splice(i, 1)[0]);
  }

  const q = el('input', {
    type: 'search', placeholder: 'search your lessons…', 'aria-label': 'Search lessons',
    autocomplete: 'off', spellcheck: 'false',
  });
  q.value = notesQuery;

  // Track buttons reference for updating active states
  const tabBtns = [];

  // Print is this screen's next action, so it sits in the chrome with every
  // other screen's. It exists only once there is something to print, and the
  // action lives exactly as it always did (window.print()) — except that a
  // narrowed page would print narrowed, which is never what "print my notes"
  // means. So printing restores the full list first.
  root.appendChild(screenChrome({
    back: { name: 'topics' },
    title: 'Notes',
    crumbs: [crumb('Topics', { name: 'topics' }), 'Notes'],
    actions: totalLessons > 0
      ? [el('button', { class: 'btn ghost small', text: '🖨 Print / save as PDF', title: 'Opens your browser\'s print dialog — choose "Save as PDF" to keep the notes offline', onclick: () => {
        if (notesQuery || notesSubjectFilter !== 'all') {
          notesQuery = '';
          notesSubjectFilter = 'all';
          q.value = '';
          tabBtns.forEach((b, idx) => b.classList.toggle('active', idx === 0));
          paint('');
        }
        window.print();
      } })]
      : [],
  }));

  const blurb = el('p', { class: 'muted small', style: 'margin-bottom:0', text: totalLessons
    ? `Every lesson you have confirmed, in the order it was taught — ${totalLessons} lesson${totalLessons === 1 ? '' : 's'} across ${topics.length} topic${topics.length === 1 ? '' : 's'}. Expand one to read it again; the math renders the same way it did in class.`
    : 'Your confirmed lessons collect here, permanently.' });

  if (!topics.length) {
    root.appendChild(el('div', { class: 'panel' }, [
      blurb,
      el('h2', { text: 'No lessons yet' }),
      el('p', { class: 'muted', text: 'Confirm the first step of any topic and its writing appears here for good — so you can re-read it on the days you spend solving problems away from the app.' }),
      el('div', { class: 'row', style: 'margin-top:10px' }, [
        el('button', { class: 'btn primary', text: 'Go to your topics →', onclick: () => go({ name: 'topics' }) }),
      ]),
    ]));
    return;
  }

  // Count topics per track
  const counts = {
    all: topics.length,
    chem: topics.filter(t => t.sy && t.sy.subject === 'chem').length,
    phy: topics.filter(t => t.sy && t.sy.subject === 'phy').length,
    math: topics.filter(t => t.sy && t.sy.subject === 'math').length,
    other: topics.filter(t => !t.sy || !t.sy.subject).length,
  };

  const trackTabs = el('div', { class: 'notes-track-tabs' });
  const tracks = [
    { id: 'all', label: 'All Tracks', count: counts.all, color: '' },
    { id: 'chem', label: 'Chemistry', count: counts.chem, color: 'var(--ink-chem)' },
    { id: 'phy', label: 'Physics', count: counts.phy, color: 'var(--ink-phy)' },
    { id: 'math', label: 'Mathematics', count: counts.math, color: 'var(--ink-math)' },
  ];
  if (counts.other > 0) {
    tracks.push({ id: 'other', label: 'Custom Topics', count: counts.other, color: 'var(--muted)' });
  }

  tracks.forEach(tr => {
    const btn = el('button', {
      type: 'button',
      class: 'notes-tab-btn' + (notesSubjectFilter === tr.id ? ' active' : ''),
      onclick: () => {
        notesSubjectFilter = tr.id;
        tabBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        paint(notesQuery);
      }
    }, [
      tr.color ? el('span', { class: 'tab-pip', style: `background:${tr.color}` }) : null,
      el('span', { class: 'tab-label', text: tr.label }),
      el('span', { class: 'tab-count', text: String(tr.count) }),
    ]);
    tabBtns.push(btn);
    trackTabs.appendChild(btn);
  });

  // A reserved height so the result line does not make the page jump as the
  // learner's typing changes its length. Kept in the stylesheet rather than as
  // an inline style so it lives with the rest of the design system.
  const status = el('div', { class: 'notes-filter-status muted small' });
  root.appendChild(el('div', { class: 'panel' }, [
    blurb,
    el('div', { style: 'margin-top:12px' }, [trackTabs]),
    el('div', { style: 'margin-top:12px' }, [q]),
  ]));
  root.appendChild(status);

  // The list lives in its own host so the filter can repaint in place. Painting
  // the whole screen instead would fight render()'s app bar and lose the input's
  // focus and caret position on every keystroke.
  const host = el('div', {});
  root.appendChild(host);

  function paint(raw) {
    const typed = String(raw == null ? '' : raw);
    const filter = typed.trim().toLowerCase();
    notesQuery = typed;
    clear(host);

    const activeTopics = topics.filter(t => {
      if (notesSubjectFilter === 'all') return true;
      if (notesSubjectFilter === 'chem') return t.sy && t.sy.subject === 'chem';
      if (notesSubjectFilter === 'phy') return t.sy && t.sy.subject === 'phy';
      if (notesSubjectFilter === 'math') return t.sy && t.sy.subject === 'math';
      if (notesSubjectFilter === 'other') return !t.sy || !t.sy.subject;
      return true;
    });

    // A topic that contributes nothing is not shown at all while searching.
    // Leaving eleven headers on the page, each saying "nothing matches", is
    // noise that buries the two hits the search was for.
    const rows = filter
      ? activeTopics
          .map(t => ({ t, hits: (t.plan.nodes || []).filter(n => n.status === 'confirmed' && noteNodeMatches(n, filter)) }))
          .filter(r => r.hits.length)
      : activeTopics.map(t => ({ t, hits: null }));

    if (!filter) {
      status.textContent = notesSubjectFilter === 'all'
        ? ''
        : `Showing ${activeTopics.length} topic${activeTopics.length === 1 ? '' : 's'} in ${tracks.find(tr => tr.id === notesSubjectFilter)?.label || 'track'}.`;
    } else {
      const hitCount = rows.reduce((a, r) => a + r.hits.length, 0);
      status.textContent = hitCount
        ? `${hitCount} lesson${hitCount === 1 ? '' : 's'} match “${typed.trim()}”, in ${rows.length} topic${rows.length === 1 ? '' : 's'}.`
        : `Nothing matches “${typed.trim()}”.`;
    }

    if (!activeTopics.length) {
      host.appendChild(el('div', { class: 'panel' }, [
        el('p', { class: 'muted', text: 'No topics in this track yet.' }),
      ]));
      return;
    }

    if (filter && !rows.length) {
      host.appendChild(el('div', { class: 'panel' }, [
        el('p', { class: 'muted', text: 'No lesson contains that. The search reads the writing as well as the headings, so a word from a derivation will find it.' }),
      ]));
      return;
    }

    rows.forEach((r, i) => host.appendChild(renderTopicNotes(r.t, filter ? true : i === 0, filter || null)));
    typesetMath(host);
  }


  let typing = null;
  q.addEventListener('input', () => {
    // Coalesced, because a repaint per keystroke re-typesets every lesson's
    // math on the page — expensive, and it makes the box feel like it lags.
    if (typing) clearTimeout(typing);
    typing = setTimeout(() => paint(q.value), 140);
  });
  q.addEventListener('search', () => paint(q.value)); // the little ✕ in type=search
  // Enter should take you to the first hit, not submit a form (there isn't one).
  q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = host.querySelector('.note-lesson');
    if (first && first.scrollIntoView) first.scrollIntoView({ block: 'start' });
  });

  paint(notesQuery || '');
  if (focusId) {
    const first = host.querySelector('.note-topic');
    if (first && first.scrollIntoView) first.scrollIntoView({ block: 'start' });
  }
}

// The panel above the filter holds the intro line; this keeps it out of the
// way of the paint() closure that reads the status element back out by class.
function blurb2(blurb) { return blurb; }
