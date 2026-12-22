// ─── Memory extraction ─────────────────────────────────────────────────────
async function extractMemory(topic) {
  // Bail if there's no plan to extract from.
  if (!topic.plan || !topic.plan.nodes) return;

  // Map existing topic titles -> ids, for the dependsOn / relatedTo lists.
  const titleToId = {};
  for (const [tid, t2] of Object.entries(state.topics)) {
    if (t2 === topic) continue;
    if (t2.title) titleToId[t2.title.toLowerCase()] = tid;
  }
  const allTitles = Object.keys(titleToId);

  const planBrief = {
    rationale: topic.plan.rationale,
    nodes: topic.plan.nodes.map(n => ({ id: n.id, label: n.label, kind: n.kind, establishment: n.establishment, connection: n.connection })),
    edges: topic.plan.edges,
  };

  const result = await callLLM({
    system: MEMORY_EXTRACT_PROMPT,
    user: `Topic: ${topic.title}\nDescription: ${topic.description || '(none)'}\nGoal: ${topic.goal.clarified}\n\nExisting topics in the learner's library (titles you can reference for dependsOn / relatedTo): ${JSON.stringify(allTitles)}\n\nTeaching plan:\n${JSON.stringify(planBrief)}`,
    maxTokens: 8000,
  });

  // Resolve title -> id for the link fields.
  const resolveIds = (titles) => (titles || []).map(t => titleToId[t.toLowerCase()]).filter(Boolean);

  state.memory = state.memory || {};
  state.memory[topic.id] = {
    summary: result.data.summary || '',
    concepts: (result.data.concepts || []).map(c => ({
      name: String(c.name || '').trim(),
      description: String(c.description || '').trim(),
      importance: Math.max(1, Math.min(3, Number(c.importance) || 2)),
    })).filter(c => c.name),
    dependsOn: resolveIds(result.data.dependsOnTopicTitles),
    relatedTo: resolveIds(result.data.relatedToTopicTitles),
    extractedAt: Date.now(),
  };
  topic.memoryExtracted = true;
  saveState();
}

function phaseStrip(t) {
  const phase = phaseOf(t);
  const step = !t.goal.clarified ? 0 : !t.probe.complete ? 1 : !t.plan ? 2 : !t.plan.approved ? 2 : 3;
  // Each step is navigable once its prerequisite state exists — the strip is
  // a way BACK as much as forward (review your probe, revisit the plan, …).
  const steps = [
    { num: '1', label: 'Clarify goal', done: !!t.goal.clarified, to: { name: 'goal', id: t.id }, on: true },
    { num: '2', label: 'Probe', done: !!t.probe.complete, to: { name: 'probe', id: t.id }, on: !!t.goal.clarified },
    { num: '3', label: 'Plan', done: !!(t.plan && t.plan.approved), to: { name: 'plan', id: t.id }, on: !!t.plan || !!t.probe.complete },
    { num: '4', label: 'Teach', done: phase === 'Done', to: { name: 'teach', id: t.id }, on: !!(t.plan && t.plan.approved) },
  ];
  // --railN is the filled length of the lit rail under the track, as a 0..1
  // fraction of the track's inner width. Read by the stylesheet; with no
  // stylesheet (or a failed paint) the strip still works, it just has no rail.
  const strip = el('div', { class: 'phases', style: '--railN:' + (step / (steps.length - 1)).toFixed(4) });
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const cls = 'step' +
      (i === step ? ' active' : '') +
      (s.done ? ' done' : '') +
      (s.on ? ' canclick' : ' off');
    const div = el('div', { class: cls, title: s.on ? 'Open: ' + s.label : 'Not available yet' }, [
      el('span', { class: 'num', text: s.num }), s.label,
    ]);
    if (s.on) div.addEventListener('click', () => go(s.to));
    strip.appendChild(div);
  }
  return strip;
}

// ─── Quiz renderer (reusable for probe + per-node checks) ──────────────────
// Models are strongly biased toward labeling the FIRST option correct (the
// old authoring rule literally told them to write the correct claim first),
// which made probe answers predictable. The app now shuffles display order
// itself and re-tags values a..d positionally, so position carries no signal:
// the model's ordering and lettering become irrelevant.
function shuffleQuizOptions(q) {
  if (!q || !Array.isArray(q.options) || q.options.length < 2) return q;
  const correctVal = String(q.correctAnswer || '').trim().toLowerCase();
  const letters = 'abcdefghij'.split('');
  const correctIdx = q.options.findIndex(o => String(o && o.value).trim().toLowerCase() === correctVal);
  if (correctIdx < 0) return q; // cannot locate the correct option — leave untouched
  const correctOpt = q.options[correctIdx];

  const arr = q.options.slice();
  // Fisher–Yates; avoid the (rare) outcome where nothing moved at all.
  let identical = true;
  for (let attempts = 0; attempts < 5 && identical; attempts++) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    identical = arr.every((o, i) => o === q.options[i]);
  }
  // Re-tag positionally (values a..d), then point correctAnswer at the slot
  // that now holds the correct option.
  arr.forEach((o, i) => { o.value = letters[i] || String(o.value); });
  q.options = arr;
  q.correctAnswer = letters[arr.indexOf(correctOpt)] || String(correctOpt.value);
  return q;
}

// ─── Generated-question gate ───────────────────────────────────────────────
// Two jobs, in order.
//
// 1. COERCE the reply into the shape the renderer requires. Models drift:
//    options occasionally arrive as bare strings, with the text under
//    `text`/`option`/`content`, or letter-keyed instead of an array. renderQuiz
//    and shuffleQuizOptions need { label, value }, so anything else is
//    TRANSLATED rather than punished — a formatting quirk is no reason to
//    throw away a good question, and since the app shuffles the options before
//    the learner sees them, the model's lettering never carried meaning and
//    can simply be re-tagged.
//
// 2. CHECK the result. The one failure that must never reach the learner is a
//    question whose keyed answer matches none of its own options: nothing can
//    ever be marked correct, and the learner has no way to tell whether they
//    or the app is wrong.
//
// Every rejection message names what was actually seen, so a failure is
// diagnosable from the screen alone rather than by guessing at field names.
const OPTION_LETTERS = 'abcdefghij';

function strOf(v) { return String(v == null ? '' : v).trim(); }

// Coerce an options payload into [{ label, orig }], or null if unusable.
function coerceOptions(raw) {
  let list = raw;
  // A letter-keyed object ({"a": "…", "b": "…"}) is a common variant.
  if (list && !Array.isArray(list) && typeof list === 'object') {
    list = Object.keys(list).map(k => {
      const v = list[k];
      return (v && typeof v === 'object') ? Object.assign({ __key: k }, v) : { __key: k, label: v };
    });
  }
  if (!Array.isArray(list)) return null;

  const pairs = [];
  for (const entry of list) {
    if (typeof entry === 'string' || typeof entry === 'number') {
      const t = strOf(entry);
      if (t) pairs.push({ label: t, orig: '' });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const orig = strOf(entry.__key != null ? entry.__key
      : entry.value != null ? entry.value
        : entry.key != null ? entry.key : entry.letter);
    const label = strOf(entry.label) || strOf(entry.text) || strOf(entry.option)
      || strOf(entry.content) || strOf(entry.body) || strOf(entry.claim)
      // `value` sometimes carries the text rather than the letter
      || (/^[a-j]$/i.test(orig) ? '' : strOf(entry.value));
    if (label) pairs.push({ label, orig });
  }
  return pairs.length >= 2 ? pairs : null;
}

// Shape a generated question for the renderer, or explain why it cannot be.
// Returns { ok: true, question } or { ok: false, reason }.
function prepareQuestion(d) {
  if (!d || typeof d !== 'object') return { ok: false, reason: 'the reply contained no question object' };
  const question = strOf(d.question != null ? d.question : (d.stem != null ? d.stem : d.q));
  if (!question) return { ok: false, reason: 'the question text was empty' };

  const pairs = coerceOptions(d.options);
  if (!pairs) {
    let seen;
    if (Array.isArray(d.options)) {
      seen = d.options.length && d.options[0] && typeof d.options[0] === 'object'
        ? 'option keys were ' + JSON.stringify(Object.keys(d.options[0]))
        : d.options.length + ' entries, none readable';
    } else {
      seen = 'options was ' + (d.options === null ? 'null' : typeof d.options);
    }
    return { ok: false, reason: 'its options could not be read — ' + seen };
  }

  // Re-tag positionally, then translate the key through the same mapping, so
  // the model's original lettering is honoured without depending on it.
  const options = pairs.map((p, i) => ({ label: p.label, value: OPTION_LETTERS[i] || String(i + 1) }));
  const letterFor = (ch) => {
    const byOrig = pairs.findIndex(p => p.orig && p.orig.toLowerCase() === ch);
    if (byOrig >= 0) return options[byOrig].value;
    const i = OPTION_LETTERS.indexOf(ch); // treat as a position: a = first
    return (i >= 0 && i < options.length) ? options[i].value : '';
  };

  const rawAns = strOf(d.correctAnswer != null ? d.correctAnswer
    : d.answer != null ? d.answer : d.correct);
  if (!rawAns) return { ok: false, reason: 'it gave no correct answer' };
  const ans = rawAns.toLowerCase();

  let correct = '';
  if (/^[a-j]+$/.test(ans)) {
    correct = [...new Set(ans.split('').map(letterFor))].filter(Boolean).sort().join('');
  } else if (/^\d+$/.test(ans)) {
    const n = parseInt(ans, 10);
    const i = (n >= 1 && n <= pairs.length) ? n - 1 : (n >= 0 && n < pairs.length ? n : -1);
    if (i >= 0) correct = options[i].value;
  } else {
    const byText = pairs.findIndex(p => p.label.toLowerCase() === ans);
    if (byText >= 0) correct = options[byText].value;
  }
  if (!correct) {
    const letters = pairs.map(p => p.orig).filter(Boolean);
    return {
      ok: false,
      reason: `its correct answer "${rawAns}" matches none of its own options`
        + (letters.length ? ` (they are lettered ${letters.join(', ')})` : ' (its options carry no letters)'),
    };
  }

  return {
    ok: true,
    question: {
      question,
      details: strOf(d.details) || strOf(d.hint),
      options,
      correctAnswer: correct,
      explanation: strOf(d.explanation) || strOf(d.rationale),
    },
  };
}

// Shown when a generated question is rejected: the reason, plus the exact reply
// so the diagnosis does not depend on opening dev tools.
function rejectedQuestionBlock(reason, rawText) {
  const box = el('div', {});
  box.appendChild(el('div', { class: 'pill bad', text: 'That question was rejected: ' + reason + '.' }));
  if (rawText) {
    box.appendChild(el('details', { class: 'small', style: 'margin-top:8px' }, [
      el('summary', { class: 'muted', text: 'Show what the model actually returned' }),
      el('pre', { style: 'max-height:260px; overflow:auto; font-size:11px; margin-top:6px', text: String(rawText).slice(0, 6000) }),
    ]));
  }
  return box;
}

function renderQuiz({ question, details, options, correctAnswer, explanation, onAnswer, showDontKnow = true, allowMultiple = false, preSelected = null }) {
  // correctAnswer can be string or string[]
  const correctSet = new Set(Array.isArray(correctAnswer) ? correctAnswer : [correctAnswer]);

  const wrap = el('div', {});
  // Question / options / feedback are model-authored prose — everything goes
  // through the math-aware renderer so $…$ / $$…$$ appear typeset everywhere.
  wrap.appendChild(el('div', { class: 'quiz-q', html: renderInlineMd(question) }));
  if (details) wrap.appendChild(el('div', { class: 'muted small', style: 'margin-bottom:10px', html: renderInlineMd(details, { plain: true }) }));
  const optsBox = el('div', { class: 'quiz-opts' });
  wrap.appendChild(optsBox);

  let submitted = false;
  const selections = new Set();

  const renderOptions = () => {
    clear(optsBox);
    options.forEach((o, i) => {
      const idx = i + 1;
      const isCorrect = correctSet.has(o.value);
      const isSelected = selections.has(idx);
      const cls = submitted
        ? (isCorrect ? 'quiz-opt correct' : (isSelected ? 'quiz-opt wrong' : 'quiz-opt'))
        : (isSelected ? 'quiz-opt selected' : 'quiz-opt');
      const btn = el('button', { class: cls, onclick: () => {
        if (submitted) return;
        if (allowMultiple) {
          if (selections.has(idx)) selections.delete(idx); else selections.add(idx);
        } else { selections.clear(); selections.add(idx); }
        renderOptions();
      } }, [
        el('span', { class: 'marker', text: `${idx}.` }),
        el('span', { html: renderInlineMd(o.label, { plain: true }) }),
      ]);
      optsBox.appendChild(btn);
    });
    // Options are rebuilt on every selection; typeset the whole wrap so the
    // question and the (possibly not-yet-loaded) KaTeX spans are covered too.
    typesetMath(wrap);
  };
  renderOptions();

  const submitBtn = el('button', { class: 'btn primary', text: 'Submit', onclick: (ev) => {
    if (submitted) return;
    if (selections.size === 0) return toast('Pick an option first (or "I don\'t know" if you really don\'t).', 'error');
    submitted = true;
    const isCorrect = [...selections].every(i => correctSet.has(options[i - 1].value)) && selections.size === correctSet.size;
    renderOptions();
    actionsRow.remove();

    if (isCorrect && typeof fxCelebrate === 'function') {
      try {
        const btn = ev && ev.currentTarget;
        const rect = btn && btn.getBoundingClientRect ? btn.getBoundingClientRect() : null;
        const x = rect ? rect.left + rect.width / 2 : undefined;
        const y = rect ? rect.top + rect.height / 2 : undefined;
        fxCelebrate({ count: 36, x, y, colors: ['#4a90e2', '#2e9e66', '#e2843b', '#ffffff', '#8ab4f8'] });
      } catch {}
    }

    const fb = el('div', { class: 'quiz-feedback ' + (isCorrect ? 'ok' : 'bad') });
    fb.appendChild(el('div', { class: 'verdict', text: isCorrect ? '✓ Correct' : '✗ Not quite' }));
    // Show what the correct option(s) were
    const correctLabels = options.filter(o => correctSet.has(o.value)).map(o => o.label).join('  •  ');
    fb.appendChild(el('div', { class: 'small', style: 'margin-bottom:6px', html: 'Correct: ' + renderInlineMd(correctLabels, { plain: true }) }));
    fb.appendChild(el('div', { html: explanation ? renderInlineMd(explanation) : '' }));
    wrap.appendChild(fb);
    typesetMath(fb);

    if (onAnswer) {
      const selectedValues = [...selections].map(i => options[i - 1].value);
      onAnswer({ selected: selectedValues, isCorrect, dontKnow: false });
    }
    // After-answer next
    wrap.appendChild(el('div', { class: 'quiz-actions' }, [
      el('button', { class: 'btn primary', text: 'Next →', onclick: () => {
        // Caller decides what "next" means — we'll dispatch via a data attr
        const ev = new CustomEvent('quiz:next', { bubbles: true });
        wrap.dispatchEvent(ev);
      } }),
    ]));
  } });
  const dkw = el('button', { class: 'btn ghost', text: 'I don\'t know', onclick: () => {
    if (submitted) return;
    submitted = true;
    const correctLabels = options.filter(o => correctSet.has(o.value)).map(o => o.label).join('  •  ');
    renderOptions();
    actionsRow.remove();
    const fb = el('div', { class: 'quiz-feedback bad' });
    fb.appendChild(el('div', { class: 'verdict', text: 'Honest "I don\'t know" — that\'s useful data.' }));
    fb.appendChild(el('div', { class: 'small', style: 'margin-bottom:6px', html: 'For reference: ' + renderInlineMd(correctLabels, { plain: true }) }));
    fb.appendChild(el('div', { html: explanation ? renderInlineMd(explanation) : '' }));
    wrap.appendChild(fb); typesetMath(fb);
    if (onAnswer) onAnswer({ selected: [], isCorrect: false, dontKnow: true });
    wrap.appendChild(el('div', { class: 'quiz-actions' }, [
      el('button', { class: 'btn primary', text: 'Next →', onclick: () => wrap.dispatchEvent(new CustomEvent('quiz:next', { bubbles: true })) }),
    ]));
  } });
  const actionsRow = el('div', { class: 'row', style: 'margin-top:10px; align-items:center; gap:10px' }, [
    submitBtn,
    showDontKnow ? dkw : null,
  ]);
  wrap.appendChild(actionsRow);
  return wrap;
}

// ─── Math-aware mini-markdown ──────────────────────────────────────────────
//
// Renders lesson prose into HTML with math handled FIRST: every plain-text
// pass (code, **bold**, *italic*, paragraph splits) would otherwise mangle
// LaTeX — `$x^*$` loses its stars to italics, `$a<b$` breaks on raw <, display
// blocks get torn apart by blank lines. Order of operations:
//
//   1. HTML-escape everything once.
//   2. Code is stashed as opaque tokens first — ``` fences and `inline code`
//      are code, never math, even when they contain $ or *.
//   3. Math is stashed next: display ($$…$$, \[…\], \begin{env}…\end{env})
//      before inline ($…$ with word/currency guards, then \(…\)).
//   4. Only then do paragraphs split and **bold** / *italic* run — over text
//      that can no longer contain math or code.
//   5. Math comes back as <span class="mth" data-disp data-tex> markers that
//      typesetMath() renders once KaTeX is available.
//
// opts.plain -> inline-only output (no <p> wrappers, no fences) for use
// inside buttons and pills, which can't contain block elements.

const MTH_A = '\uE000', MTH_B = '\uE001';          // token framing
const MTH_SEG = new RegExp('(' + MTH_A + 'K\\d+' + MTH_B + ')'); // split keeps tokens
const isMthTok = (s) => s.length > 3 && s[0] === MTH_A && s[s.length - 1] === MTH_B;
const mthNum = (s) => parseInt(s.slice(2, -1), 10);

function renderInlineMd(s, opts) {
  if (!s) return '';
  s = String(s);
  const plain = !!(opts && opts.plain);
  const toks = [];
  const stash = (html) => { toks.push(html); return MTH_A + 'K' + (toks.length - 1) + MTH_B; };
  // m is the FULL delimiter-wrapped match; KaTeX must only ever receive the
  // formula body, so strip the delimiters before stashing (an env wrapper
  // like \begin{align}…\end{align} is part of the body and stays).
  const mathSpan = (m, disp) => {
    let body = m;
    if (body.startsWith('$$') || body.startsWith('\\[') || body.startsWith('\\(')) body = body.slice(2, -2);
    else if (body[0] === '$') body = body.slice(1, -1);
    body = body.replace(/^\s+|\s+$/g, '');
    return stash('<span class="mth" data-disp="' + disp + '" data-tex="' + body + '">' + body + '</span>');
  };

  // 1 — escape everything once; from here on the string is safe HTML
  let out = escapeHtml(s);

  // 2 — code first: fences (whole block incl. newlines) then single-line `code`
  if (!plain) {
    out = out.replace(/```[ \t]*[^\n`]*\n([\s\S]*?)```/g, (m, body) =>
      stash('<pre><code>' + body.replace(/\n$/, '') + '</code></pre>'));
  }
  out = out.replace(/`([^`\n]+)`/g, (m, body) => stash('<code>' + body + '</code>'));

  // 3 — display math, stashed whole so blank lines inside can't tear it apart.
  //     (run after code so $ / \[ in samples never reach these regexes)
  out = out.replace(/(\$\$[\s\S]*?\$\$)/g, (m) => mathSpan(m, 1));
  out = out.replace(/(\\\[[\s\S]*?\\\])/g, (m) => mathSpan(m, 1));
  out = out.replace(/(\\begin\{([A-Za-z*]+)\}[\s\S]*?\\end\{\2\})/g, (m) => mathSpan(m, 1));

  // 4 — inline math: \(…\) first, then $…$ scanned by hand (needs real rules:
  //     no escaped \$, no $$, not mid-word, not currency "$5", no padding)
  out = out.replace(/(\\\([\s\S]{1,600}?\\\))/g, (m) => mathSpan(m, 0));
  out = inlineDollarPass(out, (m) => mathSpan(m, 0));

  if (plain) {
    // Inline-only: single flow, no <p>, no fences
    let html = '';
    for (const seg of out.split(MTH_SEG)) {
      if (!seg) continue;
      html += isMthTok(seg) ? toks[mthNum(seg)] : mdInlineText(seg).replace(/[ \t]*\n[ \t]*/g, ' ');
    }
    return html;
  }

  // 5 — paragraphs, lesson headings, and flat lists. Text lives in <p>,
  // <pre> tokens become standalone blocks, a lone "#…" line becomes a lesson
  // sub-heading, and a chunk whose every line is a "- " / "1. " marker line
  // becomes a <ul> / <ol> (one item per line — the authoring prompts say so).
  const inlineRun = (text) => {
    let buf = '';
    for (const seg of text.split(MTH_SEG)) {
      if (!seg) continue;
      if (isMthTok(seg)) {
        const t = toks[mthNum(seg)];
        buf += t;
      } else {
        buf += mdInlineText(seg).replace(/[ \t]*\n[ \t]*/g, ' ');
      }
    }
    return buf;
  };

  let html = '';
  for (const chunk of out.split(/\r?\n[ \t]*\r?\n/)) {
    if (!chunk) continue;
    const lines = chunk.split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim() !== '');

    // Lesson sub-heading: a chunk whose FIRST line is a "#…" line. Anything
    // following on the next line(s) without a blank becomes a paragraph.
    const heading = /^#{1,6}[ \t]+(.*)$/.exec(lines[0]);
    if (heading && lines.length > 0) {
      const title = heading[1].replace(/[ \t]+#+[ \t]*$/, '').trim();
      html += '<h3 class="lmh">' + inlineRun(title) + '</h3>';
      if (lines.length > 1) {
        html += '<p>' + inlineRun(lines.slice(1).join(' ')) + '</p>';
      }
      continue;
    }

    // Flat lists (only when EVERY line of the chunk is a marker line).
    if (lines.every(l => /^[-*•][ \t]+/.test(l))) {
      html += '<ul>';
      for (const l of lines) html += '<li>' + inlineRun(l.replace(/^[-*•][ \t]+/, '')) + '</li>';
      html += '</ul>';
      continue;
    }
    if (lines.every(l => /^\d{1,2}[.)][ \t]+/.test(l))) {
      html += '<ol>';
      for (const l of lines) html += '<li>' + inlineRun(l.replace(/^\d{1,2}[.)][ \t]+/, '')) + '</li>';
      html += '</ol>';
      continue;
    }

    // Plain paragraph (or paragraph with inline stashed tokens).
    let buf = '';
    const flush = () => { if (buf) { html += '<p>' + buf + '</p>'; buf = ''; } };
    for (const seg of chunk.split(MTH_SEG)) {
      if (!seg) continue;
      if (isMthTok(seg)) {
        const t = toks[mthNum(seg)];
        if (t.indexOf('<pre>') === 0) { flush(); html += t; }
        else buf += t;                                  // math + inline code stay inline
      } else {
        buf += mdInlineText(seg).replace(/[ \t]*\n[ \t]*/g, ' ');
      }
    }
    flush();
  }
  return html;
}

// **bold** and *italic* with guards so "2*3*4" or "* *" never italicize digits
// or whitespace. Runs only on text segments — math/code tokens are already
// gone. An escaped \$ that never became math unescapes to a plain $ here.
function mdInlineText(t) {
  return t
    .replace(/\\\$/g, '$')
    .replace(/(^|[^\w*])\*\*([^*\n]+?)\*\*(?![\w*])/g, '$1<b>$2</b>')
    .replace(/(^|[^\w*])\*([^*\s][^*\n]*?)\*(?![\w*])/g, '$1<i>$2</i>');
}

// Scans str for $…$ pairs, replacing each match via stash(match).
function inlineDollarPass(str, stash) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    if (str[i] !== '$') { out += str[i]; continue; }
    const close = matchInlineDollar(str, i);
    if (close < 0) { out += str[i]; continue; }
    out += stash(str.slice(i, close + 1));
    i = close;
  }
  return out;
}

// Index of the closing $ for the $ at str[i], or -1 if it can't open math
// here: escaped (\$), double ($$), mid-word, followed by space, or no
// well-formed closer (empty body, padded body, inner $, "$5"-style closer).
function matchInlineDollar(str, i) {
  if (i > 0) {
    const p = str[i - 1];
    if (p === '\\' || /[A-Za-z0-9$]/.test(p)) return -1;
  }
  const n = str[i + 1];
  if (n === undefined || n === '$' || n === ' ' || n === '\t' || n === '\n') return -1;
  for (let j = i + 1; j < str.length; j++) {
    if (str[j] !== '$') continue;
    if (str[j - 1] === '\\') continue;                              // \$ inside the formula
    const after = str[j + 1];
    if (after !== undefined && /[A-Za-z0-9]/.test(after)) continue; // "…$5 of these" — not a closer
    const body = str.slice(i + 1, j);
    if (!body || body[0] === ' ' || body[body.length - 1] === ' ' || body.indexOf('$') !== -1) return -1;
    return j;
  }
  return -1;
}

