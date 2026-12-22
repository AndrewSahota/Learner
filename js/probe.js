// ─── Screen: Goal (Phase 1b) ───────────────────────────────────────────────
async function renderGoal(root, id) {
  const t = getTopic(id);
  // The goal-clarification step has exactly one forward action and it is a
  // fork-resolving choice ("Next: probe your level →"), which only exists once
  // a fork option has been picked — so this chrome carries no action.
  root.appendChild(screenChrome({
    back: { name: 'topic', id: t.id },
    title: 'Clarify goal',
    crumbs: [crumb('Topics', { name: 'topics' }), crumb(t.title, { name: 'topic', id: t.id }), 'Clarify goal'],
  }));
  // The stepper appears on every phase screen — Goal, Probe, Plan and Teach —
  // so the four steps of a topic look and behave identically wherever you are
  // standing. It is navigation only: each step unlocks once its prerequisite
  // state exists, so on Goal only step 1 is clickable.
  root.appendChild(phaseStrip(t));

  const panel = el('div', { class: 'panel' });
  root.appendChild(panel);

  // 1. Show the raw goal. 2. Ask the AI for a disambiguating fork. 3. User picks (or types other).
  panel.appendChild(el('p', { html: `<span class="muted">You said:</span> <i>${escapeHtml(t.goal.raw)}</i>` }));
  panel.appendChild(el('p', { class: 'muted small', text: 'I\'ll ask one clarifying question to pin down which angle you actually mean. The teaching will be very different depending on which one you pick.' }));

  const askBox = el('div'); panel.appendChild(askBox);

  if (!t.goal.forkQuestion) {
    askBox.innerHTML = '<div class="muted loading">Asking the teacher what to ask you</div>';
    try {
      const out = await callLLM({
        system: FORK_PROMPT,
        user: `Topic: ${t.title}\nLearner description: ${t.description || '(none)'}\nWhat they said they want to learn: ${t.goal.raw}`,
        maxTokens: 4000,
      });
      t.goal.forkQuestion = out.data.question;
      t.goal.forkOptions = out.data.options;
      saveCurrentTopic();
    } catch (e) {
      clear(askBox);
      askBox.appendChild(el('div', { class: 'pill bad', text: 'Error: ' + e.message }));
      const raw = rawReplyBlock(e);
      if (raw) askBox.appendChild(raw);
      askBox.appendChild(el('div', { class: 'row', style: 'margin-top:10px' }, [
        el('button', { class: 'btn primary', text: 'Retry', onclick: () => render() }),
        el('button', { class: 'btn ghost', text: 'Back to topic', onclick: () => go({ name: 'topic', id: t.id }) }),
      ]));
      return;
    }
  }

  // Render the fork
  clear(askBox);
  askBox.appendChild(el('div', { class: 'quiz-q', html: renderInlineMd(t.goal.forkQuestion) }));

  if (t.goal.chosen) {
    // Already chosen — show choice + Next. This used to carry a hard-coded
    // dark-green inline background and border, which broke the instant anyone
    // switched to the light theme; the confirmation voice is now a class, so it
    // comes from the same token set as every other status surface.
    askBox.appendChild(el('div', { class: 'panel confirm-box', style: 'margin-top:10px' }, [
      el('div', { class: 'small muted', text: 'Your choice' }),
      el('div', { html: renderInlineMd(t.goal.clarified, { plain: true }) }),
    ]));
    typesetMath(askBox);
    askBox.appendChild(el('div', { class: 'row', style: 'margin-top:12px' }, [
      el('button', { class: 'btn ghost', onclick: () => { t.goal.chosen = null; t.goal.clarified = ''; saveCurrentTopic(); render(); } }, ['Re-pick']),
      el('button', { class: 'btn primary', onclick: () => go({ name: 'probe', id: t.id }) }, ['Next: probe your level →']),
    ]));
    return;
  }

  const optsBox = el('div', { class: 'fork-opts' }); askBox.appendChild(optsBox);
  for (const o of t.goal.forkOptions) {
    optsBox.appendChild(el('button', { class: 'fork-opt', onclick: () => {
      t.goal.chosen = o.value; t.goal.clarified = o.label + (o.description ? ' — ' + o.description : '');
      saveCurrentTopic(); render();
    } }, [
      el('div', { class: 'lbl', html: renderInlineMd(o.label, { plain: true }) }),
      o.description ? el('div', { class: 'desc', html: renderInlineMd(o.description, { plain: true }) }) : null,
    ]));
  }
  // Free-form override
  const freeWrap = el('div', { style: 'margin-top:14px' });
  const freeInput = el('input', { type: 'text', placeholder: 'Or type your own angle here…' });
  freeWrap.appendChild(el('label', { text: 'None of these? Type it:' }));
  freeWrap.appendChild(freeInput);
  freeWrap.appendChild(el('div', { style: 'margin-top:8px' }, [
    el('button', { class: 'btn', onclick: () => {
      const v = freeInput.value.trim();
      if (!v) return;
      t.goal.chosen = 'custom';
      t.goal.clarified = v;
      saveCurrentTopic(); render();
    } }, ['Use this']),
  ]));
  askBox.appendChild(freeWrap);
  typesetMath(askBox); // fork question + options may contain math
}

// ─── Screen: Probe (Phase 1a) ──────────────────────────────────────────────
async function renderProbe(root, id) {
  const t = getTopic(id);
  // The forward step out of the probe ("Next: build the plan →") only exists
  // once probing is complete, and the panel that carries it also reports the
  // inferred grasp — so it stays a body-level action there rather than being
  // pulled up into the header for one branch out of five.
  root.appendChild(screenChrome({
    back: { name: 'topic', id: t.id },
    title: 'Probe',
    crumbs: [crumb('Topics', { name: 'topics' }), crumb(t.title, { name: 'topic', id: t.id }), 'Probe'],
  }));
  root.appendChild(phaseStrip(t));

  // Pull relevant memory from prior topics. If the learner has already
  // mastered a concept that overlaps with this topic's strands, the AI
  // can skip the redundant probing.
  const relevantMemory = findRelevantPriorTopics(t);

  // Lazy: enumerate strands once
  if (t.probe.strands.length === 0) {
    const loading = el('div', { class: 'panel' });
    const loadMsg = loadingLabel('Mapping the prerequisite strands');
    loading.appendChild(loadMsg);
    const slowBox = el('div', { class: 'quiz-feedback', style: 'display:none; margin-top:10px' });
    slowBox.appendChild(el('div', { class: 'small', text: 'The model is being slow or returning bad output.' }));
    const slowActions = el('div', { class: 'quiz-actions' });
    slowBox.appendChild(slowActions);
    loading.appendChild(slowBox);
    root.appendChild(loading);

    try {
      const out = await callLLM({
        system: STRANDS_PROMPT,
        user: probeUserFor(t, `Topic: ${t.title}\nGoal: ${t.goal.clarified}\nBackground: ${t.description || '(none)'}` +
          (relevantMemory.length ? `\n\nMEMORY FROM PRIOR TOPICS (use this to skip strands the learner has clearly mastered): ${JSON.stringify(relevantMemory.map(m => ({ topic: m.topic.title, grasp: m.topic.grasp, concepts: m.matchingConcepts.map(c => c.name) })))}` : '')),
        maxTokens: 4000,
        onSlow: ({ giveUp }) => {
          slowBox.style.display = 'block';
          slowActions.innerHTML = '';
          slowActions.appendChild(el('button', { class: 'btn', text: 'Retry now', onclick: () => { giveUp(); clear(loading); render(); } }));
          slowActions.appendChild(el('button', { class: 'btn ghost', text: 'Cancel', onclick: () => { giveUp(); clear(loading); render(); } }));
          slowActions.appendChild(el('button', { class: 'btn', text: 'Use 3 default strands', onclick: () => {
            giveUp(); t.probe.strands = manualStrandsSeed(); t.probe.manual = true; autoBracketFromMemory(t, relevantMemory); saveCurrentTopic(); render();
          } }));
        },
      });
      t.probe.strands = (out.data.strands || []).map(s => ({
        name: s.name, description: s.description,
        history: [], // {question, options, correct, answer, difficulty, correctAnswer, isCorrect, dontKnow, note, ts}
        bracketed: false,
        autoBracketed: false,
        dkBracketed: false, // true when closed by self-assessed "I don't know" ceilings
      }));
      autoBracketFromMemory(t, relevantMemory);
      saveCurrentTopic();
      clear(loading);
      render();
    } catch (e) {
      // The user cancelled (via the slow indicator): the fallback UI they
      // chose already re-rendered this screen — don't paint an error panel
      // on top of it.
      if (e && e.name === 'CancelError') return;
      clear(loading);
      const errPanel = el('div', { class: 'panel' }, [
        el('div', { class: 'pill bad', text: 'Couldn\'t map the prerequisite strands.' }),
        el('div', { class: 'small', style: 'margin-top:6px', text: e.message }),
        rawReplyBlock(e),
        el('div', { class: 'row', style: 'margin-top:10px' }, [
          el('button', { class: 'btn primary', text: 'Retry', onclick: () => render() }),
          el('button', { class: 'btn ghost', text: 'Skip — enter strands manually', onclick: () => { t.probe.strands = manualStrandsSeed(); t.probe.manual = true; saveCurrentTopic(); render(); } }),
        ]),
      ]);
      root.appendChild(errPanel);
      return;
    }
    return;
  }

  // Strand summary
  const summary = el('div', { class: 'panel' });
  summary.appendChild(el('h2', { text: 'Mapping your level' }));
  summary.appendChild(el('p', { class: 'muted small', text: 'For each strand the lesson will rest on, we\'re locating the edge of what you know — finding the spot where it stops being obvious. The questions escalate until something breaks; we narrow back in to pin it exactly. An honest "I don\'t know" isn\'t counted as wrong — it\'s a self-assessed ceiling: the next question drops a notch, and once your "don\'t know"s bracket the edge (two in a row, or one right at the level past your best answer), the strand closes.' }));

  // Memory hint banner
  if (relevantMemory.length) {
    summary.appendChild(el('div', { class: 'pill info', style: 'margin-bottom:10px', text:
      `Drawn from what you have already covered: ${relevantMemory.map(m => m.topic.title).join(', ')}` }));
  }

  const strandList = el('ul', { class: 'list' });
  for (const s of t.probe.strands) {
    const n = s.history.length;
    const correct = s.history.filter(h => h.isCorrect).length;
    // "I don't know" is honest self-report. It is NOT a wrong answer, but it
    // IS evidence: it brackets the strand as a self-assessed ceiling (see the
    // rules in onAnswer below) and lowers the estimated level compared with a
    // clean correct run.
    const wrongs = s.history.filter(h => !h.isCorrect && !h.dontKnow).length;
    const dks = s.history.filter(h => h.dontKnow).length;
    const isMastered = s.bracketed && s.autoBracketed;
    const isBracketed = s.bracketed && !s.autoBracketed;
    const pipCls = isMastered || isBracketed ? 'ok' : (n > 0 ? 'info' : 'muted');

    const status = s.bracketed
      ? (s.autoBracketed
          ? el('span', { class: 'pill ok', text: 'mastered (prior work)' })
          : s.dkBracketed
            ? el('span', { class: 'pill ok', text: 'bracketed · self-assessed' })
            : el('span', { class: 'pill ok', text: 'bracketed' }))
      : n === 0 ? el('span', { class: 'pill', text: 'not yet probed' })
      : el('span', { class: 'pill info', text: [
          `${correct}✓`, `${wrongs}✗`, ...(dks ? [`${dks}?`] : []),
        ].join(' / ') });
    const editBox = el('details', { class: 'small', style: 'margin-top:4px' }, [
      el('summary', { text: 'edit' }),
    ]);
    editBox.appendChild(el('div', { class: 'row', style: 'margin-top:6px' }, [
      el('button', { class: 'btn ghost', text: 'Mark bracketed (skip)', onclick: () => { s.bracketed = true; s.autoBracketed = true; saveCurrentTopic(); render(); } }),
      el('button', { class: 'btn ghost', text: 'Re-open', onclick: () => { s.bracketed = false; s.autoBracketed = false; s.dkBracketed = false; s.history = []; saveCurrentTopic(); render(); } }),
    ]));
    strandList.appendChild(el('li', { class: 'strand-item' }, [
      el('span', { class: 'strand-pip ' + pipCls }),
      el('div', { class: 'grow' }, [
        el('div', { class: 'strand-name', text: s.name }),
        el('div', { class: 'muted small', text: s.description }),
        s.autoBracketedReason ? el('div', { class: 'muted small', style: 'margin-top:2px', text: s.autoBracketedReason }) : null,
        editBox,
      ]),
      status,
    ]));
  }
  summary.appendChild(strandList);

  // Add/remove strands
  summary.appendChild(el('details', { style: 'margin-top:8px' }, [
    el('summary', { class: 'muted small', text: '+ add or remove strands' }),
    el('div', { class: 'row', style: 'margin-top:8px' }, [
      el('input', { type: 'text', id: 'newStrandName', placeholder: 'new strand name' }),
      el('input', { type: 'text', id: 'newStrandDesc', placeholder: 'one-line description' }),
      el('button', { class: 'btn', text: 'Add', onclick: () => {
        const name = document.getElementById('newStrandName').value.trim();
        const desc = document.getElementById('newStrandDesc').value.trim();
        if (!name) return;
        t.probe.strands.push({ name, description: desc || '(no description)', history: [], bracketed: false, autoBracketed: false, dkBracketed: false });
        saveCurrentTopic(); render();
      } }),
    ]),
    el('div', { style: 'margin-top:8px' }, [
      el('button', { class: 'btn ghost', text: 'Regenerate strand list (AI)', onclick: () => { t.probe.strands = []; t.probe.complete = false; saveCurrentTopic(); render(); } }),
    ]),
  ]));

  root.appendChild(summary);

  // Strand-complete CTA
  if (t.probe.complete) {
    computeInitialGrasp(t);
    const graspPanel = el('div', { class: 'panel probe-complete-panel' });
    graspPanel.appendChild(el('div', { class: 'row between' }, [
      el('div', { class: 'pill ok', text: '✓ Probe complete — knowledge boundary mapped.' }),
      el('span', { class: 'brand-badge', text: 'STATUS // READY' }),
    ]));

    // Grasp Telemetry Gauge (5 levels)
    const gaugeWrap = el('div', { class: 'grasp-meter', style: 'margin-top:14px' });
    const labels = ['Beginner', 'Basic', 'Intermediate', 'Fluent', 'Master'];
    for (let i = 1; i <= 5; i++) {
      const active = i <= (t.grasp || 1);
      const isCurrent = i === (t.grasp || 1);
      gaugeWrap.appendChild(el('div', { class: 'grasp-bar-cell' + (active ? ' lit' : '') + (isCurrent ? ' current' : '') }, [
        el('div', { class: 'grasp-bar-fill' }),
        el('span', { class: 'grasp-bar-label', text: `Lv.${i} ${labels[i-1]}` }),
      ]));
    }
    graspPanel.appendChild(gaugeWrap);

    graspPanel.appendChild(el('p', { class: 'small muted', style: 'margin-top:12px', text: `Inferred baseline grasp: ${GRASP_LABELS[t.grasp] || '?'} (level ${t.grasp}/5). The pedagogical plan will be calibrated to this tier. You can manually adjust it anytime on the topic page.` }));

    graspPanel.appendChild(el('div', { class: 'row', style: 'margin-top:16px' }, [
      el('button', { class: 'btn ghost', onclick: () => { t.probe.complete = false; saveCurrentTopic(); render(); } }, ['Keep probing']),
      el('button', { class: 'btn primary', onclick: () => go({ name: 'plan', id: t.id }) }, ['Next: build the plan →']),
    ]));
    root.appendChild(graspPanel);
    return;
  }

  // The active question
  const qPanel = el('div', { class: 'panel', id: 'probeQuiz' });
  qPanel.appendChild(el('h2', { text: 'Question' }));
  const qLoading = loadingLabel('Crafting the next question');
  qPanel.appendChild(qLoading);
  const slowBox = el('div', { class: 'quiz-feedback', style: 'display:none; margin-top:10px' });
  slowBox.appendChild(el('div', { class: 'small', text: 'The model is being slow or returned bad output.' }));
  const slowActions = el('div', { class: 'quiz-actions' });
  slowBox.appendChild(slowActions);
  qPanel.appendChild(slowBox);
  root.appendChild(qPanel);

  // Find the strand to probe next (first not-yet-bracketed)
  const nextStrand = t.probe.strands.find(s => !s.bracketed);
  if (!nextStrand) {
    t.probe.complete = true; saveCurrentTopic(); render(); return;
  }

  // Build a per-strand history summary for the LLM
  const strandSummary = t.probe.strands.map(s => ({
    name: s.name,
    bracketed: s.bracketed,
    autoBracketed: s.autoBracketed,
    history: s.history.map(h => ({
      difficulty: h.difficulty, correct: h.isCorrect, dontKnow: h.dontKnow,
      question: h.question,
    })),
  }));

  let qData;
  let qRaw = ''; // the reply verbatim, so a rejection can show what arrived
  try {
    const result = await callLLM({
      system: PROBE_PROMPT + QUESTION_OUTPUT_CONTRACT,
      user: probeUserFor(t, `Topic: ${t.title}\nGoal: ${t.goal.clarified}\nPer-strand probing history so far: ${JSON.stringify(strandSummary)}\nNext strand to probe: ${nextStrand.name} — ${nextStrand.description}` +
        (relevantMemory.length ? `\n\nMEMORY (prior topics the learner has studied; use this to skip obvious material): ${JSON.stringify(relevantMemory.map(m => ({ topic: m.topic.title, grasp: m.topic.grasp, matchingConcepts: m.matchingConcepts.map(c => c.name) })))}` : '')),
      // A probe question is a QUESTION call, so its reasoning follows the
      // Settings preference. The plan and lesson authoring that set this
      // topic up always reasoned in full, whatever that setting says.
      purpose: 'question',
      maxTokens: 8000,
      onSlow: ({ giveUp }) => {
        slowBox.style.display = 'block';
        slowActions.innerHTML = '';
        slowActions.appendChild(el('button', { class: 'btn', text: 'Retry now', onclick: () => { giveUp(); render(); } }));
        slowActions.appendChild(el('button', { class: 'btn ghost', text: 'Skip this strand', onclick: () => {
          nextStrand.bracketed = true; nextStrand.autoBracketed = true; saveCurrentTopic(); render();
        } }));
        slowActions.appendChild(el('button', { class: 'btn ghost', text: 'Cancel request', onclick: () => { giveUp(); render(); } }));
      },
    });
    qData = result.data;
    qRaw = result.text || '';
  } catch (e) {
    // Cancelled via the slow indicator — a fresh render owns this screen now.
    if (e && e.name === 'CancelError') return;
    qLoading.remove();
    slowBox.style.display = 'block';
    slowActions.innerHTML = '';
    slowActions.appendChild(el('div', { class: 'pill bad', text: 'Error: ' + e.message }));
    const raw = rawReplyBlock(e);
    if (raw) slowActions.appendChild(raw);
    slowActions.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [
      el('button', { class: 'btn primary', text: 'Retry', onclick: () => render() }),
      el('button', { class: 'btn ghost', text: 'Skip this strand', onclick: () => {
        nextStrand.bracketed = true; nextStrand.autoBracketed = true; saveCurrentTopic(); render();
      } }),
    ]));
    return;
  }
  qLoading.remove();
  slowBox.style.display = 'none';

  // Gate the question before it reaches the learner (see prepareQuestion).
  const prep = prepareQuestion(qData);
  if (!prep.ok) {
    slowBox.style.display = 'block';
    slowActions.innerHTML = '';
    slowActions.appendChild(rejectedQuestionBlock(prep.reason, qRaw));
    slowActions.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [
      el('button', { class: 'btn primary', text: 'Retry', onclick: () => render() }),
      el('button', { class: 'btn ghost', text: 'Skip this strand', onclick: () => {
        nextStrand.bracketed = true; nextStrand.autoBracketed = true; saveCurrentTopic(); render();
      } }),
    ]));
    return;
  }

  // Randomize the answer positions (models default to option A) and re-tag
  // values a..d so the position carries no signal for the learner.
  qData = prep.question; // coerced into the shape the renderer requires
  shuffleQuizOptions(qData);

  // The question is ready. If the user tabbed away while waiting, let them
  // know audibly — the whole point of the chime is that the probe is the one
  // phase where you're waiting instead of reading.
  if (state.route && state.route.name === 'probe' && state.route.id === t.id) {
    playReadyChime();
  }

  // Track if this question alone brackets the strand
  if (qData.strandDone && qData.strand) {
    const s = t.probe.strands.find(s => s.name === qData.strand);
    if (s) s.bracketed = true;
  }

  // Render the quiz
  const quiz = renderQuiz({
    question: qData.question,
    details: qData.details,
    options: qData.options,
    correctAnswer: qData.correctAnswer,
    explanation: qData.explanation,
    showDontKnow: true,
    onAnswer: ({ selected, isCorrect, dontKnow, note }) => {
      const s = t.probe.strands.find(s => s.name === (qData.strand || nextStrand.name));
      const target = s || nextStrand;
      target.history.push({
        question: qData.question, options: qData.options, difficulty: qData.difficulty,
        correctAnswer: qData.correctAnswer, isCorrect, dontKnow, note,
        selected, ts: Date.now(),
      });
      // Bracket rules. (A strand the model already closed via strandDone is
      // bracketed before this runs — never re-open it here.)
      if (!target.bracketed) {
        const h = target.history;
        // 1. Classic floor + ceiling: at least one right AND one wrong answer.
        if (h.some(x => x.isCorrect) && h.some(x => !x.isCorrect && !x.dontKnow)) {
          target.bracketed = true;
        }
        // 2. Assumed mastery: four or more answers with the last three all
        //    correct — the probe escalated and never broke through.
        else if (h.length >= 4 && h.slice(-3).every(x => x.isCorrect)) {
          target.bracketed = true;
        }
        // 3. Self-assessed ceiling ("I don't know" answers):
        //    a) two CONSECUTIVE ones close the strand below that level — the
        //       honest learner who knows nothing must still finish probing;
        //    b) one DK exactly ONE rung above the highest rung they answered
        //       correctly means floor and ceiling are adjacent — the edge is
        //       located, so probing that strand is done. (A DK at or below
        //       the demonstrated top contradicts it — different aspects at
        //       the same rung — and is NOT a bracket.)
        //    Both are marked dkBracketed so the UI and the grasp estimate can
        //    tell "closed by self-report" from "closed by a wrong answer".
        else if (h.length >= 2 && h.slice(-2).every(x => x.dontKnow)) {
          target.bracketed = true;
          target.dkBracketed = true;
        } else {
          const last = h[h.length - 1];
          if (last.dontKnow) {
            const floorD = highestCorrectDiffLevel(h);
            const dk = diffLevel(last.difficulty);
            if (floorD > 0 && dk != null && dk === floorD + 1) {
              target.bracketed = true;
              target.dkBracketed = true;
            }
          }
          // 4. Safety net: a strand that has circled for 8 questions without
          //    closing is stuck on contradictory evidence (always-wrong runs,
          //    same-rung DK/correct alternation) and must never probe
          //    forever. Close it — self-assessed when "I don't know"s
          //    dominate, otherwise plain (the estimate reads a wrong-only
          //    strand as exposure, level 2).
          if (!target.bracketed && h.length >= 8) {
            target.bracketed = true;
            const nDK = h.filter(x => x.dontKnow).length;
            const nWrong = h.filter(x => !x.isCorrect && !x.dontKnow).length;
            if (nDK >= 2 && nWrong === 0) target.dkBracketed = true;
          }
        }
      }
      saveCurrentTopic();
    },
  });
  quiz.addEventListener('quiz:next', () => render());
  qPanel.appendChild(quiz);

  qPanel.insertBefore(el('div', { class: 'muted small', style: 'margin-bottom:6px',
    text: `Strand: ${qData.strand || nextStrand.name}` }), qPanel.children[1]);
}

// ─── Probe helpers ─────────────────────────────────────────────────────────

// Difficulty ladder: the labels the model puts on every question, mapped to
// numeric rungs (intro = 1 … expert = 5). These make "I don't know" and wrong
// answers directional: a miss at rung d means the learner's top is below d.
const DIFF_LEVELS = { intro: 1, basic: 2, intermediate: 3, advanced: 4, expert: 5 };
function diffLevel(d) {
  // -> 1..5 for a standard rung, null otherwise (never guess from a label).
  if (d == null) return null;
  const s = String(d).trim().toLowerCase();
  if (/^intro/.test(s)) return 1;
  if (/^basic/.test(s)) return 2;
  if (/^inter/.test(s)) return 3;
  if (/^adv/.test(s)) return 4;
  if (/^exp/.test(s)) return 5;
  return null;
}

// Highest rung the learner has answered correctly in this history (0 = none).
function highestCorrectDiffLevel(h) {
  let top = 0;
  for (const a of h) {
    if (a.isCorrect) {
      const v = diffLevel(a.difficulty);
      if (v != null && v > top) top = v;
    }
  }
  return top;
}

// Estimate ONE strand's mastery (1..5) from its answer history.
//
// Principles:
//  - A correct answer at rung d shows the learner handles level-d content;
//    the strand is then assessed one rung ABOVE d (handling level-d material
//    is "Working through d", which reads as level d+1 on the Aware..Fluent
//    ladder) — capped at 5.
//  - A wrong OR "I don't know" answer at rung d caps the climb below d: it is
//    evidence the top is under d. That makes "I don't know" directional
//    evidence (a self-assessed ceiling) instead of data the estimate ignores.
//  - A miss at a rung BELOW the demonstrated top contradicts the ladder
//    (usually a slip or a badly-worded question): the count heuristic takes
//    over because the difficulty labels can't be trusted.
//  - When no rung labels exist at all, fall back to the classic count
//    heuristic — with "I don't know"s now discounting instead of vanishing.
function strandEstimate(s) {
  const h = s.history || [];
  const corrects = h.filter(a => a.isCorrect).length;
  const wrongs = h.filter(a => !a.isCorrect && !a.dontKnow).length;
  const dks = h.filter(a => a.dontKnow).length;
  const evidence = `${corrects} correct, ${wrongs} wrong, ${dks} "don't know"`;

  // Memory or manual skip with no direct evidence: Working (3) — memory or
  // the user vouches for the strand.
  if (s.autoBracketed && corrects + wrongs + dks === 0) return { level: 3, evidence };

  const floor = highestCorrectDiffLevel(h);

  if (corrects === 0) {
    // Nothing demonstrated. A pure "I don't know" learner honestly sits at
    // Aware (1); attempted-and-missed shows at least exposure (2).
    return { level: dks > 0 ? 1 : 2, evidence };
  }

  if (floor === 0) {
    // No usable rung labels on the correct answers: count heuristic.
    if (wrongs > 0) {
      return { level: Math.max(2, Math.min(4, 3 - wrongs + Math.floor(corrects / 2))), evidence };
    }
    return { level: Math.max(1, Math.min(5, 3 + corrects - (dks > 0 ? 1 : 0))), evidence };
  }

  // Miss below the demonstrated top? Distrust the ladder, use counts.
  let dip = false;
  for (const a of h) {
    if (!a.isCorrect) {
      const v = diffLevel(a.difficulty);
      if (v != null && v < floor) { dip = true; break; }
    }
  }
  if (dip) {
    return { level: Math.max(2, Math.min(4, 3 - wrongs + Math.floor(corrects / 2))), evidence };
  }

  // Clean climb: one rung above the highest content they demonstrably handle.
  return { level: Math.min(5, floor + 1), evidence };
}

function autoBracketFromMemory(topic, relevantMemory) {
  for (const s of topic.probe.strands) {
    if (s.bracketed) continue;
    const sd = (s.name + ' ' + (s.description || '')).toLowerCase();
    for (const m of relevantMemory) {
      if ((m.topic.grasp || 1) < 3) continue;
      for (const c of m.matchingConcepts) {
        if (sd.includes(String(c.name || '').trim().toLowerCase())) {
          s.bracketed = true;
          s.autoBracketed = true;
          s.autoBracketedReason = `Already mastered in "${m.topic.title}"`;
          break;
        }
      }
      if (s.bracketed) break;
    }
  }
}

function computeInitialGrasp(topic) {
  if (topic.manualGrasp) return;
  const strands = topic.probe.strands || [];
  if (strands.length === 0) return;

  // Topic grasp = mean of the per-strand estimates. Each strand is a
  // prerequisite the lesson leans on, so every one matters equally: the mean
  // (rather than the old accuracy-ratio-with-credits) reflects overall
  // preparedness while averaging out single-question noise.
  let sum = 0;
  for (const s of strands) {
    const { level, evidence } = strandEstimate(s);
    topic.strandMastery[s.name] = { level, evidence };
    sum += level;
  }
  topic.grasp = Math.max(1, Math.min(5, Math.round(sum / strands.length)));
  saveCurrentTopic();
}

function manualStrandsSeed() {
  return [
    { name: 'Foundations', description: 'The most basic prerequisite concepts.', history: [], bracketed: false, autoBracketed: false, dkBracketed: false },
    { name: 'Core ideas', description: 'The central concepts of this topic.', history: [], bracketed: false, autoBracketed: false, dkBracketed: false },
    { name: 'Connections', description: 'How this topic relates to others.', history: [], bracketed: false, autoBracketed: false, dkBracketed: false },
  ];
}

