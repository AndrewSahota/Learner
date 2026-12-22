// ─── Topic CRUD ────────────────────────────────────────────────────────────
//
// GRASP LEVELS (per topic, 1..5):
//   1 = Aware    — heard of it, can recognize the name
//   2 = Familiar — can describe what it is in rough terms
//   3 = Working  — can apply it; can answer problems that use it
//   4 = Deep     — can derive it from foundations; understands why
//   5 = Fluent   — can teach it; sees connections to other domains
//
// Plus per-strand mastery inside the topic. Both auto-set by the system
// and manually adjustable.
const GRASP_LABELS = { 1: 'Aware', 2: 'Familiar', 3: 'Working', 4: 'Deep', 5: 'Fluent' };
const GRASP_COLORS = { 1: '#5a5f6e', 2: '#7a8a9a', 3: '#5fa8d3', 4: '#6dd58c', 5: '#b3a4ff' };

function newTopic() { return {
  id: uid('t'),
  title: '',
  description: '',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  // Study depth: 'undergrad' (default) or 'jee' (JEE-Advanced grade). Comes
  // from the Settings default; changeable per topic on the topic page.
  depth: settings.depth === 'jee' ? 'jee' : 'undergrad',
  goal: { raw: '', clarified: '', forkQuestion: '', forkOptions: [], chosen: null },
  probe: { strands: [], strandHistory: [], complete: false, startedAt: Date.now() },
  plan: null, // { rationale, nodes, edges, mermaid, approved, currentNodeId, log: [] }
  // Per-topic grasp. Set initially from the probe; refined during teaching.
  // strandMastery is keyed by strand name; absent = not yet assessed.
  grasp: 1, // 1..5
  strandMastery: {}, // { [strandName]: { level: 1..5, evidence: '...' } }
  manualGrasp: false, // true if the user overrode the auto value
  memoryExtracted: false, // true once we've extracted summary/concepts/links
}; }
function getTopic(id) { return state.topics[id]; }
function saveCurrentTopic() { saveState(); }

// ─── Memory store ──────────────────────────────────────────────────────────
//
// One global store, indexed by topic id. Populated when a topic is
// completed (all nodes confirmed) and used by future probes to skip
// strands the learner has already mastered.
//
// Shape:
//   state.memory = {
//     [topicId]: {
//       summary: '...',
//       concepts: [{ name, description, importance: 1..3 }],
//       dependsOn: [topicId, ...],   // explicit topic-level links
//       relatedTo: [topicId, ...],   // soft links the AI suggested
//       extractedAt: ts
//     }
//   }
//
// `concepts` is a flat global list we derive from this for fast lookup.
function getMemoryFor(topicId) { return state.memory?.[topicId]; }
function allConcepts() {
  const out = [];
  for (const [tid, m] of Object.entries(state.memory || {})) {
    for (const c of m.concepts || []) {
      // Normalize defensively: legacy/imported records may lack fields.
      const name = String(c && c.name || '').trim();
      if (!name) continue;
      out.push({
        name,
        description: String(c.description || '').trim(),
        importance: Math.max(1, Math.min(3, Number(c.importance) || 2)),
        topicId: tid,
      });
    }
  }
  return out;
}

// Infer which existing topics might be relevant to a new topic, by:
// 1. Any explicit `dependsOn` / `relatedTo` link from a completed topic
// 2. Any concept name that appears in the new topic's title/description
function findRelevantPriorTopics(newTopic) {
  const out = []; // [{ topic, reason, matchingConcepts: [...] }]
  const text = (newTopic.title + ' ' + (newTopic.description || '')).toLowerCase();
  for (const [tid, m] of Object.entries(state.memory || {})) {
    const t = state.topics[tid]; if (!t) continue;
    const matchingConcepts = (m.concepts || []).filter(c => {
      const name = c && String(c.name || '').trim();
      return name && text.includes(name.toLowerCase());
    });
    const linked = (m.dependsOn || []).includes(newTopic.id) || (m.relatedTo || []).includes(newTopic.id);
    if (matchingConcepts.length > 0 || linked) {
      out.push({ topic: t, memory: m, matchingConcepts, linked });
    }
  }
  return out;
}

// ─── Topic map model ───────────────────────────────────────────────────────
//
// topicMapModel() derives the whole topic graph the concept map renders from:
// one node per topic, one DEDUPLICATED edge per connected pair carrying the
// evidence behind it, and a byTopic index so "what touches this topic?" is one
// lookup instead of a scan of every edge.
//
//   { nodes: [{ id, title, subject, chapterId, chapterTitle, part, parts,
//               confirmed, total }],
//     edges: [{ a, b, items: [...], concepts: [...], explicit }],
//     byTopic: { [topicId]: [edgeIndex, ...] } }
//
// PURE. It reads state and nothing else — never writes it, never calls
// saveState(), never touches syItems/syllabus/memory, never reads settings or
// the API key. Imported backups and legacy topics may carry no plan, no sy, no
// memory, and may hold covers/concepts/dependsOn as something other than an
// array, so every access is defensive: one malformed topic costs itself, never
// the screen. That is why nothing here trusts a shape.
//
// THREE EDGE SOURCES, merged into ONE edge per pair (items ∪, concepts ∪,
// explicit ∨) — a pair linked two ways is one relationship to read, not two:
//   1. shared syllabus items in plan.covers — the STRONG edge
//   2. a concept name found in another topic's lesson text — the DOTTED edge
//   3. memory dependsOn / relatedTo — explicit. relatedTo is only a soft
//      suggestion, but the app has always drawn it, so it belongs here and the
//      caller decides how much weight to give it.
//
// chapterById() lives in driver.js, which index.html loads AFTER this file.
// That is safe: load order governs when top-level code RUNS, not when a
// function BODY may reference another global, and this is only ever called at
// render time — long after every script tag has executed. It is still guarded
// with typeof (the same guard store.js already uses for computeChapterParts
// below), so a harness or a future split that loads store.js alone degrades to
// a null chapter title instead of throwing.
function topicMapModel() {
  const src = (typeof state === 'object' && state) ? state : {};
  const topics = (src.topics && typeof src.topics === 'object') ? src.topics : {};
  const list = Object.entries(topics).filter(([, t]) => t && typeof t === 'object');

  // A plan's nodes are the only place lesson text lives; read them once and
  // defensively, because a hand-written or imported plan can be anything.
  const planNodesOf = (t) => (t.plan && Array.isArray(t.plan.nodes))
    ? t.plan.nodes.filter(n => n && typeof n === 'object')
    : [];

  // ---- nodes -------------------------------------------------------------
  // TWO fixed groups: topics assigned to a syllabus chapter, then topics not.
  // An unassigned topic cannot be clustered — there is no chapter for it to sit
  // in — so it goes last however its chapter number would have sorted. Inside
  // the assigned group, chapter number ascending, and chapter parts kept
  // adjacent; ties fall through to title then id so the order the caller
  // renders straight from is fully deterministic.
  const chapterNum = (chapterId) => {
    const n = parseInt(String(chapterId).split(':')[1], 10);
    return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
  };
  const nodes = list.map(([id, t]) => {
    const pnodes = planNodesOf(t);
    const chapterId = (t.sy && t.sy.chapterId) || null;
    const loc = (chapterId && typeof chapterById === 'function') ? chapterById(chapterId) : null;
    return {
      id,
      title: String(t.title == null ? '' : t.title),
      subject: (t.sy && t.sy.subject) || null,
      chapterId,
      chapterTitle: (loc && loc.chapter) ? loc.chapter.title : null,
      part: (t.sy && t.sy.part != null) ? t.sy.part : null,
      parts: (t.sy && t.sy.parts != null) ? t.sy.parts : null,
      confirmed: pnodes.filter(n => n.status === 'confirmed').length,
      total: pnodes.length,
    };
  });
  nodes.sort((x, y) => {
    const gx = x.chapterId ? 0 : 1, gy = y.chapterId ? 0 : 1;
    if (gx !== gy) return gx - gy;
    if (gx === 0) {
      const c = chapterNum(x.chapterId) - chapterNum(y.chapterId);
      if (c) return c;
      const p = (x.part || 0) - (y.part || 0);
      if (p) return p;
    }
    if (x.title !== y.title) return x.title < y.title ? -1 : 1;
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
  });

  const order = new Map();       // topicId -> index in nodes
  nodes.forEach((n, i) => order.set(n.id, i));

  // Lesson text per topic: every node's label and establishment, lowercased.
  const lessonText = new Map();
  for (const [id, t] of list) {
    lessonText.set(id, planNodesOf(t)
      .map(n => String(n.label == null ? '' : n.label) + '\n' + String(n.establishment == null ? '' : n.establishment))
      .join('\n')
      .toLowerCase());
  }

  // ---- edges -------------------------------------------------------------
  // Keyed `a` + NUL + `b` with a <= b, so a pair is written ONCE however many
  // sources find it and the later sources union into the first edge instead
  // of appending a duplicate the caller would have to fold.
  const edges = [];
  const byPair = new Map();
  const edgeFor = (a, b) => {
    const x = a < b ? a : b, y = a < b ? b : a;
    if (x === y || !order.has(x) || !order.has(y)) return null; // no self-links, no edges off-map
    const key = x + '\u0000' + y;
    let e = byPair.get(key);
    if (!e) {
      e = { a: x, b: y, items: [], concepts: [], explicit: false, itemNames: new Set(), conceptNames: new Map() };
      byPair.set(key, e);
      edges.push(e);
    }
    return e;
  };

  // 1. Shared syllabus items. Two topics covering the same item have, by
  //    definition, taught the same syllabus line — the strongest evidence the
  //    data can offer. Inverted item -> holders so this costs one pass, not a
  //    quadratic rescan of every topic against every other.
  const holders = new Map();     // itemId -> [topicId, ...]
  const itemNames = new Map();   // itemId -> display name
  for (const [id, t] of list) {
    const covers = (t.plan && Array.isArray(t.plan.covers)) ? t.plan.covers : [];
    for (const cov of covers) {
      const itemId = (cov && typeof cov.itemId === 'string') ? cov.itemId : null;
      if (!itemId) continue;
      const seen = holders.get(itemId);
      if (seen) { if (seen.indexOf(id) === -1) seen.push(id); }
      else holders.set(itemId, [id]);
      // covers[].name is the short display name the mapping pass already
      // derived; older records carry only the item text, so fall back to the
      // helper that owns that derivation rather than inlining a variant of it.
      // The item id is the last resort: a strong edge must never be left with
      // no evidence on it.
      const name = String(cov.name || syllabusItemName(cov.text) || '').trim() || itemId;
      const prev = itemNames.get(itemId);
      if (prev == null || (prev === itemId && name !== itemId)) itemNames.set(itemId, name);
    }
  }
  for (const [itemId, on] of holders) {
    if (on.length < 2) continue;
    for (let i = 0; i < on.length; i++) {
      for (let j = i + 1; j < on.length; j++) {
        const e = edgeFor(on[i], on[j]);
        if (e) e.itemNames.add(itemNames.get(itemId) || itemId);
      }
    }
  }

  // 2. Concept overlap. A concept only counts when it is specific enough to
  //    be worth matching — 10 characters or more, OR more than one word, so
  //    "spin" and "state" cannot fire — and when it lands on a WORD boundary.
  //    indexOf() does neither: it matched "spin" inside "spinach". Regex
  //    metacharacters in a concept name ("L'Hôpital's", "$Ne_2$") are escaped
  //    so a name can never be read as a pattern, and a name that still will
  //    not compile is skipped rather than allowed to throw out of the model.
  const WORDY = /[A-Za-z0-9_]/;
  const reFor = (name) => {
    const notWord = '(^|[^A-Za-z0-9_])';
    const lead = WORDY.test(name[0]) ? notWord : '';
    const tail = WORDY.test(name[name.length - 1]) ? '($|[^A-Za-z0-9_])' : '';
    try {
      return new RegExp(lead + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + tail);
    } catch (e) {
      return null;
    }
  };
  const mem = (src.memory && typeof src.memory === 'object') ? src.memory : {};
  for (const [id, m] of Object.entries(mem)) {
    if (!m || typeof m !== 'object' || !order.has(id)) continue;
    const concepts = Array.isArray(m.concepts) ? m.concepts : [];
    for (const c of concepts) {
      // Tolerate a bare string where the record shape says { name, … }.
      const raw = (c && typeof c === 'object') ? c.name : c;
      const display = String(raw == null ? '' : raw).trim();
      const name = display.toLowerCase();
      if (!name) continue;
      if (name.length < 10 && name.indexOf(' ') === -1) continue;
      const re = reFor(name);
      if (!re) continue;
      for (const [other, text] of lessonText) {
        if (other === id || !text || !re.test(text)) continue;
        const e = edgeFor(id, other);
        // Key on the lowercased name so two spellings of one concept cannot
        // land twice, but show the learner's own capitalisation.
        if (e && !e.conceptNames.has(name)) e.conceptNames.set(name, display);
      }
    }
  }

  // 3. Explicit links, from either end. dependsOn and relatedTo both name
  //    topic ids; relatedTo is only a soft suggestion, but it was already
  //    drawn as a link, so the caller gets it and styles it apart itself.
  for (const [id, m] of Object.entries(mem)) {
    if (!m || typeof m !== 'object' || !order.has(id)) continue;
    for (const field of ['dependsOn', 'relatedTo']) {
      const ids = Array.isArray(m[field]) ? m[field] : [];
      for (const other of ids) {
        if (typeof other !== 'string') continue;
        const e = edgeFor(id, other);
        if (e) e.explicit = true;
      }
    }
  }

  // Order edges by the NODE order, so the array reads left to right the way the
  // map does and byTopic's indices are meaningful. Then flatten the
  // accumulate-only sets into the plain arrays the caller renders from.
  edges.sort((x, y) => (order.get(x.a) - order.get(y.a)) || (order.get(x.b) - order.get(y.b)));
  const byTopic = {};
  for (const n of nodes) byTopic[n.id] = []; // every node has an entry, empty or not
  edges.forEach((e, i) => {
    e.items = [...e.itemNames].sort();
    e.concepts = [...e.conceptNames.values()].sort();
    delete e.itemNames;
    delete e.conceptNames;
    byTopic[e.a].push(i);
    byTopic[e.b].push(i);
  });

  return { nodes, edges, byTopic };
}

// ─── JEE syllabus layer ────────────────────────────────────────────────────
//
// The learner's JEE Advanced syllabus file (markdown) is parsed into a stable
// tree of subjects → numbered chapters → items, kept in state.syllabus
// (localStorage). When a plan is generated, a background pass maps its lesson
// nodes onto that tree (state: plan.covers). Confirming a node during
// teaching registers the items it covered in a cross-topic registry
// (state.syItems): name, chapter, mastery level, and WHERE it was learned.
// Later plan generations see the registry and can reuse covered items instead
// of teaching them from scratch.
//
// This layer is AWARE, not a fence: coverage and reuse are advisory hints.
// Nothing prevents teaching content that the syllabus does not list, and
// items can legitimately be needed across subjects (physics ↔ chemistry).
const SUBJECT_CODES = { chem: 'Chemistry', phy: 'Physics', math: 'Mathematics' };
// The three SUBJECT line inks, kept deliberately separate from --accent. The
// enamel/transit system gives the app one action ink (--go) and three subject
// inks; physics used to share --accent with every highlight in the UI, which
// is what made three subjects read as three unrelated glows instead of three
// lines on one map. Both callers paint marks (bar fills), never text, so these
// are the line inks rather than their -t text tints.
const SUBJECT_COLORS = { chem: 'var(--ink-chem)', phy: 'var(--ink-phy)', math: 'var(--ink-math)' };

// The syllabus file has a few LaTeX escapes missing their backslash
// ($lpha$, $eta$); normalize so KaTeX and the model see clean math.
//
// An earlier tooling pass interpreted the LaTeX escapes \a and \b as C/Python
// escape sequences, so some items carry U+0007 (BEL) or U+0008 (BS) where the
// backslash belonged — "$<BEL>lpha$" instead of "$\alpha$". Those characters
// are invisible, so they reached the registry and the plan prompts unnoticed.
// Strip any stray control character FIRST: the repairs below need "$lpha$"
// contiguous, and a control character sitting between the $ and the l is
// exactly why the old version silently failed to fix them.
function fixSyllabusMath(s) {
  return String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\$lpha\$/g, '$\\alpha$')
    .replace(/\$eta\$/g, '$\\beta$');
}

// Parse the syllabus markdown into subjects → chapters (numbered) → items.
// Nested ("- " under "  - ") bullets become their own items with a parentId.
function parseSyllabusMarkdown(raw) {
  const subjects = [];
  let cur = null, chapter = null, parent = null, sub = 0;
  const lines = String(raw || '').split(/\r?\n/);
  for (const line of lines) {
    const h2 = /^##[ \t]+(.+?)[ \t]*$/.exec(line);
    if (h2) {
      const name = h2[1].trim();
      const lower = name.toLowerCase();
      // Physics and chemistry are matched before mathematics: a subject could
      // legitimately be named "Mathematical Physics", and 'phys' should win.
      const code = lower.includes('chem') ? 'chem'
        : lower.includes('phys') ? 'phy'
          : lower.includes('math') ? 'math'
            : 'subj' + subjects.length;
      cur = { name, code, chapters: [] };
      subjects.push(cur);
      chapter = null; parent = null; sub = 0;
      continue;
    }
    const h3 = /^###[ \t]+(\d+)[.)]?[ \t]+(.+?)[ \t]*$/.exec(line);
    if (h3 && cur) {
      chapter = { num: parseInt(h3[1], 10), title: h3[2].trim(), items: [] };
      cur.chapters.push(chapter);
      parent = null; sub = 0;
      continue;
    }
    if (!chapter) continue;
    const mSub = /^[ \t]+[-*][ \t]+(.+?)[ \t]*$/.exec(line);
    const mItem = /^[-*][ \t]+(.+?)[ \t]*$/.exec(line);
    if (mItem && !mSub) {
      sub = 0;
      const text = fixSyllabusMath(mItem[1].replace(/\*\*/g, '').trim());
      const id = `${cur.code}:${chapter.num}:${chapter.items.length + 1}`;
      parent = { id, text };
      chapter.items.push({ id, text });
    } else if (mSub && parent) {
      sub++;
      const text = fixSyllabusMath(mSub[1].replace(/\*\*/g, '').trim());
      chapter.items.push({ id: `${parent.id}.${sub}`, text, parentId: parent.id });
    }
  }
  return { subjects };
}

function syllabusLookup(itemId) {
  const syl = state.syllabus;
  if (!syl) return null;
  for (const s of syl.subjects) {
    for (const c of s.chapters) {
      const it = c.items.find(x => x.id === itemId);
      if (it) return { subject: s, chapter: c, item: it };
    }
  }
  return null;
}

// Compact full listing (id + text per item) sent to the mapping model.
function syllabusContextText() {
  const out = [];
  for (const s of state.syllabus.subjects) {
    out.push('### ' + s.name);
    for (const c of s.chapters) {
      out.push(String(c.num) + '. ' + c.title);
      for (const it of c.items) out.push('[' + it.id + '] ' + it.text);
    }
  }
  return out.join('\n');
}

function syRegistry() {
  if (!state.syItems) state.syItems = {};
  return state.syItems;
}

// "You already know these syllabus items (from other topics)" — injected into
// plan generation so matching nodes become review/connect steps instead of
// full re-teaching (unless the new goal genuinely goes deeper).
function priorSyllabusCoverage(topic) {
  const rows = [];
  for (const rec of Object.values(syRegistry())) {
    if (!rec || !rec.learnedIn || rec.learnedIn.length === 0) continue;
    const mine = rec.learnedIn.filter(l => l.topicId === topic.id);
    if (mine.length > 0) continue; // covered inside this very topic
    const others = rec.learnedIn.filter(l => state.topics[l.topicId]);
    if (others.length === 0) continue;
    const level = Math.max.apply(null, others.map(o => o.level));
    const titles = others.map(o => state.topics[o.topicId].title).filter(Boolean).join(', ');
    const subj = rec.subject ? (SUBJECT_CODES[rec.subject] || rec.subject) : '';
    rows.push(`${rec.name} [${[subj, rec.chapter].filter(Boolean).join(' · ')}] — known at level ${level} (learned in: ${titles})`);
  }
  if (rows.length === 0) return '';
  return '\n\nSYLLABUS COVERAGE ALREADY EARNED (the learner knows these syllabus items from earlier topics):\n' +
    rows.join('\n') +
    '\n\nIf a node you plan matches an item above, make it a SHORT review-and-connect node that references where it was learned — do not teach it from scratch. Exception: if THIS topic\'s goal genuinely demands going deeper than that coverage, teach it fully at the depth the goal needs. Never pad the plan with items merely listed here.';
}

const SYLLABUS_MAP_PROMPT = `You map the lesson nodes of a teaching plan onto the JEE Advanced syllabus list you are given.

Each syllabus line carries an id like [chem:7:3] or [phy:4:11] (subject:chapter:item). Each line is one coarse item; a node can legitimately cover a whole item or one idea inside a long ';'-joined line.

RULES:
- A node maps to an item when the node's lesson ESSENTIALLY teaches that syllabus content (same concept, same depth intent). Cross-subject is fine: physics content maps to the physics item, chemistry content to the chemistry item.
- One node may map to several items when it genuinely covers several; usually it maps to one or none. NEVER force a mapping for generic nodes (methods, soft skills, review glue, custom content).
- If two items are plausible, pick the most central; note the alternative in "note".
- Reply with mappings only for nodes that truly match.

RESPONSE FORMAT (JSON only):
{
  "mappings": [
    { "nodeId": "<node id>", "itemId": "<exact syllabus id>", "note": "<one short line: why this item>" }
  ]
}`;

// Background mapping pass: one call per plan, run automatically after fresh
// generation and via the plan-page button for older plans.
async function mapPlanToSyllabus(t) {
  const plan = t.plan;
  if (!plan || !state.syllabus || !Array.isArray(plan.nodes) || plan.nodes.length === 0) return;
  if (plan.syStatus === 'busy') return;
  plan.syAutoDone = true; // counts as the automatic attempt (retry via button)
  plan.syStatus = 'busy';
  plan.syError = null;
  saveCurrentTopic();
  if ((state.route.name === 'plan' || state.route.name === 'topic') && state.route.id === t.id) render();

  const nodesTxt = plan.nodes.map(n =>
    `[${n.id}] ${n.label} (${n.kind || 'derived'})\n  ${String(n.establishment || '').replace(/\s+/g, ' ').slice(0, 600)}`).join('\n');
  try {
    const out = await callLLM({
      system: SYLLABUS_MAP_PROMPT,
      user: `Topic: ${t.title}\nGoal: ${t.goal.clarified || '(none)'}\n\nSYLLABUS ITEMS:\n${syllabusContextText()}\n\nLESSON NODES TO MAP:\n${nodesTxt}`,
      maxTokens: 4000,
      timeoutMs: 150000,
      maxRetries: 1,
    });
    const covers = [];
    for (const m of (out.data && Array.isArray(out.data.mappings) ? out.data.mappings : [])) {
      if (!m || typeof m.itemId !== 'string') continue;
      const node = plan.nodes.find(n => n.id === m.nodeId);
      const loc = syllabusLookup(m.itemId);
      if (!node || !loc) continue;
      covers.push({
        nodeId: node.id,
        itemId: m.itemId,
        name: syllabusItemName(loc.item.text),
        subject: loc.subject.code,
        chapter: loc.chapter.title,
        text: loc.item.text,
        note: m.note || '',
      });
    }
    if (state.topics[t.id] && state.topics[t.id].plan === plan) {
      plan.covers = covers;
      plan.syStatus = 'done';
      plan.syAt = Date.now();
      saveCurrentTopic();
    }
  } catch (e) {
    if (state.topics[t.id] && state.topics[t.id].plan === plan) {
      plan.syStatus = 'error';
      plan.syError = e && e.message ? e.message : String(e);
      saveCurrentTopic();
    }
  }
  if ((state.route.name === 'plan' || state.route.name === 'topic') && state.route.id === t.id) render();
}

// Register items covered by a node once it is CONFIRMED during teaching.
function registerNodeCoverage(topic, node) {
  const plan = topic.plan;
  if (!plan || !state.syllabus || !Array.isArray(plan.covers)) return;
  const reg = syRegistry();
  for (const entry of plan.covers) {
    if (entry.nodeId !== node.id) continue;
    const lastQ = (node.quizHistory || []).slice(-1)[0] || {};
    let level = 2; // confirmed without evidence of a correct quiz
    if (lastQ && lastQ.skipped) level = 2;
    else if (lastQ && lastQ.isCorrect) level = (topic.grasp || 3) >= 4 ? 4 : 3;
    let rec = reg[entry.itemId];
    if (!rec) {
      rec = reg[entry.itemId] = {
        id: entry.itemId,
        name: entry.name || syllabusItemName(entry.text),
        subject: entry.subject,
        chapter: entry.chapter,
        text: entry.text || '',
        mastery: 0,
        known: false,
        learnedIn: [],
      };
    }
    const seen = rec.learnedIn.find(l => l.topicId === topic.id && l.nodeId === node.id);
    const row = { topicId: topic.id, nodeId: node.id, level, at: Date.now() };
    if (seen) Object.assign(seen, row);
    else rec.learnedIn.push(row);
    rec.known = false; // real learning supersedes a prior-knowledge mark
    rec.mastery = Math.max(rec.mastery, level);
  }
}

// Map automatically, ONCE, the first time a plan is seen after the syllabus
// is loaded — this covers plans generated before the syllabus existed. A
// plan that errored keeps its status and the page offers Retry (no silent
// re-hammering on every visit). Hand-written plans are never auto-mapped.
function ensurePlanSyllabusMapping(topic) {
  if (!state.syllabus) return;
  const plan = topic.plan;
  if (!plan || plan.manual || plan.syAutoDone) return;
  if (!Array.isArray(plan.nodes) || plan.nodes.length === 0) return;
  if (plan.syStatus === 'busy') return;
  plan.syAutoDone = true;
  saveCurrentTopic();
  mapPlanToSyllabus(topic);
}

function unregisterTopicSyllabus(topicId) {
  const reg = syRegistry();
  for (const id of Object.keys(reg)) {
    const before = reg[id].learnedIn.length;
    reg[id].learnedIn = reg[id].learnedIn.filter(l => l.topicId !== topicId);
    if (before !== reg[id].learnedIn.length && reg[id].learnedIn.length === 0) delete reg[id];
  }
}

function unregisterNodeSyllabus(topicId, nodeId) {
  const reg = syRegistry();
  for (const id of Object.keys(reg)) {
    const r = reg[id];
    r.learnedIn = r.learnedIn.filter(l => !(l.topicId === topicId && l.nodeId === nodeId));
    if (r.learnedIn.length === 0) delete reg[id];
    else r.mastery = Math.max.apply(null, r.learnedIn.map(l => l.level));
  }
}

// Drop registry rows whose topic no longer exists (imports etc.).
function reconcileSyllabusRegistry() {
  const reg = syRegistry();
  const topics = state.topics || {};
  for (const id of Object.keys(reg)) {
    const r = reg[id];
    r.learnedIn = (r.learnedIn || []).filter(l => topics[l.topicId]);
    // A row with no topic links is NOT automatically garbage. "I already know
    // this" — set by the syllabus audit — is exactly that shape: prior knowledge
    // with no topic attached to it. Deleting those destroyed the learner's
    // audit marks every time a backup was imported (16 rows -> 11, losing
    // phy:1:1/1:2/1:3/1:3.2 and chem:4:1) while the toast said "Imported."
    if (r.learnedIn.length === 0) {
      if (r.known !== true) delete reg[id];
      continue; // a known-only row keeps the mastery it was recorded with
    }
    r.mastery = Math.max.apply(null, r.learnedIn.map(l => l.level));
  }
}

function clearAllSyllabus() {
  delete state.syllabus;
  delete state.syItems;
  for (const t of Object.values(state.topics)) {
    if (t.plan) { delete t.plan.covers; delete t.plan.syStatus; delete t.plan.syError; }
  }
  saveState();
}

// Panels ---------------------------------------------------------------------
function syllabusPlanPanel(t, plan) {
  if (!state.syllabus) return null;
  if (plan.syStatus === 'busy') {
    return el('div', { class: 'panel' }, [
      el('div', { class: 'row' }, [
        el('span', { class: 'pill info', text: 'Mapping lessons to the syllabus…' }),
        el('span', { class: 'muted small', text: 'Background pass — tags each lesson with the syllabus items it covers (cross-subject allowed).' }),
      ]),
    ]);
  }
  if (plan.syStatus === 'error') {
    return el('div', { class: 'panel' }, [
      el('div', { class: 'row between' }, [
        el('div', { class: 'pill bad', text: 'Syllabus mapping failed' }),
        el('span', { class: 'muted small', text: String(plan.syError || '') }),
        el('button', { class: 'btn ghost', text: 'Retry', onclick: () => { mapPlanToSyllabus(t); render(); } }),
      ]),
    ]);
  }
  if (!Array.isArray(plan.covers) || plan.covers.length === 0) {
    return el('div', { class: 'panel' }, [
      el('div', { class: 'row between' }, [
        el('span', { class: 'muted small', text: 'Tag these lessons with the JEE syllabus items they cover. Once confirmed during teaching, the items register as learned and later topics reuse them.' }),
        el('button', { class: 'btn ghost', text: 'Map lessons to syllabus', onclick: () => { mapPlanToSyllabus(t); render(); } }),
      ]),
    ]);
  }
  return el('div', { class: 'panel' }, [
    el('div', { class: 'row between' }, [
      el('div', { class: 'row' }, [
        el('span', { class: 'pill ok', text: `Mapped ${plan.covers.length} lesson${plan.covers.length === 1 ? '' : 's'} to the syllabus` }),
        el('span', { class: 'muted small', text: 'Shown on the topic page under "Covers in the JEE syllabus".' }),
      ]),
      el('button', { class: 'btn ghost', text: 'Re-map', onclick: () => { mapPlanToSyllabus(t); render(); } }),
    ]),
  ]);
}

function coversPanel(t) {
  const plan = t.plan;
  if (!state.syllabus) return null;
  const covers = plan && Array.isArray(plan.covers) ? plan.covers : [];
  if (covers.length === 0) return null;
  const wrap = el('div', { class: 'panel' });
  wrap.appendChild(el('h3', { text: 'Covers in the JEE syllabus' }));
  wrap.appendChild(el('p', { class: 'muted small', text: 'The lessons of this topic map onto these syllabus items. Confirm a lesson to register the items it covers as learned (available to future topics).' }));
  const box = el('div', { style: 'display:flex; flex-wrap:wrap; gap:6px; margin-top:8px' });
  for (const c of covers) {
    const rec = state.syItems && state.syItems[c.itemId];
    const learnedHere = rec && rec.learnedIn.some(l => l.topicId === t.id);
    const color = SUBJECT_COLORS[c.subject] || 'var(--muted)';
    const chip = el('span', {
      class: 'pill',
      title: (c.subject ? (SUBJECT_CODES[c.subject] || c.subject) + ' · ' : '') + c.chapter + '\n' + (c.text || '') + (learnedHere ? '\n✓ learned in this topic' : '\n— not yet learned (confirm its lesson)'),
      style: `border-color:${color}; color:${color}; ${learnedHere ? 'background:var(--ok); border-color:var(--ok); color:#0f1115;' : ''} max-width:340px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;`,
    }, [c.name]);
    box.appendChild(chip);
  }
  wrap.appendChild(box);
  return wrap;
}

function renderSyllabusCoverage(root) {
  const syl = state.syllabus;
  if (!syl) return;
  const reg = syRegistry();
  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', { text: 'Syllabus coverage' }));
  panel.appendChild(el('p', { class: 'muted small', text: 'JEE Advanced syllabus imported from your markdown file. Items light up as you confirm lessons that cover them; future plans reuse what you already know.' }));
  for (const s of syl.subjects) {
    const subjWrap = el('div', { style: 'margin-top:12px' });
    subjWrap.appendChild(el('h3', { text: s.name }));
    for (const c of s.chapters) {
      const learned = c.items.filter(it => {
        const rec = reg[it.id];
        return rec && (rec.known === true || (Array.isArray(rec.learnedIn) && rec.learnedIn.length > 0));
      });
      const d = el('details', { style: 'margin-top:4px' });
      const pill = el('span', { class: 'pill ' + (learned.length > 0 ? 'ok' : ''), style: 'margin-left:8px', text: `${learned.length}/${c.items.length} learned` });
      d.appendChild(el('summary', {}, [
        el('span', { text: `${c.num}. ${c.title}` }),
        pill,
      ]));
      const list = el('ul', { class: 'list', style: 'margin-top:8px' });
      for (const it of c.items) {
        const rec = reg[it.id];
        const rows = rec && Array.isArray(rec.learnedIn) ? rec.learnedIn.filter(l => state.topics[l.topicId]) : [];
        const knownOnly = rec && rec.known === true && rows.length === 0;
        if (rows.length === 0 && !knownOnly) continue;
        list.appendChild(el('li', {}, [
          el('div', { class: 'grow' }, [
            el('div', { text: it.text.length > 120 ? it.text.slice(0, 120) + '…' : it.text }),
            rows.length ? el('div', { class: 'row', style: 'margin-top:4px; gap:6px' }, rows.map(l => {
              const t2 = state.topics[l.topicId];
              return el('button', { class: 'btn ghost small', text: `${t2.title || '?'} · level ${l.level}`, onclick: () => go({ name: 'topic', id: t2.id }) });
            })) : null,
          ]),
          knownOnly ? el('span', { class: 'pill info', text: 'prior knowledge' }) : null,
        ]));
      }
      if (learned.length > 0) {
        d.appendChild(list);
        subjWrap.appendChild(d);
      } else {
        subjWrap.appendChild(d); // show counts even with nothing learned yet
      }
    }
    panel.appendChild(subjWrap);
  }
  root.appendChild(panel);
}

// ─── Carrying learned state across a syllabus re-import ────────────────────
// Item ids are positional — `code:chapter:index` — so any edit that splits or
// renumbers chapters rewrites every id in that subject. Re-importing such a file
// used to be quietly destructive: registry entries whose ids no longer resolved
// were deleted (throwing away audited "I know this" marks), and wherever a
// renumbered id happened to collide with a DIFFERENT item the entry survived but
// silently re-pointed at the wrong syllabus text.
//
// So match items by their text across the change and rewrite every reference.
// Comparison normalises through fixSyllabusMath — the SAME repair the parser
// applies — so a text that changed only because the encoding was repaired
// (the BEL/BS -> \alpha/\beta fix) still matches its pre-repair self.
function normalizeItemText(s) {
  return fixSyllabusMath(s).replace(/\s+/g, ' ').trim();
}

// Registry entries and plan.covers carry BOTH the full item `text` and a short
// `name`: the first semicolon-delimited clause, capped. Every consumer should
// derive that the same way, so it lives here rather than being repeated — the
// migration below has to RE-derive it, and would otherwise quietly replace
// short display names with whole syllabus paragraphs.
function syllabusItemName(text) {
  return String(text == null ? '' : text).split(';')[0].trim().slice(0, 90);
}

function migrateSyllabusItemIds(newSubjects) {
  const summary = { remapped: 0, dropped: 0, lostLinks: 0, topics: 0, coversMoved: 0, coversDropped: 0 };
  const old = state.syllabus;
  // Validate everything BEFORE touching state. This function rewrites the
  // registry, topic assignments and plan covers in place, so a throw part-way
  // through leaves a half-migrated registry behind that the next saveState
  // persists — the caller catches the error and reports failure while the
  // damage is already in memory.
  if (!old || !Array.isArray(old.subjects)) return summary;
  if (!Array.isArray(newSubjects) || newSubjects.length === 0) return summary;
  if (old.subjects === newSubjects) {
    throw new Error('migrateSyllabusItemIds: the new syllabus is already installed, so the old numbering it matches against is gone. Call this BEFORE swapping state.syllabus.');
  }
  if (!state.topics || typeof state.topics !== 'object') return summary;

  const oldText = {};
  const oldChapter = {};
  for (const s of old.subjects) for (const c of s.chapters) for (const it of c.items) {
    oldText[it.id] = it.text;
    oldChapter[it.id] = s.code + ':' + c.num;
  }

  // Index the NEW file by id, and by normalised text keeping EVERY candidate:
  // one text can legitimately appear several times (chemistry has three
  // "Physical properties"), and a first-wins index silently moves an entry —
  // and its audited "known" mark — onto whichever duplicate came first.
  const byId = new Map();
  const byText = new Map();
  for (const s of newSubjects) for (const c of s.chapters) for (const it of c.items) {
    const rec = { item: it, chapter: c, subject: s };
    byId.set(it.id, rec);
    const key = normalizeItemText(it.text);
    if (!key) continue;
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(rec);
  }

  // For a duplicated text, resolve back to where the item actually came from:
  // same chapter first, then same subject, then the earliest occurrence.
  const pick = (cands, oldId) => {
    if (cands.length === 1) return cands[0];
    const want = oldChapter[oldId];
    const sameChapter = cands.find(c => c.subject.code + ':' + c.chapter.num === want);
    if (sameChapter) return sameChapter;
    const sameSubject = cands.find(c => c.subject.code === String(want).split(':')[0]);
    return sameSubject || cands[0];
  };

  // oldId -> { id, rec } | { id: null } (genuinely gone) | { foreign: true }
  const resolve = (oldId) => {
    if (!Object.prototype.hasOwnProperty.call(oldText, oldId)) return { id: oldId, foreign: true };
    const cands = byText.get(normalizeItemText(oldText[oldId]));
    if (!cands || !cands.length) return { id: null };
    const rec = pick(cands, oldId);
    return { id: rec.item.id, rec };
  };

  // 1. the learned-items registry
  const rebuilt = {};
  for (const [oldId, record] of Object.entries(syRegistry())) {
    const r = resolve(oldId);
    if (r.foreign) { rebuilt[oldId] = record; continue; }
    if (r.id === null) {
      summary.dropped++;
      summary.lostLinks += ((record.learnedIn || []).length);
      continue;
    }
    if (r.id !== oldId) summary.remapped++;
    rebuilt[r.id] = Object.assign({}, record, {
      id: r.id, // key and stored id are the same positional value — keep them in step
      name: syllabusItemName(r.rec.item.text),
      text: r.rec.item.text,
      subject: r.rec.subject.code,
      chapter: r.rec.chapter.title,
    });
  }
  state.syItems = rebuilt;

  // 2. topics: the items they were assigned, and the chapter they belong to.
  // One topic that fitted a broad chapter can now straddle two, so re-derive
  // chapterId and part/parts from where its items actually landed.
  for (const t of Object.values(state.topics)) {
    if (!t.sy) continue;
    let touched = false;
    if (Array.isArray(t.sy.items)) {
      const mapped = t.sy.items.map(resolve).filter(r => r.id !== null).map(r => r.id);
      if (mapped.length !== t.sy.items.length) touched = true;
      t.sy.items = mapped;
    }
    const tally = new Map();
    const chapterOf = new Map();
    for (const id of (t.sy.items || [])) {
      const rec = byId.get(id);
      if (!rec) continue;
      const key = rec.subject.code + ':' + rec.chapter.num;
      tally.set(key, (tally.get(key) || 0) + 1);
      chapterOf.set(key, rec.chapter);
    }
    if (tally.size) {
      let best = null, bestN = -1;
      for (const [key, n] of tally) if (n > bestN) { best = key; bestN = n; }
      if (best && best !== t.sy.chapterId) { t.sy.chapterId = best; touched = true; }
      const chapter = chapterOf.get(best);
      if (chapter && typeof computeChapterParts === 'function') {
        const parts = computeChapterParts(chapter);
        let bestPart = 0, bestPartN = -1;
        parts.forEach((ids, i) => {
          const n = (t.sy.items || []).filter(id => ids.indexOf(id) !== -1).length;
          if (n > bestPartN) { bestPartN = n; bestPart = i; }
        });
        t.sy.part = bestPart + 1;
        t.sy.parts = parts.length;
      }
    }
    if (touched) summary.topics++;
  }

  // 3. generated plans pin the items they claim to cover
  for (const t of Object.values(state.topics)) {
    const covers = t.plan && t.plan.covers;
    if (!Array.isArray(covers)) continue;
    const kept = [];
    for (const cov of covers) {
      if (!cov || !cov.itemId) { kept.push(cov); continue; }
      const r = resolve(cov.itemId);
      if (r.foreign) { kept.push(cov); continue; }
      if (r.id === null) { summary.coversDropped++; continue; }
      if (r.id !== cov.itemId) summary.coversMoved++;
      kept.push(Object.assign({}, cov, {
        itemId: r.id,
        name: syllabusItemName(r.rec.item.text),
        subject: r.rec.subject.code,
        chapter: r.rec.chapter.title,
        text: r.rec.item.text,
      }));
    }
    t.plan.covers = kept;
  }

  return summary;
}

// Would importing this file forget anything the learner has earned? Pure — it
// reads the current syllabus and registry and mutates nothing, so the import can
// ask *before* it destroys anything. A hand-edited syllabus has real failure
// modes: demoting "## CHEMISTRY" to "# CHEMISTRY" drops a whole subject, and
// rewording a single item orphans that item's history. The import used to apply
// both silently, reporting only what it carried.
function syllabusImportLoss(newSubjects) {
  const out = { entries: 0, links: 0, known: 0 };
  const old = state.syllabus;
  if (!old || !Array.isArray(old.subjects) || !Array.isArray(newSubjects)) return out;
  const oldText = {};
  for (const s of old.subjects) for (const c of s.chapters) for (const it of c.items) oldText[it.id] = it.text;
  const present = new Set();
  for (const s of newSubjects) for (const c of s.chapters) for (const it of c.items) {
    const key = normalizeItemText(it.text);
    if (key) present.add(key);
  }
  for (const [id, rec] of Object.entries(state.syItems || {})) {
    if (!Object.prototype.hasOwnProperty.call(oldText, id)) continue; // not from this syllabus
    if (present.has(normalizeItemText(oldText[id]))) continue;
    out.entries++;
    out.links += ((rec.learnedIn || []).length);
    if (rec.known === true) out.known++;
  }
  return out;
}

function importSyllabusFile(file) {
  if (!file) return;
  file.text().then(text => {
    try {
      const parsed = parseSyllabusMarkdown(text);
      const items = parsed.subjects.reduce((a, s) => a + s.chapters.reduce((b, c) => b + c.items.length, 0), 0);
      if (parsed.subjects.length === 0 || items === 0) throw new Error('No subjects/chapters found — is this a markdown syllabus with ## subjects and ### numbered chapters?');
      // Nothing has been touched yet, so this is the moment to ask.
      const loss = syllabusImportLoss(parsed.subjects);
      if (loss.entries > 0 && typeof confirm === 'function') {
        const bits = [];
        if (loss.links) bits.push(`${loss.links} topic link${loss.links === 1 ? '' : 's'}`);
        if (loss.known) bits.push(`${loss.known} "I know this" mark${loss.known === 1 ? '' : 's'}`);
        const detail = bits.length ? ` (${bits.join(', ')})` : '';
        const go = confirm(`This file no longer contains ${loss.entries} syllabus item${loss.entries === 1 ? '' : 's'} you have learned or marked as known${detail}.\n\nImporting will forget them. Import anyway?`);
        if (!go) { toast('Import cancelled — nothing changed.', 'ok'); return; }
      }
      // Rewrite every id reference FIRST, while state.syllabus still describes
      // the old numbering — otherwise a re-chaptered file destroys learned state.
      const moved = migrateSyllabusItemIds(parsed.subjects);
      state.syllabus = { raw: text, at: Date.now(), subjects: parsed.subjects };
      // Only now drop what genuinely no longer exists in the new file.
      const reg = syRegistry();
      for (const id of Object.keys(reg)) if (!syllabusLookup(id)) delete reg[id];
      saveState();
      const notes = [];
      if (moved.remapped) notes.push(`carried ${moved.remapped} learned item${moved.remapped === 1 ? '' : 's'} across the renumbering`);
      if (moved.dropped) notes.push(`forgot ${moved.dropped} item${moved.dropped === 1 ? '' : 's'} (${moved.lostLinks} topic link${moved.lostLinks === 1 ? '' : 's'}) no longer in the file`);
      const tail = notes.length ? ' ' + notes.join('; ') + '.' : '';
      toast(`Syllabus imported: ${parsed.subjects.map(s => s.name + ' (' + s.chapters.length + ' chapters)').join(', ')} — ${items} items.${tail}`, moved.dropped ? 'warn' : 'ok', 9000);
      render();
    } catch (e) {
      toast('Syllabus import failed: ' + e.message, 'error', 7000);
    }
  }).catch(() => toast('Could not read that file.', 'error'));
}

