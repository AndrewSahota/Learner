// ─── Screen: Map ────────────────────────────────────────────────────────────
//
// The topic network, drawn. One Mermaid graph — a node per topic, clustered by
// syllabus subject, an edge wherever two topics share syllabus items or a
// concept — followed by two indexes that read the SAME network back as plain
// text.
//
// The plain text is not a fallback for the picture. Mermaid arrives from a CDN,
// so offline, or when index.html is opened straight off disk, it simply does not
// run (the app must never depend on anything fetched), and
// "How your topics connect" below has to carry every link on its own. Nothing on
// this screen is hidden behind the graph, and an isolated topic stays in the
// picture even though it has no edges yet — five of the live ones have none,
// and hiding them would make the map look finished when it is not.
//
// Everything here is derived from topicMapModel() (js/store.js), which is PURE:
// this screen reads the model and never writes state. It also never calls into
// js/fx.js — that layer hooks itself through the single fxAfterRender() call
// render() already makes.

// One label line's budget. A Mermaid node box is as wide as its longest line,
// and .mermaid svg scales to max-width:100%, so an over-long label does not
// scroll the graph — it shrinks the whole picture, text included. Names wrap at
// a word boundary onto a second line instead of being cut; only a name too long
// for two lines gets an ellipsis.
const MAP_LABEL_LINE = 26;
const MAP_LABEL_LINES = 2;

// The three SUBJECT lines in the order the syllabus itself uses, so the clusters
// come out in a fixed order rather than in whatever order topics were created.
const MAP_SUBJECT_ORDER = ['chem', 'phy', 'math'];

// How strongly a classed Mermaid node wears its subject ink. A SOLID fill cannot
// carry Mermaid's own label text in all three inks — dark text is fine on amber
// and poor on cobalt — and the SVG is inverted wholesale in dark theme, so a fill
// that is already a wash holds its contrast against the label in BOTH themes.
// The inks themselves are tokens (SUBJECT_COLORS), which keeps the light theme a
// pure token swap; there is no colour literal anywhere on this screen.
const MAP_NODE_FILL_OPACITY = 0.18;

// The Mermaid class name carrying one subject's identity across the render.
//
// This exists because of a hard limit in mermaid 10.9.1, measured rather than
// assumed: `classDef k fill:var(--ink-chem)` DOES NOT PARSE. Mermaid's flowchart
// lexer treats `(` as its own token, so a CSS custom property — which is spelled
// with parentheses — is a syntax error that takes the WHOLE graph down with it
// (and, because renderMermaidIn() writes the parse error into the .mermaid div,
// the screen would show a wall of red text instead of a picture). Quoting the
// value and backslash-escaping the parens were both tried and both still fail.
//
// So the class name is used as a MARKER ONLY: mermaid puts it on the node's own
// <g>, in the same class list as `node`, `default` and `flowchart-label`, and
// mapPaintInk() walks for it after the SVG exists and writes the ink onto the
// rect itself. An inline style beats mermaid's own `#id .node rect` rule without
// needing !important, and var() in an inline style resolves against :root like
// any other declaration — which is what keeps the light theme a pure token swap.
//
// The trailing sanitiser is belt-and-braces: SUBJECT_COLORS keys are fixed, but
// this name is derived from topic data and a Mermaid class name is an identifier.
function mapInkClass(subject) {
  const k = String(subject == null ? '' : subject).replace(/[^A-Za-z0-9_]/g, '');
  return 'mapink-' + (k || 'x');
}

// Stroke weight for one edge, from how much syllabus the two topics share. A pair
// covering one item in common and a pair covering six read differently at a
// glance, which is the whole point of drawing the weight.
function mapEdgeWidth(itemCount) {
  return (1.4 + Math.min(itemCount, 8) * 0.5).toFixed(1);
}

// Shorten a name to fit a label line, at a word boundary, and drop a dangling
// connector left hanging by the cut ("Electromagnetic Induction and" reads worse
// than "Electromagnetic Induction"). Never returns an empty label.
function mapClipName(s, max) {
  s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  const stem = (sp > 0 ? cut.slice(0, sp) : cut)
    .replace(/\s+(and|or|but|the|of|for|in|on|to|with|a|an|&)$/i, '')
    .replace(/[\s,;:–—-]+$/, '');
  return (stem || cut.slice(0, 8)) + '…';
}

// Wrap a name into at most maxLines lines of max characters, then clip whatever
// would not fit on the last one.
function mapWrapLabel(s, max, maxLines) {
  const words = String(s == null ? '' : s).split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && line.length + 1 + w.length > max && lines.length < maxLines - 1) {
      lines.push(line);
      line = w;
    } else {
      line = line ? line + ' ' + w : w;
    }
  }
  lines.push(line);
  lines[lines.length - 1] = mapClipName(lines[lines.length - 1], max);
  return lines.filter(Boolean);
}

// The name a topic is known by everywhere else on this screen. The syllabus
// driver names a topic after its chapter, so where the CHAPTER says more than
// the topic title — the topic is a shorter abbreviation of it, or it carries a
// "— part 2/4" split marker the chapter does not have — the chapter wins.
// Everywhere else the name the learner gave is kept, because that is the name
// they will recognise on the Topics list.
function mapTopicName(n) {
  const title = String(n && n.title != null ? n.title : '').trim();
  const chapter = String(n && n.chapterTitle != null ? n.chapterTitle : '').trim();
  if (!chapter) return title || 'Untitled topic';
  if (!title) return chapter;
  if (chapter.indexOf(title) !== -1) return chapter;   // topic name abbreviates it
  if (title.indexOf(chapter) === 0) return chapter;     // chapter name plus "— part x/y"
  return title;
}

// Every string that reaches the Mermaid source goes through here first.
// Mermaid's quoting is a parser, not a sanitiser, and a topic title is user text:
// control characters are dropped (a newline cannot appear inside a Mermaid
// quoted string) and the five HTML-significant characters become entities, which
// Mermaid's htmlLabels renderer decodes back to themselves. The only raw markup
// in a generated label is the <br/> this file inserts between lines itself.
function mapEsc(s) {
  return escapeHtml(String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' '));
}

// The node's label: the name, then how much of it is done — confirmed lessons
// out of planned ones. A topic with no plan shows its name alone rather than a
// bare "· 0/0".
function mapNodeLabel(n) {
  const lines = mapWrapLabel(mapTopicName(n), MAP_LABEL_LINE, MAP_LABEL_LINES);
  const progress = n.total > 0 ? ` · ${n.confirmed}/${n.total}` : '';
  lines[lines.length - 1] = lines[lines.length - 1] + progress;
  // Escape per LINE, then join with the raw <br/>. Escaping the joined string
  // would encode this file's own line breaks into visible "&lt;br/&gt;" text;
  // not escaping at all is what a title containing a quote, a `<`, or a literal
  // `classDef` does — it closes the label and rewrites the graph. Both were
  // caught by the temp-folder hostile-title suite, which feeds this function
  // twenty awkward strings and then renders the result through real mermaid.
  return lines.map(mapEsc).join('<br/>');
}

// The Mermaid source for the whole map.
//
// Two things are deliberate here. Node ids are POSITIONAL (`n0`, `n1`, …) with
// this function's own map back to the topic: real ids look like
// `t_53kd9bqf0xl2`, which is legal in Mermaid but unreadable and pointlessly
// fragile. And an edge is SOLID when the two topics share syllabus items or an
// explicit memory link, DOTTED when all they share is a concept — the same two
// styles the legend under the graph names in words, because which edge means
// what must never be carried by the shape alone.
function mapGraphSource(model) {
  const ids = new Map();
  model.nodes.forEach((n, i) => ids.set(n.id, 'n' + i));

  // Topics cluster by the subject they were created for. A topic with no
  // syllabus subject has no chapter to sit in, so it stands after the clusters
  // — which is exactly where the Topics list puts it too.
  const buckets = new Map();
  const loose = [];
  for (const n of model.nodes) {
    const key = n.subject || '';
    if (!key) { loose.push(n); continue; }
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(n);
  }
  const keys = [...buckets.keys()].sort((a, b) => {
    const ia = MAP_SUBJECT_ORDER.indexOf(a), ib = MAP_SUBJECT_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || (a < b ? -1 : a > b ? 1 : 0);
  });

  const out = ['flowchart TD'];
  const declare = (n, indent) => `${indent}${ids.get(n.id)}["${mapNodeLabel(n)}"]`;
  keys.forEach((key, gi) => {
    const pretty = SUBJECT_CODES[key] || key;
    out.push(`  subgraph sg${gi}["${mapEsc(pretty)}"]`);
    for (const n of buckets.get(key)) out.push(declare(n, '    '));
    out.push('  end');
  });
  for (const n of loose) out.push(declare(n, '  '));

  // Edges, then one linkStyle per edge in the same order (Mermaid indexes
  // linkStyle by the position of the link it styles, not by the node ids).
  const styles = [];
  let li = 0;
  for (const e of model.edges) {
    const a = ids.get(e.a), b = ids.get(e.b);
    if (!a || !b) continue;
    const strong = e.items.length > 0 || e.explicit === true;
    // Open links, not arrows: nothing here is "A must come before B" — two
    // chapters that teach the same line simply touch.
    out.push(`  ${a} ${strong ? '---' : '-.-'} ${b}`);
    const w = strong ? mapEdgeWidth(e.items.length) : '1.6';
    styles.push(`  linkStyle ${li} stroke-width:${w}px` + (strong ? '' : ',stroke-dasharray:4 4'));
    li++;
  }
  out.push(...styles);

  // Node classes. No `classDef` line at all: see mapInkClass() — mermaid 10.9.1
  // cannot parse a CSS var() inside one, and one bad classDef fails the whole
  // graph. The name is a marker that mapPaintInk() reads back off the rendered
  // <g>. An unknown subject code therefore gets no class and keeps Mermaid's own
  // default, rather than being painted in a wrong ink.
  for (const key of keys) {
    if (!SUBJECT_COLORS[key]) continue;
    const members = buckets.get(key).map(n => ids.get(n.id)).join(',');
    if (members) out.push(`  class ${members} ${mapInkClass(key)}`);
  }

  return out.join('\n');
}

// Paint the subject ink onto the nodes the render just produced.
//
// Runs AFTER renderMermaidIn() has put the SVG in the DOM, which is why it is a
// separate pass and not part of the graph source: mermaid's classDef cannot hold
// a CSS custom property (mapInkClass() says why), so the token reference is
// written here instead. Entirely decorative — the graph is complete and legible
// without it — so it is wrapped in try/catch and can never be the reason the
// screen is broken.
function mapPaintInk(root) {
  try {
    if (!root || !root.querySelectorAll) return;
    const inks = [];
    for (const key of Object.keys(SUBJECT_COLORS)) inks.push([mapInkClass(key), SUBJECT_COLORS[key]]);
    if (!inks.length) return;
    for (const host of Array.from(root.querySelectorAll('.mermaid'))) {
      const svg = host.querySelector('svg');
      if (!svg) continue;
      for (const g of Array.from(svg.querySelectorAll('.node'))) {
        const cls = ' ' + (g.getAttribute('class') || '') + ' ';
        if (!cls) continue;
        for (const [name, ink] of inks) {
          if (!ink || cls.indexOf(' ' + name + ' ') === -1) continue;
          // The node's own rect is its FIRST element child: the second is the
          // label group, and the label's text must keep its own colour.
          let rect = null;
          for (const child of Array.from(g.children)) {
            if (child.localName === 'rect') { rect = child; break; }
          }
          if (!rect || !rect.style) continue;
          rect.style.setProperty('fill', ink);
          rect.style.setProperty('fill-opacity', String(MAP_NODE_FILL_OPACITY));
          rect.style.setProperty('stroke', ink);
          rect.style.setProperty('stroke-width', '2px');
        }
      }
    }
  } catch (e) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[map] ink pass skipped:', e && e.message);
  }
}

// ─── The hero ───────────────────────────────────────────────────────────────
//
// The same composition as renderHomeHero(): the identity and the figures on the
// leading side, the three syllabus route-lines on the trailing side. The one
// figure is syllabus coverage, because that is the one number on this screen
// that is not derived from the topic graph — grasp, "topics with memory" and
// every other stat this screen used to print were either invented or would need
// explaining, and a map that has to explain its own numbers is not a map.
function mapHero() {
  const hero = el('div', { class: 'map-hero' });
  const lead = el('div', { class: 'grow' });
  hero.appendChild(lead);
  lead.appendChild(el('h2', { text: 'Your work as one network' }));
  lead.appendChild(el('p', { class: 'muted', text:
    'Every topic you have started is a station here. Two of them join up the moment they teach the same line of the syllabus, or the moment one topic\u2019s lessons mention a concept another has already learned. The graph draws it; the two indexes below say what the lines actually mean.' }));

  // A malformed syllabus must cost the figure, not the screen:
  // say so, and carry on.
  let cov = null, failed = false;
  try { cov = syllabusCoveragePct(); } catch { failed = true; }
  if (failed) {
    lead.appendChild(el('span', { class: 'pill bad', text: 'syllabus coverage could not be read' }));
  } else if (cov && cov.total > 0) {
    lead.appendChild(el('div', { class: 'line-fig' }, [
      el('div', { class: 'lf-num', 'data-count': String(cov.pct), 'data-suffix': '%', text: cov.pct + '%' }),
      el('div', { class: 'lf-cap', text: `syllabus covered \u00b7 ${cov.covered} of ${cov.total} lines` }),
    ]));
  } else {
    lead.appendChild(el('p', { class: 'muted small', text:
      'No syllabus imported yet. Import one in Settings and every topic you start from it lands in its own subject\u2019s cluster here.' }));
  }

  const subjects = (cov && Array.isArray(cov.subjects)) ? cov.subjects.filter(s => s && s.total > 0) : [];
  if (subjects.length) {
    const side = el('div', { class: 'hero-side' });
    const lines = el('div', { class: 'route-lines' });
    for (const bar of subjects) {
      const ink = bar.color || 'var(--muted)';
      lines.appendChild(el('div', { class: 'route-line' }, [
        el('div', { class: 'rl-head' }, [
          el('span', { class: 'rl-ink', style: `background:${ink}` }),
          el('span', { class: 'rl-name', text: bar.name }),
          el('span', { class: 'rl-val', text: `${bar.covered}/${bar.total}` }),
        ]),
        // The fill is the subject ink itself — a route fills in proportion to how
        // far it has been travelled, and the track is a keyline.
        el('div', { class: 'rl-track' }, [el('i', { style: `width:${bar.pct}%; background:${ink}` })]),
      ]));
    }
    side.appendChild(lines);
    hero.appendChild(side);
  }
  return hero;
}

// ─── The graph ──────────────────────────────────────────────────────────────
function mapGraphPanel(model) {
  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', { text: 'The network' }));

  if (model.nodes.length === 0) {
    panel.appendChild(el('p', { class: 'muted', text:
      'Nothing to draw yet. Start a topic and it becomes a node here; when a second topic shares a syllabus line or a concept with it, the two are joined.' }));
    return panel;
  }

  let src = '';
  try {
    src = mapGraphSource(model);
  } catch (e) {
    // Keep the failure visible rather than rendering an empty plate, and say
    // where the links still are: the register below is plain HTML and always
    // renders.
    panel.appendChild(el('div', { class: 'row' }, [
      el('span', { class: 'pill bad', text: 'the graph could not be built' }),
      el('span', { class: 'muted small', text: String((e && e.message) || e) + ' — the connection list below still carries every link.' }),
    ]));
    return panel;
  }

  panel.appendChild(el('p', { class: 'muted small', text:
    'One node per topic, clustered by syllabus subject; the number on a node is confirmed lessons out of planned ones. A heavier line means the two topics cover more of the syllabus in common \u2014 every link is spelled out below, with what it shares.' }));

  // Mermaid is loaded from a CDN WITHOUT `defer` (index.html), so by render time
  // window.mermaid is either there or it never will be. When it is absent —
  // offline, or a blocked CDN — renderMermaidIn() returns before touching the
  // div, which would leave the graph SOURCE sitting on the page as visible text:
  // a wall of `flowchart TD` and `n0["…"]` in the middle of the screen. So the
  // div is only emitted when there is something that can replace its contents,
  // and its absence is stated in words instead. Nothing is lost either way —
  // every link in the graph is spelled out in the register below, which is plain
  // HTML and always renders (no external dependencies, failures stay visible).
  if (typeof window !== 'undefined' && window.mermaid) {
    const wrap = el('div', { class: 'dependency-graph' });
    wrap.appendChild(el('div', { class: 'mermaid', text: src }));
    panel.appendChild(wrap);
  } else {
    panel.appendChild(el('p', { class: 'muted small', text:
      'The picture needs the diagram library, which could not be loaded, so it is left out. Every link it would have drawn is in the register below.' }));
  }

  // No edges means no edges to key, so the legend is only printed when there is
  // something in it.
  if (model.edges.length) {
    panel.appendChild(el('div', { class: 'map-legend' }, [
      el('span', { class: 'map-legend-key', text: 'shares syllabus items' }),
      el('span', { class: 'map-legend-key dotted', text: 'shares a concept' }),
    ]));
  } else {
    panel.appendChild(el('p', { class: 'muted small', text:
      'Nothing is joined up yet. Two topics link as soon as their plans cover the same syllabus item \u2014 which is what happens when two chapters teach the same line \u2014 or as soon as one topic\u2019s lesson text mentions a concept another topic has already learned.' }));
  }
  return panel;
}

// ─── How they connect ───────────────────────────────────────────────────────
//
// The same network as a register, one row per topic that has at least one link,
// one pair per link. Every pair names the two topics and then, as keys, the
// syllabus items and concepts they actually share \u2014 so a line in the graph can
// always be traced back to the evidence behind it rather than taken on trust.
function mapConnectPanel(model) {
  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', { text: 'How your topics connect' }));

  const byId = new Map(model.nodes.map(n => [n.id, n]));
  const linked = model.nodes.filter(n => (model.byTopic[n.id] || []).length > 0);
  const alone = model.nodes.length - linked.length;

  if (!model.edges.length) {
    panel.appendChild(el('p', { class: 'muted', text:
      model.nodes.length === 0
        ? 'No topics yet, so there is nothing to connect. The register fills in as you study.'
        : 'No links between your topics yet. They appear here the moment two topics share a syllabus item, or one topic\u2019s lessons mention a concept another has learned \u2014 the same two things the graph above draws.' }));
    return panel;
  }

  panel.appendChild(el('p', { class: 'muted small', text:
    `Every key under a pair is something the two topics have in common: syllabus items first, then shared concepts. ${model.edges.length} link${model.edges.length === 1 ? '' : 's'} across ${linked.length} topic${linked.length === 1 ? '' : 's'}${alone ? `; ${alone} topic${alone === 1 ? '' : 's'} still stand alone` : ''}.` }));

  const list = el('ul', { class: 'list connect-list' });
  for (const n of linked) {
    const selfName = mapTopicName(n);
    const row = el('li', { class: 'connect-row' });
    row.appendChild(el('a', {
      class: 'truncate', text: selfName, title: selfName,
      onclick: () => go({ name: 'topic', id: n.id }),
    }));
    for (const ei of (model.byTopic[n.id] || [])) {
      const e = model.edges[ei];
      if (!e) continue;
      const otherId = e.a === n.id ? e.b : e.a;
      const otherName = mapTopicName(byId.get(otherId) || { title: 'Unknown topic' });
      const pair = el('div', { class: 'connect-pair' });
      pair.appendChild(el('a', {
        text: otherName, title: otherName,
        onclick: () => go({ name: 'topic', id: otherId }),
      }));
      // The SECOND name is the one the CSS hangs the \u21c4 glyph off, which is
      // why this topic is written second: the glyph then lands between the two.
      pair.appendChild(el('span', { text: selfName, title: selfName }));
      for (const it of e.items) pair.appendChild(el('span', { class: 'pill connect-chip', text: it, title: 'Syllabus item covered by both topics' }));
      for (const c of e.concepts) pair.appendChild(el('span', { class: 'pill connect-chip', text: c, title: 'Concept in both topics\u2019 memory' }));
      if (!e.items.length && !e.concepts.length) {
        pair.appendChild(el('span', { class: 'pill connect-chip', text: 'linked in memory', title: 'Recorded as an explicit link in this topic\u2019s memory, with no shared item or concept behind it' }));
      }
      row.appendChild(pair);
    }
    list.appendChild(row);
  }
  panel.appendChild(list);
  return panel;
}

// ─── Concepts, grouped by the topic they came from ──────────────────────────
//
// Grouped by topic, not by the old importance stars: three stars on a concept
// the model assigned is not evidence the learner can check, while "this came out
// of Modern Physics" is. Group order is the model's node order, so it is the
// order the graph and the register above use too.
function mapConceptsPanel(model) {
  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', { text: 'Concepts by topic' }));

  const concepts = allConcepts();
  const groups = [];
  for (const n of model.nodes) {
    const list = concepts.filter(c => c.topicId === n.id);
    if (list.length) groups.push({ node: n, list });
  }
  // A memory record can outlive its topic (an imported backup, a deleted topic).
  // Those concepts are real but unnameable, so they are counted out loud rather
  // than silently dropped.
  const orphans = concepts.filter(c => !model.byTopic[c.topicId]).length;

  if (!groups.length) {
    panel.appendChild(el('p', { class: 'muted', text:
      orphans
        ? `Every concept on record belongs to a topic that no longer exists (${orphans} of them). Re-importing a backup, or restoring the topic, brings them back.`
        : 'No concepts extracted yet. A topic starts contributing concepts once its lessons are confirmed \u2014 they are then grouped here under the topic they came from.' }));
    return panel;
  }

  panel.appendChild(el('p', { class: 'muted small', text:
    `${concepts.length - orphans} concept${concepts.length - orphans === 1 ? '' : 's'} across ${groups.length} topic${groups.length === 1 ? '' : 's'}${orphans ? `; ${orphans} more belong to a topic that no longer exists` : ''}. Hover a key for what it means.` }));

  const search = el('input', { type: 'text', placeholder: 'filter concepts\u2026', 'aria-label': 'Filter concepts' });
  panel.appendChild(search);
  const host = el('div', {});
  panel.appendChild(host);

  // The filter runs across the grouped rendering, not over a flat list: matching
  // a concept name narrows the keys inside its group, while matching a TOPIC
  // name keeps that group whole — which is the answer to "what did Modern
  // Physics teach me" that a flat filter would throw away.
  const render = (raw) => {
    const f = String(raw == null ? '' : raw).trim().toLowerCase();
    clear(host);
    let shown = 0;
    for (const g of groups) {
      const name = mapTopicName(g.node);
      const whole = !f || name.toLowerCase().includes(f);
      const hits = whole ? g.list : g.list.filter(c =>
        String(c.name || '').toLowerCase().includes(f) ||
        String(c.description || '').toLowerCase().includes(f));
      if (!hits.length) continue;
      shown += hits.length;
      host.appendChild(el('div', { class: 'concept-group' }, [
        // FIRST child, so the CSS can make it stick while the group scrolls.
        el('h3', {}, [el('a', {
          text: name, title: name,
          onclick: () => go({ name: 'topic', id: g.node.id }),
        })]),
        el('div', { class: 'row' }, hits.map(c =>
          el('span', { class: 'pill', text: c.name, title: c.description || c.name }))),
      ]));
    }
    if (!shown) host.appendChild(el('p', { class: 'muted small', text: `Nothing matches \u201c${String(raw == null ? '' : raw).trim()}\u201d.` }));
  };

  search.addEventListener('input', () => render(search.value));
  render('');
  typesetMath(host); // a concept name may carry math
  return panel;
}

// ─── Route: Map ─────────────────────────────────────────────────────────────
function renderMemory(root) {
  root.appendChild(screenChrome({
    back: { name: 'topics' },
    title: 'Map',
    crumbs: [crumb('Topics', { name: 'topics' }), 'Map'],
    // The syllabus accordion used to live on this screen; it belongs to the
    // board, so the one action offered here is the way there. No href: the
    // router reads location.hash, and an unhandled fragment would push a
    // history entry and send Back to Today.
    actions: [el('button', { class: 'btn ghost small', text: 'Syllabus board →', onclick: () => go({ name: 'syllabus' }) })],
  }));

  // One model, read four times. Pure, so a malformed topic costs itself here
  // rather than taking the screen with it.
  const model = topicMapModel();

  // The coverage panel and the one-time backfill go ABOVE the graph: a graph
  // missing most of its own topics should say so above the picture rather than
  // in a footnote under it. See js/mapfill.js for why that run is sequential,
  // resumable, and never automatic.
  root.appendChild(mapFillPanel());
  root.appendChild(mapHero());
  root.appendChild(mapGraphPanel(model));
  root.appendChild(mapConnectPanel(model));
  root.appendChild(mapConceptsPanel(model));

  // Mermaid renders asynchronously, so it runs a tick after the DOM is in
  // place, and the subject ink goes on afterwards — mapPaintInk() has to walk a
  // rendered SVG, which is why the ink is not in the graph source (mapInkClass()
  // explains why mermaid cannot be given the token itself). When the library is
  // absent renderMermaidIn() returns immediately and the .mermaid div keeps
  // showing its source — which is why nothing above depends on the picture being
  // there. If the promise chain is unavailable (an older renderMermaidIn, a
  // harness), the ink pass still runs immediately and simply finds no SVG.
  setTimeout(() => {
    let done;
    try { done = renderMermaidIn(root); } catch { return; }
    if (done && typeof done.then === 'function') done.then(() => mapPaintInk(root), () => mapPaintInk(root));
    else mapPaintInk(root);
  }, 0);
}
// ─── Backfilling the Map (memory coverage + a one-time run) ─────────────────
// ─── Backfilling the Map ───────────────────────────────────────────────────
//
// Memory extraction currently runs on exactly one path: finishing a topic on
// the Teach screen. Nine of the eleven live topics were finished before that
// path existed, or on a run that failed, so the Map has been drawing a graph of
// two dots while eleven topics sat unaccounted for. This is the other path —
// one button, run it once, and the cross-topic graph becomes a graph.
//
// Three properties it must have, and the reason each is not obvious:
//
// 1. SEQUENTIAL, never parallel. Nine calls at once is nine concurrent requests
//    against one key, and the failure mode of a rate-limited batch is a
//    half-written map plus nine confusing error messages. One at a time is
//    slower and cannot do that. Each call is ~20-35s, so this is a
//    few minutes of waiting and the UI has to be honest about that rather than
//    appearing to hang.
//
// 2. RESUMABLE, and it writes as it goes. Each success is saved immediately by
//    extractMemory() itself, so closing the tab mid-run loses at most the topic
//    in flight. A batch that only saved at the end would be one interrupted
//    click away from paying for all nine calls and keeping none of them.
//
// 3. IT NEVER RE-RUNS ON ITS OWN. There is no call to this from boot, from
//    render, or from anywhere but the button. It costs real money per call, and
//    a background job that spends money without being asked is the one thing
//    this app must not do.

// The run's state, at module level because the run calls render() — which
// rebuilds the panel it is drawing into — after every single topic.
const MAP_FILL = { running: false, stopped: false, stripStart: null };

// Which topics could be filled: has an approved plan with real lesson text, and
// no memory record yet. A topic with an empty plan has nothing to summarise.
function mapFillCandidates() {
  return Object.values(state.topics || {})
    .filter(t => t.plan && Array.isArray(t.plan.nodes) && t.plan.nodes.length > 0)
    .filter(t => !(state.memory && state.memory[t.id]))
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

// mapFillPanel: the button, and — once running — the progress and the outcome.
// Rendered by the Map screen ABOVE the graph, because a graph that is missing
// most of its own topics should say so above the picture rather than in a
// footnote under it.
function mapFillPanel() {
  const pending = mapFillCandidates();
  const total = Object.values(state.topics || {})
    .filter(t => t.plan && Array.isArray(t.plan.nodes) && t.plan.nodes.length > 0).length;

  const panel = el('div', { class: 'panel' });

  if (!pending.length) {
    panel.appendChild(el('div', { class: 'row between' }, [
      el('h2', { text: 'Map coverage' }),
      el('span', { class: 'pill ok', text: total + ' of ' + total + ' summarised' }),
    ]));
    panel.appendChild(el('p', { class: 'muted small', text: 'Every topic with lessons has been summarised, so the graph below is the whole picture.' }));
    return panel;
  }

  panel.appendChild(el('div', { class: 'row between' }, [
    el('h2', { text: 'Map coverage' }),
    el('span', { class: 'pill warn', text: (total - pending.length) + ' of ' + total + ' summarised' }),
  ]));

  panel.appendChild(el('p', { class: 'muted small', text:
    pending.length + ' topic' + (pending.length === 1 ? '' : 's') + ' finished but never summarised, which is why the graph below looks emptier than your library. Summarising each one is one model call, roughly 20-35 seconds apiece, and it saves as it goes — you can stop at any point and keep whatever finished.' }));

  // The run's own state lives at MODULE level, not in this closure. The run
  // calls render() after every topic, which rebuilds this whole panel — so a
  // closure-local `running` would read false in the new panel while the old
  // batch is still going, and a second click would start a second batch
  // spending money on the same topics.
  const actions = el('div', { class: 'row mapfill-actions', style: 'margin-top:12px' });
  panel.appendChild(el('div', { class: 'mapfill-status' }));
  panel.appendChild(actions);

  // Every write goes through the LIVE nodes, looked up fresh. The panel is
  // rebuilt by render() mid-run, so a captured reference is detached by the
  // next iteration — which is why the run finished silently the first time
  // this was measured, reporting nothing at all.
  const live = () => ({
    status: document.querySelector('.mapfill-status'),
    actions: document.querySelector('.mapfill-actions'),
  });

  function paint(msg, kind) {
    const node = live().status;
    if (!node) return;
    clear(node);
    if (!msg) return;
    node.appendChild(el('div', {
      class: kind === 'error' ? 'small pill bad' : 'small muted',
      style: 'display:inline-block;margin-top:10px', text: msg,
    }));
  }

  const startBtn = el('button', {
    class: 'btn primary',
    text: 'Summarise ' + pending.length + ' topic' + (pending.length === 1 ? '' : 's') + ' →',
    onclick: run,
  });
  const stopBtn = el('button', { class: 'btn ghost', text: 'Stop after this one', onclick: () => { MAP_FILL.stopped = true; } });

  // A run already in flight, redrawing this panel mid-batch, must offer the STOP
  // button rather than a second start. A start button here would let a second
  // click launch a parallel batch over the same topics — the one path in this
  // file that would spend the learner's money twice.
  if (MAP_FILL.running) actions.appendChild(stopBtn);
  else actions.appendChild(startBtn);

  async function run() {
    if (MAP_FILL.running) return;
    // Re-read at click time: the list may have changed since this panel was
    // drawn, and a topic summarised in another tab must not be paid for twice.
    const todo = mapFillCandidates();
    if (!todo.length) { paint('Nothing left to summarise.', 'ok'); return; }
    if (!settings.apiKey) { paint('No API key set — add one in Settings first.', 'error'); return; }

    MAP_FILL.running = true;
    MAP_FILL.stopped = false;
    const row = live().actions;
    if (row) { clear(row); row.appendChild(stopBtn); }
    // The panel redraws under each topic (see below) and a redraw rebuilds
    // this row, so the start button can reappear mid-run. Strip it from the
    // live DOM after every redraw — a second one would double-spend.
    MAP_FILL.stripStart = () => {
      for (const b of document.querySelectorAll('.mapfill-actions button')) {
        if (/Summarise/.test(b.textContent)) b.remove();
      }
      if (!document.querySelector('.mapfill-actions button')) {
        const live2 = document.querySelector('.mapfill-actions');
        if (live2) live2.appendChild(stopBtn);
      }
    };

    let done = 0;
    const failed = [];

    for (const t of todo) {
      if (MAP_FILL.stopped) break;
      paint('Summarising ' + (done + 1) + ' of ' + todo.length + ': ' + t.title + '…');
      try {
        await extractMemory(t);
        done++;
      } catch (e) {
        // One failure must not abandon the rest: a bad reply on topic 4 says
        // nothing about topic 5, and the batch is resumable, so the honest thing
        // is to record it and carry on.
        failed.push(t.title);
        if (e && e.name === 'CancelError') break;
      }
      // Redraw so the graph gains the node just written. This REBUILDS this
      // panel, which is why every write above goes back through live().
      if (typeof render === 'function') render();
      if (typeof MAP_FILL.stripStart === 'function') MAP_FILL.stripStart();
    }

    MAP_FILL.running = false;
    const end = live();
    if (end.actions) {
      clear(end.actions);
      if (failed.length || MAP_FILL.stopped) {
        end.actions.appendChild(el('button', { class: 'btn ghost small', text: 'Retry the rest →', onclick: () => render() }));
      }
    }
    if (failed.length) {
      paint('Done ' + done + ' of ' + todo.length + '. ' + failed.length + ' failed: ' + failed.join(', ') + '. Open the topic and finish it once to retry.', 'error');
    } else if (MAP_FILL.stopped) {
      paint('Stopped after ' + done + ' of ' + todo.length + '. Everything so far is saved.', 'ok');
    } else {
      paint('All ' + done + ' summarised. The graph below is now the whole picture.', 'ok');
    }
  }

  return panel;
}

