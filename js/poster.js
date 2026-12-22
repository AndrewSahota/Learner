// ─── Route: Poster — the whole syllabus as one route map ──────────────────
//
// A single sheet of paper: three subject lines, one station per chapter, each
// station carrying how much of that chapter you have actually covered. It is
// the only screen in the app whose job is to be looked at rather than worked
// in, and the only one that is meant to be printed and pinned up.
//
// PURE READ. It touches nothing but `state.syllabus`, `state.syItems` and the
// chapter/topic links, and it never calls saveState() — which matters more than
// usual here, because this is the screen most likely to be opened "just to
// look", and an open tab holding state is a pending write.
// One caveat inherited from the existing helpers: isItemCovered() → syRegistry()
// assigns `state.syItems = {}` when it is absent, so this screen can create
// that empty object in memory. It is never saved from here, and the Syllabus
// board — which does save — creates it identically.
//
// Drawn with plain DOM and CSS rather than Mermaid. Mermaid 10.9.1 cannot parse
// `classDef k fill:var(--ink-chem)` (its lexer treats "(" as its own token, so
// a custom property is a syntax error that takes the whole graph down — see
// mapInkClass in js/memory.js), and it gives a tree layout, not a transit line.
// It would also inherit the SVG invert filter that dark theme applies. CSS
// gets the same inks, keeps the light theme a pure token swap, and prints.

// The syllabus file's own subject order, so the lines come out in a fixed
// order rather than in whatever order the import happened to produce. The same
// order js/memory.js hard-codes as MAP_SUBJECT_ORDER.
const POSTER_SUBJECT_ORDER = ['chem', 'phy', 'math'];

// The ink for one station dot. A half-covered station is drawn as a hard
// half-fill rather than a lighter tint, because a tint of an ink on enamel is
// indistinguishable from a tint on paper, and the third state has to stay
// distinguishable from the second at a glance and in greyscale.
function dotInk(ink, state) {
  if (state === 'full') return 'background:' + ink + ';border-color:' + ink;
  if (state === 'part') return 'background:linear-gradient(90deg,' + ink + ' 50%,var(--bg) 50%);border-color:' + ink;
  return 'border-color:var(--keyline-hi)';
}

function posterChapterStats(chapter) {
  const items = chapter.items || [];
  const covered = items.filter(it => isItemCovered(it.id)).length;
  return { total: items.length, covered, frac: items.length ? covered / items.length : 0 };
}

// The topics touching a chapter, live ones only. Takes the subject CODE rather
// than the chapter, because chapterId is `code:num` and the chapter object
// itself carries no code.
function posterChapterTopics(code, chapter) {
  const cid = code + ':' + chapter.num;
  const out = [];
  for (const t of Object.values(state.topics || {})) {
    if (t.sy && t.sy.chapterId === cid) out.push(t);
  }
  return out;
}

function renderPoster(root) {
  // Always back to the board: the poster is reached from there, and on a fresh
  // load at #/poster there is no history to go back to.
  root.appendChild(screenChrome({
    back: { name: 'syllabus' },
    title: 'Poster',
    crumbs: [crumb('Topics', { name: 'topics' }), crumb('Syllabus', { name: 'syllabus' }), 'Poster'],
    actions: [
      el('button', { class: 'btn primary small', text: '🖨 Print / save as PDF', title: 'Opens your browser\'s print dialog — choose "Save as PDF" and turn OFF "headers and footers" for a clean sheet', onclick: () => window.print() }),
    ],
  }));

  if (!state.syllabus) {
    root.appendChild(el('div', { class: 'panel' }, [
      el('h2', { text: 'No syllabus loaded' }),
      el('p', { class: 'muted', text: 'The poster is a drawing of the syllabus, so there is nothing to draw until one is imported.' }),
      el('div', { class: 'row', style: 'margin-top:10px' }, [
        el('button', { class: 'btn primary', onclick: () => go({ name: 'settings' }) }, ['Open Settings →']),
      ]),
    ]));
    return;
  }

  // ── The sheet. Title and legend live in the BODY, not in screenChrome:
  //    @media print hides .screen-head entirely, so a title up there would not
  //    reach the paper.
  const sheet = el('div', { class: 'poster-sheet' });
  const grand = { covered: 0, total: 0, chapters: 0 };

  sheet.appendChild(el('div', { class: 'poster-head' }, [
    el('h2', { class: 'poster-title', text: 'JEE Advanced syllabus' }),
    el('div', { class: 'poster-sub', text: new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) }),
  ]));

  const byCode = {};
  for (const s of state.syllabus.subjects) byCode[s.code] = s;
  const order = POSTER_SUBJECT_ORDER.filter(c => byCode[c]);
  for (const s of state.syllabus.subjects) if (!order.includes(s.code)) order.push(s.code);

  for (const code of order) {
    const subject = byCode[code];
    if (!subject) continue;
    const ink = SUBJECT_COLORS[code] || 'var(--muted)';

    let sCovered = 0, sTotal = 0;
    const st = subject.chapters.map(c => {
      const st = posterChapterStats(c);
      sCovered += st.covered; sTotal += st.total;
      return { chapter: c, ...st };
    });
    grand.covered += sCovered; grand.total += sTotal; grand.chapters += st.length;

    const frac = sTotal ? sCovered / sTotal : 0;

    const band = el('section', { class: 'poster-band' });
    band.appendChild(el('div', { class: 'poster-band-head' }, [
      el('span', { class: 'poster-ink', style: 'background:' + ink }),
      el('span', { class: 'poster-subject', text: subject.name }),
      el('span', { class: 'grow' }),
      el('span', { class: 'poster-count', text: `${sCovered}/${sTotal} items · ${st.length} chapters` }),
    ]));

    // The subject's own route: one 3px line, filled in proportion. transform
    // rather than width, because a width transition relayouts.
    band.appendChild(el('div', { class: 'poster-rail' }, [
      el('i', { style: `transform:scaleX(${frac.toFixed(4)});background:${ink}` }),
    ]));

    const stations = el('ol', { class: 'poster-stations' });
    for (const row of st) {
      // Three states, and each one is stated in words as well as drawn — a
      // filled dot, a half-filled dot and an empty one mean covered, partly
      // covered and not started, and the count beside each says which. Colour
      // is never the only channel carrying a state.
      const state = row.frac >= 1 ? 'full' : row.covered > 0 ? 'part' : '';
      const li = el('li', { class: 'poster-station' + (state ? ' ' + state : '') });
      li.appendChild(el('span', { class: 'poster-dot', style: dotInk(ink, state) }));
      li.appendChild(el('span', { class: 'poster-num', text: String(row.chapter.num) }));
      li.appendChild(el('span', { class: 'poster-chapter', text: row.chapter.title }));
      li.appendChild(el('span', { class: 'poster-frac', text: row.total ? `${row.covered}/${row.total}` : '—' }));

      // A chapter with a live topic is a link back into the work.
      const topics = posterChapterTopics(code, row.chapter);
      if (topics.length) {
        const t = topics[0];
        li.setAttribute('title', topics.length > 1
          ? `Open ${t.title || 'topic'} (+${topics.length - 1} more on this chapter)`
          : `Open ${t.title || 'topic'}`);
        li.classList.add('linked');
        li.addEventListener('click', () => go({ name: 'topic', id: t.id }));
      }
      stations.appendChild(li);
    }
    band.appendChild(stations);
    sheet.appendChild(band);
  }

  // ── Footer: the one number worth having, plus the legend the states need.
  const pct = grand.total ? Math.round(100 * grand.covered / grand.total) : 0;
  sheet.appendChild(el('div', { class: 'poster-foot' }, [
    el('div', { class: 'poster-tally' }, [
      el('span', { class: 'poster-tally-n', text: `${pct}%` }),
      el('span', { class: 'poster-tally-l', text: `${grand.covered} of ${grand.total} syllabus items covered, across ${grand.chapters} chapters` }),
    ]),
    el('div', { class: 'poster-legend' }, [
      legendKey('full', 'covered'), legendKey('part', 'partly covered'), legendKey('', 'not started'),
    ]),
  ]));

  root.appendChild(sheet);
}

function legendKey(kind, label) {
  return el('span', { class: 'poster-legend-item' }, [
    el('span', { class: 'poster-dot ' + kind, style: dotInk('var(--muted)', kind) }),
    el('span', { text: label }),
  ]);
}
