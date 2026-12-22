// ─── Past-paper PYQ browser + self-test ────────────────────────────────────
// Serves the verified JEE (Advanced) 2026 banks (window.JEEADV2026, generated
// into js/pyq-data.js from the pyq/*.json artifacts) at chapter granularity.
// Syllabus board rows get a "PYQs · n" button → this screen, scoped to that
// chapter; the screen also offers a chapter self-test round with strict key
// checking (letter sets, numeric ranges, bracketed integers).

const PYQ_STATS_KEY = 'learner.pyq.v1';
let pyqStatsCache = null;

function pyqBanks() {
  return (typeof window !== 'undefined' && window.JEEADV2026 && Array.isArray(window.JEEADV2026.banks)) ? window.JEEADV2026.banks : [];
}

// Unique stable id of one bank question.
function pyqQid(bank, q) {
  return (bank.paperNo || 'p?') + ':' + (q.part || '?') + ':' + q.qno;
}

function pyqChapterIdOf(q) { return q && q.tag ? q.tag.chapterId : null; }

function pyqByChapter(chapterId) {
  const out = [];
  for (const bank of pyqBanks()) {
    for (const q of bank.questions) {
      if (pyqChapterIdOf(q) === chapterId) out.push({ bank, q });
    }
  }
  return out;
}

function pyqChapterCounts() {
  const counts = {};
  for (const bank of pyqBanks()) {
    for (const q of bank.questions) {
      const cid = pyqChapterIdOf(q);
      counts[cid] = (counts[cid] || 0) + 1;
    }
  }
  return counts;
}

function pyqStats() {
  if (!pyqStatsCache) {
    try { pyqStatsCache = JSON.parse(localStorage.getItem(PYQ_STATS_KEY) || '{}'); } catch { pyqStatsCache = {}; }
  }
  return pyqStatsCache;
}
function pyqSaveStats() {
  pyqStatsCache && localStorage.setItem(PYQ_STATS_KEY, JSON.stringify(pyqStatsCache));
}
function pyqRecord(qid, right) {
  const s = pyqStats();
  const r = s[qid] || (s[qid] = { n: 0, right: 0, last: null });
  r.n++; r.right += right ? 1 : 0; r.last = right;
  pyqSaveStats();
}

// Acceptable answer keys for one question: array of strings, plus optional
// numeric bounds. Normalizes "AC", "BD or D", "[2520]", "99 to 101".
function pyqAcceptKeys(q) {
  const raw = String(q.answer || '').trim();
  const parts = raw.split(/\s+or\s+/i).map(x => x.replace(/^\[|\]$/g, '').trim());
  return parts;
}
function pyqAnswerIs(q, userAns) {
  const u = String(userAns || '').trim().replace(/^\[|\]$/g, '');
  if (!u) return false;
  const keys = pyqAcceptKeys(q);
  // letter-set compare (single or multi)
  if (/^[A-Za-z]+$/.test(u)) {
    const uset = [...new Set(u.toUpperCase().split(''))].sort().join('');
    for (const k of keys) {
      if (!/^[A-Za-z]+$/.test(k)) continue;
      if ([...new Set(k.toUpperCase().split(''))].sort().join('') === uset) return true;
    }
    return false;
  }
  // numeric compare (integer or range)
  const num = parseFloat(u);
  if (!isFinite(num)) return false;
  for (const k of keys) {
    const kl = k.toLowerCase(); // official keys may say "3.9 TO 4.1"
    const rm = kl.match(/^([+-]?\d*\.?\d+)\s*(?:to|–|-)\s*([+-]?\d*\.?\d+)$/);
    if (rm) {
      if (num >= parseFloat(rm[1]) - 1e-9 && num <= parseFloat(rm[2]) + 1e-9) return true;
      continue;
    }
    const n2 = parseFloat(kl);
    if (isFinite(n2) && Math.abs(num - n2) < 1e-6) return true;
  }
  return false;
}

function pyqTypeLabel(q) {
  return { single: 'single', multi: 'multi', integer: 'integer', other: 'other' }[q.type] || 'question';
}

// ─── Screen ────────────────────────────────────────────────────────────────

function renderPyqScreen(root, chapterId) {
  const banks = pyqBanks();
  const crumbs = [crumb('Topics', { name: 'topics' })];
  if (state.syllabus) crumbs.push(crumb('Syllabus', { name: 'syllabus' }));
  root.appendChild(el('div', {}, [backButton({ name: 'syllabus' }), nav([...crumbs, 'PYQs'])]));

  if (banks.length === 0) {
    root.appendChild(el('div', { class: 'panel' }, [
      el('h2', { text: 'No past-paper bank loaded' }),
      el('p', { class: 'muted', text: 'The verified JEE (Advanced) 2026 banks (js/pyq-data.js) are not present in this copy of the app.' }),
    ]));
    return;
  }

  const totalQ = banks.reduce((a, b) => a + (b.questions || []).length, 0);
  const counts = pyqChapterCounts();
  const byChapter = {};
  for (const cid of Object.keys(counts)) {
    const loc = chapterById(cid);
    byChapter[cid] = { title: loc ? loc.chapter.title : cid, count: counts[cid] };
  }

  // Chapter chips (when browsing all) + stats line
  const head = el('div', { class: 'panel' });
  head.appendChild(el('div', { class: 'row between' }, [
    el('h2', { text: chapterId && byChapter[chapterId] ? byChapter[chapterId].title : 'JEE (Advanced) 2026 PYQs' }),
    el('span', { class: 'pill info', text: `${banks.length} paper${banks.length > 1 ? 's' : ''} · ${totalQ} questions · official keys` }),
  ]));
  const selected = chapterId || 'all';
  const chips = el('div', { class: 'row', style: 'margin-top:10px' }, [
    el('button', { class: selected === 'all' ? 'btn primary small' : 'btn ghost small', onclick: () => go({ name: 'pyq' }), text: 'All chapters' }),
  ]);
  const order = state.syllabus ? state.syllabus.subjects.flatMap(s => s.chapters.map(c => s.code + ':' + c.num)) : Object.keys(counts).sort();
  for (const cid of order) {
    if (!counts[cid]) continue;
    const loc = chapterById(cid);
    chips.appendChild(el('button', {
      class: selected === cid ? 'btn primary small' : 'btn ghost small',
      text: `${loc ? loc.chapter.title : cid} · ${counts[cid]}`,
      onclick: () => go({ name: 'pyq', chapter: cid }),
    }));
  }
  head.appendChild(chips);

  // Question list for the selection
  const scope = [];
  if (selected === 'all') {
    for (const bank of banks) for (const q of bank.questions) scope.push({ bank, q });
    scope.sort((a, b) => String(pyqChapterIdOf(a.q)).localeCompare(String(pyqChapterIdOf(b.q))) || String(a.bank.paperNo).localeCompare(String(b.bank.paperNo)) || a.q.qno - b.q.qno);
  } else {
    for (const bank of banks) for (const q of bank.questions) if (pyqChapterIdOf(q) === selected) scope.push({ bank, q });
    scope.sort((a, b) => String(a.bank.paperNo).localeCompare(String(b.bank.paperNo)) || a.q.qno - b.q.qno);
  }

  head.appendChild(el('p', { class: 'muted small', style: 'margin-top:10px' }, [
    `${scope.length} question${scope.length === 1 ? '' : 's'} — official JEE (Advanced) 2026, converted from the keyed PDFs. Tap “Self-test” to answer them under exam conditions (answers stay hidden until you commit).`,
  ]));
  if (scope.length > 0) {
    head.appendChild(el('div', { class: 'row', style: 'margin-top:4px' }, [
      el('button', { class: 'btn primary small', text: `Self-test these ${scope.length} →`, onclick: () => renderPyqSelfTest(root, scope, selected) }),
    ]));
  }
  root.appendChild(head);

  const stats = pyqStats();
  const list = el('div', { style: 'margin-top:16px' });
  for (const { bank, q } of scope) {
    const qid = pyqQid(bank, q);
    const rec = stats[qid];
    const card = el('div', { class: 'lesson-card node-card', style: 'margin-bottom:12px' });
    card.appendChild(el('div', { class: 'row between' }, [
      el('span', { class: 'pill', text: `${bank.paperNo || bank.paper} · Q${q.qno} · ${pyqTypeLabel(q)}` }),
      el('span', { class: 'pill ' + (rec ? (rec.right === rec.n ? 'ok' : 'warn') : ''), text: rec ? `${rec.right}/${rec.n} right` : 'not attempted' }),
    ]));
    card.appendChild(el('div', { class: 'small', style: 'margin:6px 0', html: renderInlineMd(q.stem || '') }));
    if (q.options && typeof q.options === 'object') {
      const optBox = el('div', { class: 'row', style: 'gap:8px' });
      for (const [letter, label] of Object.entries(q.options)) {
        optBox.appendChild(el('span', { class: 'pill', style: 'max-width:480px', html: `<b>${letter})</b> ` + renderInlineMd(label, { plain: true }) }));
      }
      card.appendChild(optBox);
    }
    const keyLine = el('div', { class: 'small muted', style: 'margin-top:8px' });
    const revealed = el('div', { class: 'small', style: 'margin-top:8px; display:none', html: 'Key: ' + renderInlineMd(String(q.answer), { plain: true }) });
    card.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [
      el('button', { class: 'btn ghost small', text: 'Reveal answer', onclick: () => {
        revealed.style.display = '';
        keyLine.textContent = q.tag && q.tag.note ? '(' + q.tag.note + ')' : '';
      } }),
      keyLine,
    ]));
    card.appendChild(revealed);
    list.appendChild(card);
    typesetMath(card);
  }
  root.appendChild(list);
}

// ─── Self-test round ───────────────────────────────────────────────────────

function renderPyqSelfTest(root, scope, chapterId) {
  clear(root);
  const total = scope.length;
  let idx = 0;
  const results = []; // { item, ok, given }

  root.appendChild(el('div', {}, [
    backButton({ name: 'pyq', chapter: chapterId || undefined }),
    nav([crumb('PYQs', { name: 'pyq', chapter: chapterId || undefined }), 'Self-test']),
  ]));

  const progress = el('div', { class: 'phases' });
  root.appendChild(progress);
  const panel = el('div', { class: 'panel' });
  root.appendChild(panel);

  function updateProgress() {
    clear(progress);
    for (let i = 0; i < total; i++) {
      const st = i < idx ? 'done' : (i === idx ? 'active' : '');
      progress.appendChild(el('span', { class: 'step ' + st, title: 'Q' + (i + 1) }));
    }
  }

  function finish() {
    const right = results.filter(r => r.ok).length;
    clear(root);
    root.appendChild(el('div', {}, [
      backButton({ name: 'pyq', chapter: chapterId || undefined }),
      nav([crumb('PYQs', { name: 'pyq', chapter: chapterId || undefined }), 'Self-test']),
    ]));
    const panel2 = el('div', { class: 'panel' });
    panel2.appendChild(el('h2', { text: `Round complete — ${right}/${total}` }));
    panel2.appendChild(el('p', { class: 'muted', text: 'Missed questions are listed below. Re-tap a row to read it again; “Retry misses” runs them as a fresh round.' }));
    const misses = results.filter(r => !r.ok);
    const missedList = el('ul', { class: 'list', style: 'margin-top:12px' });
    for (const m of misses) {
      const { bank, q } = m.item;
      missedList.appendChild(el('li', {}, [
        el('div', { class: 'grow', style: 'cursor:pointer', onclick: () => renderPyqSelfTest(root, [m.item], chapterId) }, [
          el('div', { class: 'small', text: `${bank.paperNo || bank.paper} · Q${q.qno} · ${pyqTypeLabel(q)}` }),
          el('div', { class: 'small', html: renderInlineMd(String(q.stem || '').slice(0, 140) + '…', { plain: true }) }),
          el('div', { class: 'muted small', text: `you: ${m.given || '—'}  ·  key: ${q.answer}` }),
        ]),
      ]));
    }
    panel2.appendChild(missedList);
    if (misses.length) {
      panel2.appendChild(el('button', { class: 'btn primary', style: 'margin-top:10px', text: 'Retry the misses →', onclick: () => renderPyqSelfTest(root, misses.map(m => m.item), chapterId) }));
    }
    panel2.appendChild(el('div', { class: 'row', style: 'margin-top:12px' }, [
      el('button', { class: 'btn', text: 'Back to PYQ list', onclick: () => go({ name: 'pyq', chapter: chapterId || undefined }) }),
    ]));
    root.appendChild(panel2);
    typesetMath(root);
  }

  function show(idx2) {
    idx = idx2;
    updateProgress();
    clear(panel);
    if (idx >= total) return finish();
    const { bank, q } = scope[idx];
    const qid = pyqQid(bank, q);
    panel.appendChild(el('div', { class: 'row between', style: 'margin-bottom:8px' }, [
      el('span', { class: 'pill', text: `${bank.paperNo || bank.paper} · Q${q.qno} · ${pyqTypeLabel(q)} · ${idx + 1}/${total}` }),
      el('span', { class: 'pill', text: 'official key' }),
    ]));
    panel.appendChild(el('div', { class: 'quiz-q', html: renderInlineMd(q.stem || '') }));

    let answerUI = null; // callable: returns user answer string or null (not committed)
    let selection = new Set();
    let typed = '';
    const isMulti = q.type === 'multi';
    const opts = q.options && typeof q.options === 'object' ? Object.entries(q.options) : [];

    if (opts.length > 0) {
      const box = el('div', { class: 'quiz-opts', style: 'margin-top:10px' });
      const renderOpts = () => {
        clear(box);
        opts.forEach(([letter, label], i) => {
          const on = selection.has(letter);
          box.appendChild(el('button', {
            class: 'quiz-opt' + (on ? ' selected' : ''),
            onclick: () => {
              if (isMulti) { if (selection.has(letter)) selection.delete(letter); else selection.add(letter); }
              else { selection.clear(); selection.add(letter); }
              renderOpts(); typesetMath(box);
            },
          }, [el('span', { class: 'marker', text: letter + '. ' }), el('span', { html: renderInlineMd(label, { plain: true }) })]));
        });
      };
      renderOpts();
      panel.appendChild(box);
      answerUI = () => [...selection].sort().join('');
    } else {
      const input = el('input', { type: 'text', placeholder: q.type === 'integer' ? 'your numeric answer…' : 'your answer…' });
      panel.appendChild(el('div', { class: 'field', style: 'margin-top:12px' }, [input]));
      typed = '';
      answerUI = () => typed;
      input.addEventListener('input', () => { typed = input.value.trim(); });
    }

    const submit = el('button', { class: 'btn primary', text: 'Submit', onclick: () => {
      const given = answerUI();
      if (!given) { toast('Enter your answer first (or use “Skip / don’t know”).', 'error'); return; }
      const ok = pyqAnswerIs(q, given);
      pyqRecord(qid, ok);
      results.push({ item: scope[idx], ok, given });
      const fb = el('div', { class: 'quiz-feedback ' + (ok ? 'ok' : 'bad') });
      fb.appendChild(el('div', { class: 'verdict', text: ok ? '✓ Correct' : '✗ Not quite' }));
      fb.appendChild(el('div', { class: 'small', style: 'margin-bottom:4px', html: 'Key: ' + renderInlineMd(String(q.answer), { plain: true }) + (q.tag && q.tag.note ? ' — ' + q.tag.note : '') }));
      panel.appendChild(fb);
      typesetMath(fb);
      clear(actions);
      actions.appendChild(el('button', { class: 'btn primary', text: idx + 1 >= total ? 'Finish →' : 'Next →', onclick: () => show(idx + 1) }));
    } });
    const skip = el('button', { class: 'btn ghost', text: 'Skip / don’t know', onclick: () => {
      pyqRecord(qid, false);
      results.push({ item: scope[idx], ok: false, given: '' });
      const fb = el('div', { class: 'quiz-feedback bad' });
      fb.appendChild(el('div', { class: 'verdict', text: 'Skipped — honest “don’t know” counts as a miss.' }));
      fb.appendChild(el('div', { class: 'small', html: 'Key: ' + renderInlineMd(String(q.answer), { plain: true }) }));
      panel.appendChild(fb);
      typesetMath(fb);
      clear(actions);
      actions.appendChild(el('button', { class: 'btn primary', text: idx + 1 >= total ? 'Finish →' : 'Next →', onclick: () => show(idx + 1) }));
    } });
    const actions = el('div', { class: 'row', style: 'margin-top:12px' }, [submit, skip]);
    panel.appendChild(actions);
    typesetMath(panel);
  }

  updateProgress();
  show(0);
}
