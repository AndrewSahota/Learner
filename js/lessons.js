// ─── Lesson content (shared) ──────────────────────────────────────────────
// One lesson as one piece of writing: a short italic "why now" lead, the
// substance itself, and a closing line tying it back to what came before.
// Shared by the Teach card and the Notes screen so the two cannot drift apart.
function appendLessonContent(container, node) {
  if (node.motivation) {
    container.appendChild(el('div', { class: 'lesson-lead', html: renderInlineMd(node.motivation) }));
  }
  const body = el('div', { class: 'lesson-body' });
  body.innerHTML = renderInlineMd(node.establishment);
  container.appendChild(body);
  if (node.connection) {
    container.appendChild(el('div', { class: 'lesson-connect', html: renderInlineMd(node.connection) }));
  }
  typesetMath(container);
}

// ─── Derived-node scaffold ─────────────────────────────────────────────────
//
// `kind` on a plan node was decorative until now: 67 of the 85 live nodes say
// 'derived' and nothing read it. This is the smallest change that makes it mean
// something — a derived node is presented as a CONSEQUENCE of steps the learner
// has already worked through, named before the lesson asks them to take it on
// trust.
//
// Everything here is a PURE READ of the plan. No node text is rewritten, no plan
// is regenerated, no status is written, and nothing is saved — so the confirmed
// lessons already in Notes are untouched, and a node that is not derived (or is
// derived with nothing confirmed behind it) renders exactly as it did before.

// parentNodesOf: the direct dependencies of a node, as node objects, in the
// plan's teaching order. plan.edges is {from, to} with `to` depending on `from`
// — the same convention renderTeach builds its `ready` node with — so parents
// are the `from` side.
//
// A parent can never live in another topic, so this needs no cross-topic
// fallback: the plan editor filters every edge to ids present in THIS plan, and
// its from/to pickers are populated from plan.nodes alone.
function parentNodesOf(plan, node) {
  if (!plan || !node || !Array.isArray(plan.nodes)) return [];
  const want = new Set((plan.edges || [])
    .filter(e => e && e.to === node.id)
    .map(e => e.from)
    .filter(id => id !== node.id));          // a node is never its own parent
  if (!want.size) return [];
  // In teaching order, not edge-array order: a chain that jumps around the
  // graph does not read as a chain.
  return topoOrder(plan).filter(n => want.has(n.id));
}

// derivedParentNodes: the parents the learner has actually been through. This
// is the gate for BOTH the scaffold and the quiz clause — a scaffold built from
// unconfirmed parents would be showing them a lesson they never had.
//
// The confirmed check is belt-and-braces rather than load-bearing: at teach time
// renderTeach only renders a node whose parents are all confirmed, so a derived
// node reaching this code always has at least one. It stays because the two
// consumers must agree on the awkward cases too — a derived node the manual plan
// editor left with no edges must not get a quiz demanding reasoning from parents
// it does not have.
function derivedParentNodes(plan, node) {
  return parentNodesOf(plan, node).filter(p => p.status === 'confirmed');
}

// isDerivedWithParents: ONE predicate, TWO consumers (the card and the quiz
// prompt). If they used different rules they would disagree on exactly the
// nodes where it matters.
function isDerivedWithParents(plan, node) {
  return !!(node && node.kind === 'derived' && derivedParentNodes(plan, node).length);
}

// derivedScaffold: the "build it" preamble for a derived node.
//
// Returns null when there is nothing to build from, and the caller appends
// nothing — that null is what keeps the change non-destructive for the other
// nodes and for every plan that has not been taught.
//
// `order` is passed in rather than recomputed: renderNodeCard already ran
// topoOrder for its own step counter, and the step numbers here must agree with
// the outline printed below the card.
function derivedScaffold(t, node, order) {
  const parents = derivedParentNodes(t.plan, node);
  if (!parents.length) return null;

  const box = el('div', { class: 'lesson-build' });
  box.appendChild(el('h3', { class: 'lesson-build-head' }, [
    el('span', { text: 'Build it' }),
    el('span', { class: 'pill info', text: 'derived' }),
  ]));

  const seq = order || topoOrder(t.plan);
  const ul = el('ul', {});
  for (const p of parents) {
    const at = seq.indexOf(p);
    // The premise is the parent's MOTIVATION, not its establishment. Motivation
    // is the one field the plan contract guarantees to be a sentence or two of
    // plain "why this, now", whereas an establishment routinely opens with a
    // sub-heading that any naive truncation turns into nonsense. And the
    // consequence is the lesson immediately below — repeating the parent lesson
    // here would just duplicate what Notes already holds.
    const premise = p.motivation || p.connection || '';
    ul.appendChild(el('li', {}, [
      el('div', { class: 'row' }, [
        at >= 0 ? el('span', { class: 'lesson-build-step', text: 'from step ' + (at + 1) }) : null,
        el('span', { class: 'grow', text: p.label }),
        el('span', { class: 'pill ok', text: 'confirmed' }),
      ]),
      premise
        ? el('div', { class: 'lesson-build-note', html: renderInlineMd(premise) })
        : el('div', { class: 'lesson-build-note muted small', text: '(no text was recorded for this step)' }),
    ]));
  }
  box.appendChild(ul);

  // One static bridge line. It deliberately does NOT restate node.connection —
  // the card prints that as .lesson-connect directly underneath, and saying it
  // twice is the thing this scaffold must not do.
  box.appendChild(el('p', { class: 'lesson-build-bridge', text: parents.length === 1
    ? 'Everything below follows from that one step.'
    : `Everything below follows from those ${parents.length} steps together.` }));
  return box;
}

// ─── Screen: Teach (Phase 3) ──────────────────────────────────────────────
function renderTeach(root, id) {
  const t = getTopic(id);
  if (!t.plan || !t.plan.approved) return go({ name: 'plan', id });

  // Topological order (Kahn). Roots first.
  const plan = t.plan;
  const order = topoOrder(plan);
  const remaining = order.filter(n => n.status !== 'confirmed');
  const total = order.length;
  const doneCount = total - remaining.length;

  // Every state this screen can be in — the lesson card, the "stuck" panel and
  // the "all lessons done" panel — sits under this one chrome with the same
  // back destination and breadcrumbs it always had. The topic's own name is a
  // crumb, not the title: the title names the screen.
  root.appendChild(screenChrome({
    back: { name: 'topic', id: t.id },
    title: 'Teach',
    crumbs: [crumb('Topics', { name: 'topics' }), crumb(t.title, { name: 'topic', id: t.id }), 'Teach'],
    // Finishing a topic makes "next in the syllabus" the forward step, so it
    // belongs in the header rather than at the foot of the done panel.
    actions: remaining.length === 0
      ? [el('button', { class: 'btn primary', onclick: () => go({ name: 'syllabus' }) }, ['Next in syllabus →'])]
      : [],
  }));
  // The stepper belongs on the lesson screen too. It used to appear on Topic,
  // Probe and Plan but not here, so the one screen where you spend the most
  // time was also the one where you could not see your place in the topic or
  // step back to the plan without going all the way out to the topic page.
  root.appendChild(phaseStrip(t));

  if (remaining.length === 0) {
    // Syllabus driver: completing the topic registers every item its chapter
    // part was assigned (the completion guarantee).
    registerSliceCoverage(t);

    // One burst of confetti, once per topic per browser session. The "once"
    // lives inside fx.js (it keys on the topic id) because this screen
    // re-renders several times while memory is extracted — without the guard a
    // single finished topic would machine-gun the canvas.
    if (typeof fxCelebrateOnce === 'function') { try { fxCelebrateOnce('topic:' + t.id); } catch {} }

    const donePanel = el('div', { class: 'panel' }, [
      el('h2', { text: '🎉 All lessons done' }),
      el('p', { class: 'muted', text: 'You\'ve worked through every step of this topic, and everything you confirmed is now part of your map of it.' }),
      el('div', { id: 'memoryStatus' }),
      el('div', { class: 'row', style: 'margin-top:10px' }, [
        el('button', { class: 'btn', onclick: () => go({ name: 'memory' }) }, ['Open Map']),
        el('button', { class: 'btn', onclick: () => go({ name: 'topics' }) }, ['Back to topics']),
      ]),
    ]);
    root.appendChild(donePanel);

    // The lessons themselves, kept on the page. The days after a topic are
    // spent solving problems away from the app, so the writing you just worked
    // through has to stay readable here instead of vanishing behind a row of
    // navigation buttons. Same component as the Notes screen, so the two can
    // never drift apart.
    root.appendChild(renderTopicNotes(t, true));

    // Bump grasp to at least 4 (you finished teaching, so the topic is
    // 'Working' at minimum; usually it's 4 or 5).
    if (!t.manualGrasp && t.grasp < 4) {
      t.grasp = 4;
      saveCurrentTopic();
    }

    // Auto-extract memory if we haven't already. `status` is deliberately
    // declared outside the branch: the else path writes to it too, and a const
    // scoped inside the if-block is not visible there (this threw for every
    // topic that already had memory extracted).
    const status = donePanel.querySelector('#memoryStatus');
    if (!t.memoryExtracted) {
      status.innerHTML = '<div class="muted loading" style="margin-top:8px">Saving what this topic taught — future topics will use it</div>';
      extractMemory(t).then(() => {
        status.innerHTML = '<div class="pill ok" style="margin-top:8px">Saved. Future topics can now build on this.</div>';
      }).catch(e => {
        status.innerHTML = '<div class="pill bad" style="margin-top:8px">Could not save the topic summary: ' + escapeHtml(e.message) + '</div>';
      });
    } else {
      status.innerHTML = '<div class="pill ok" style="margin-top:8px">Already saved.</div>';
    }
    return;
  }

  // Find the next un-confirmed node whose dependencies are all confirmed
  const confirmedIds = new Set(order.filter(n => n.status === 'confirmed').map(n => n.id));
  const ready = remaining.find(n => {
    const deps = plan.edges.filter(e => e.to === n.id).map(e => e.from);
    return deps.every(d => confirmedIds.has(d));
  });

  // Lesson outline — one compact panel: your place in the sequence, the
  // dependency map for reference, and (nested) admin controls. Everything
  // about the machinery lives here, out of the way of the lesson itself.
  const outline = el('details', { class: 'panel teach-outline-panel' });
  outline.appendChild(el('summary', {}, [
    el('span', { text: 'Lesson outline' }),
    el('span', { class: 'pill', style: 'margin-left:8px', text: `${doneCount} of ${total} done` }),
  ]));
  const olist = el('ol', { style: 'list-style:none; padding:0; margin:8px 0 0' });
  order.forEach((n, i) => {
    const isCurrent = !!ready && n.id === ready.id && n.status !== 'confirmed';
    const li = el('li', { class: 'outline-step' + (isCurrent ? ' current' : '') }, [
      el('span', { class: 'stepno', text: (i + 1) + '.' }),
      el('span', { class: 'grow', text: n.label }),
    ]);
    if (n.status === 'confirmed') li.appendChild(el('span', { class: 'pill ok', text: 'done' }));
    else if (isCurrent) li.appendChild(el('span', { class: 'pill warn', text: 'current' }));
    else li.appendChild(el('span', { class: 'pill', text: 'up next' }));
    olist.appendChild(li);
  });
  outline.appendChild(olist);

  const oGraph = el('div', { style: 'margin-top:14px' });
  oGraph.appendChild(el('div', { class: 'muted small', text: 'How the steps build on each other' }));
  const gw = el('div', { class: 'dependency-graph' });
  gw.appendChild(el('div', { class: 'mermaid', text: plan.mermaid || 'graph TD\n  A[no graph]' }));
  oGraph.appendChild(gw);
  outline.appendChild(oGraph);

  const admin = el('details', { style: 'margin-top:14px' });
  admin.appendChild(el('summary', { text: 'Admin: reset / inspect' }));
  const adminList = el('ul', { class: 'list', style: 'margin-top:8px' });
  for (const n of order) {
    adminList.appendChild(el('li', {}, [
      el('div', { class: 'grow' }, [el('div', { text: n.label }), el('div', { class: 'muted small', text: n.status })]),
      el('button', { class: 'btn ghost', onclick: () => { n.status = 'pending'; unregisterNodeSyllabus(t.id, n.id); saveCurrentTopic(); render(); } }, ['Reset']),
      // Escape hatch for broken (e.g. cyclic) graphs: teaching can never make
      // such a node "ready", so let the user force it through.
      el('button', { class: 'btn ghost', onclick: () => {
        n.status = 'confirmed';
        n.quizHistory = n.quizHistory || [];
        n.quizHistory.push({ skipped: true, note: 'confirmed via admin', ts: Date.now() });
        registerNodeCoverage(t, n);
        t.plan.currentNodeId = null;
        saveCurrentTopic(); render();
      } }, ['Mark confirmed']),
    ]));
  }
  admin.appendChild(adminList);
  outline.appendChild(admin);

  if (!ready) {
    root.appendChild(el('div', { class: 'panel' }, [
      el('h2', { text: 'Stuck' }),
      el('p', { class: 'muted', text: 'No un-confirmed step has all its dependencies met — this usually means the graph has a dependency cycle (a step that depends on itself or on another step that circles back). If the plan was approved before this was caught, open the plan page and fix the edges there; otherwise use Admin in the outline below to reset a step or force it through.' }),
    ]));
    root.appendChild(outline);
  } else {
    // If currentNodeId is not this one, switch to it
    if (plan.currentNodeId !== ready.id) { plan.currentNodeId = ready.id; saveCurrentTopic(); }
    const deck = el('div', { class: 'teach-deck' });
    const stage = el('div', { class: 'teach-stage' });
    stage.appendChild(renderNodeCard(t, ready));
    deck.appendChild(stage);

    const hud = el('aside', { class: 'teach-hud' });
    const hudCard = el('div', { class: 'panel teach-hud-card' });
    hudCard.appendChild(el('div', { class: 'hud-head' }, [
      el('span', { class: 'hud-kicker', text: 'ACTIVE CRUCIBLE' }),
      el('span', { class: 'pill ok small', text: `${doneCount}/${total} stations` }),
    ]));
    hudCard.appendChild(el('div', { class: 'hud-step-title', text: ready.label }));
    const hudBar = el('div', { class: 'mini-bar', style: 'width:100%; margin:8px 0 12px' }, [
      el('i', { style: `width:${total ? Math.round(doneCount / total * 100) : 0}%` }),
    ]);
    hudCard.appendChild(hudBar);

    const parents = derivedParentNodes(t.plan, ready);
    if (parents.length) {
      hudCard.appendChild(el('div', { class: 'hud-prereqs' }, [
        el('div', { class: 'muted small', style: 'margin-bottom:6px', text: 'Building on confirmed steps:' }),
        ...parents.map(p => el('div', { class: 'hud-prereq-item' }, [
          el('span', { class: 'hud-dot confirmed' }),
          el('span', { class: 'grow truncate small', text: p.label }),
        ])),
      ]));
    }
    hudCard.appendChild(outline);
    hud.appendChild(hudCard);
    deck.appendChild(hud);
    root.appendChild(deck);
  }

  setTimeout(() => renderMermaidIn(root), 0);
}

// ─── Plan helpers ──────────────────────────────────────────────────────────
//
// validatePlanResponse: returns a string error message if the model returned
// something unusable, or null if it's good enough to proceed. We deliberately
// are forgiving: missing `mermaid` is OK (we'll build one), but the response
// must have at least 2 nodes (a single fact is not a plan).
function validatePlanResponse(data) {
  if (!data || typeof data !== 'object') return 'No data returned.';
  if (!Array.isArray(data.nodes) || data.nodes.length < 2) {
    return `Expected at least 2 nodes in the plan, got ${data?.nodes?.length || 0}.`;
  }
  for (let i = 0; i < data.nodes.length; i++) {
    const n = data.nodes[i];
    if (!n || !n.label) return `Node #${i + 1} is missing a label.`;
  }
  return null;
}

// makeMinimalPlan: a 3-node plan that the user can teach from. Used as a
// fallback when the AI can't / won't generate a plan. Roots at unconditional
// truths, then one derived step, then the goal.
function makeMinimalPlan(topic) {
  const n1 = { id: 'n1', label: `${topic.title} — foundations`, kind: 'unconditional', status: 'pending',
    motivation: `Why we start here: ${topic.title} rests on some basic ideas. The first move is to make those ideas explicit so we have ground to stand on.`,
    establishment: `Identify the smallest set of facts about ${topic.title} that you can take at face value, without conditions. These are the roots of everything else we'll derive.`,
    connection: `This is a root — it rests on nothing. Everything else hangs off it.` };
  const n2 = { id: 'n2', label: `${topic.title} — the core mechanism`, kind: 'derived', status: 'pending',
    motivation: `Now that we have the foundations, what do they combine into? What's the central moving part?`,
    establishment: `Describe the core mechanism of ${topic.title}: how the foundational pieces interact to produce the behavior we actually care about.`,
    connection: `Hangs off the foundations (n1). This is where ${topic.title} stops being a list of facts and becomes a system.` };
  const n3 = { id: 'n3', label: `${topic.title} — your goal`, kind: 'derived', status: 'pending',
    motivation: `Now connect the core mechanism to what you actually wanted: ${topic.goal.clarified || 'the goal you set at the start'}.`,
    establishment: `Given the core mechanism, walk through how it answers your specific goal. The point isn't to recite — it's to derive the answer.`,
    connection: `Hangs off n2. The goal is the sink of the graph.` };
  return {
    rationale: 'A minimal 3-node plan you can edit on the next screen. Expand it once you see how this goes — or regenerate from AI once the model is cooperating.',
    nodes: [n1, n2, n3],
    edges: [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }],
    mermaid: 'graph TD\n  n1[Foundations] --> n2[Core mechanism]\n  n2 --> n3[Your goal]',
    approved: false, currentNodeId: null, log: [],
    minimal: true,
  };
}

// emptyPlanShell: a plan with no nodes, used when the user wants to write
// the plan entirely by hand. The plan screen will offer an editor.
function emptyPlanShell() {
  return {
    rationale: 'You\'re writing this plan by hand. Add nodes below, then add edges between them.',
    nodes: [],
    edges: [],
    mermaid: 'graph TD\n  empty[No nodes yet — add some below]',
    approved: false, currentNodeId: null, log: [],
    manual: true,
  };
}

// buildMermaidFromGraph: synthesize a `graph TD` block from nodes + edges,
// when the model didn't return one.
function buildMermaidFromGraph(plan) {
  const lines = ['graph TD'];
  const usedIds = new Set();
  const safe = (s) => String(s).replace(/"/g, '\\"').replace(/[\[\]]/g, '');
  for (const n of plan.nodes || []) {
    let id = String(n.id).replace(/[^a-zA-Z0-9_]/g, '_');
    while (usedIds.has(id)) id += '_';
    usedIds.add(id);
    lines.push(`  ${id}["${safe(n.label)}"]`);
    n.id = id;
  }
  for (const e of plan.edges || []) {
    if (usedIds.has(e.from) && usedIds.has(e.to)) {
      lines.push(`  ${e.from} --> ${e.to}`);
    }
  }
  return lines.join('\n');
}

function topoOrder(plan) {
  const nodes = plan.nodes.slice();
  const indeg = Object.fromEntries(nodes.map(n => [n.id, plan.edges.filter(e => e.to === n.id).length]));
  const out = [];
  const queue = nodes.filter(n => indeg[n.id] === 0);
  while (queue.length) {
    const n = queue.shift(); out.push(n);
    for (const e of plan.edges.filter(e => e.from === n.id)) {
      indeg[e.to]--;
      if (indeg[e.to] === 0) {
        const m = nodes.find(x => x.id === e.to);
        if (m && !out.includes(m) && !queue.includes(m)) queue.push(m);
      }
    }
  }
  // If cycles, append the rest
  for (const n of nodes) if (!out.includes(n)) out.push(n);
  return out;
}

// planIsAcyclic: true when the plan's edges form a DAG. A dependency cycle
// (including a node depending on itself) makes teaching impossible: no node
// in the cycle can ever become "ready", so the teach screen would be stuck
// forever with no way to progress.
function planIsAcyclic(plan) {
  const nodes = plan.nodes || [];
  if (nodes.length === 0) return true;
  const idSet = new Set(nodes.map(n => n.id));
  const indeg = Object.fromEntries(nodes.map(n => [n.id, 0]));
  const adj = Object.fromEntries(nodes.map(n => [n.id, []]));
  for (const e of plan.edges || []) {
    if (!idSet.has(e.from) || !idSet.has(e.to)) continue;
    indeg[e.to]++;
    adj[e.from].push(e.to);
  }
  const queue = nodes.filter(n => indeg[n.id] === 0).map(n => n.id);
  let seen = 0;
  while (queue.length) {
    const id = queue.shift(); seen++;
    for (const t of adj[id]) { indeg[t]--; if (indeg[t] === 0) queue.push(t); }
  }
  return seen === nodes.length;
}

function renderNodeCard(t, node) {
  const order = topoOrder(t.plan);
  const idx = order.indexOf(node);
  const total = order.length;
  const doneBefore = order.slice(0, idx === -1 ? order.length : idx).filter(n => n.status === 'confirmed').length;

  const card = el('article', { class: 'panel lesson-card', id: 'nodeCard_' + node.id });
  card.appendChild(el('h2', { text: node.label }));
  if (idx >= 0) {
    card.appendChild(el('div', { class: 'lesson-step muted small', text:
      `Step ${idx + 1} of ${total}${doneBefore > 0 ? ` — ${doneBefore} ${doneBefore === 1 ? 'step' : 'steps'} behind you` : ''}. Read the lesson, then check yourself below.` }));
  }

  // A derived node is not a fact to take on trust — it is a consequence of the
  // steps above it, and those steps are already confirmed, so we name them
  // before the lesson starts. derivedScaffold returns null for every other node
  // and nothing here writes to the plan, so this is additive only: no
  // regeneration, no rewrite of existing node text, and every lesson already in
  // Notes keeps exactly the content it was taught with.
  //
  // Inserted BEFORE appendLessonContent on purpose: that function ends with
  // typesetMath(container) and container is `card`, so this scaffold's LaTeX is
  // typeset by a pass that already runs. Placing it after would mean calling
  // typesetMath here as well.
  const derived = isDerivedWithParents(t.plan, node);
  const scaffold = derivedScaffold(t, node, order);
  if (scaffold) card.appendChild(scaffold);

  // The lesson as one piece of writing: a short italic "why now" lead, the
  // substance itself, and a closing line tying it back to what came before.
  // No machinery labels on the learning surface.
  appendLessonContent(card, node);

  // Check yourself
  const q = el('div', { class: 'lesson-quiz' });
  q.appendChild(el('h3', { text: 'Check yourself' }));
  q.appendChild(el('div', { id: 'quizHost' }, [loadingLabel('Generating a check question')]));
  card.appendChild(q);

  // Generate the quiz asynchronously
  setTimeout(async () => {
    const host = card.querySelector('#quizHost'); if (!host) return;
    clear(host);
    const loader = loadingLabel('Generating a check question');
    host.appendChild(loader);
    const slowBox = el('div', { class: 'quiz-feedback', style: 'display:none; margin-top:10px' });
    slowBox.appendChild(el('div', { class: 'small', text: 'The model is being slow or returned bad output.' }));
    const slowActions = el('div', { class: 'quiz-actions' });
    slowBox.appendChild(slowActions);
    host.appendChild(slowBox);
    try {
      const out = await callLLM({
        // `derived` is computed once, above, so the card and this prompt cannot
        // disagree about whether the node has parents to reason from.
        system: quizSystemFor(t, derived),
        // Depends on: is what gives QUIZ_DERIVED_CLAUSE something to act on.
        // Labels only — the parents' full lesson text is deliberately NOT sent.
        // The plan contract already requires a derived node's establishment to
        // BE the step-by-step derivation, so the model has the chain and needs
        // only the parents' names to refer to them in the learner's language.
        // Sending the lessons too would add thousands of words of input for no
        // gain, against a budget that is already the thing that truncates.
        user: `Node to check:\nLabel: ${node.label}\nKind: ${node.kind}\nDepends on: ${derived ? derivedParentNodes(t.plan, node).map(p => p.label).join('; ') : '(none — this step stands alone)'}\nMotivation: ${node.motivation}\nEstablishment: ${node.establishment}\nConnection: ${node.connection}\nTopic: ${t.title}\nGoal: ${t.goal.clarified}`,
        // A check quiz is a QUESTION call — its reasoning follows Settings.
        purpose: 'question',
        maxTokens: 8000,
        onSlow: ({ giveUp }) => {
          slowBox.style.display = 'block';
          slowActions.innerHTML = '';
          slowActions.appendChild(el('button', { class: 'btn', text: 'Retry now', onclick: () => { giveUp(); clear(host); render(); } }));
          slowActions.appendChild(el('button', { class: 'btn ghost', text: 'Skip quiz (mark node confirmed)', onclick: () => {
            giveUp();
            node.status = 'confirmed';
            node.quizHistory = node.quizHistory || [];
            node.quizHistory.push({ skipped: true, ts: Date.now() });
            registerNodeCoverage(t, node);
            t.plan.currentNodeId = null;
            saveCurrentTopic();
            render();
          } }));
          slowActions.appendChild(el('button', { class: 'btn ghost', text: 'Cancel request', onclick: () => { giveUp(); clear(host); render(); } }));
        },
      });
      slowBox.style.display = 'none';
      // Validate
      const prep = prepareQuestion(out.data);
      if (!prep.ok) {
        slowBox.style.display = 'block';
        slowActions.innerHTML = '';
        slowActions.appendChild(rejectedQuestionBlock(prep.reason, out.text));
        slowActions.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [
          el('button', { class: 'btn primary', text: 'Retry', onclick: () => render() }),
          el('button', { class: 'btn ghost', text: 'Skip quiz (mark confirmed)', onclick: () => {
            node.status = 'confirmed';
            node.quizHistory = node.quizHistory || [];
            node.quizHistory.push({ skipped: true, ts: Date.now() });
            registerNodeCoverage(t, node);
            t.plan.currentNodeId = null;
            saveCurrentTopic(); render();
          } }),
        ]));
        return;
      }
      out.data = prep.question; // coerced into the shape the renderer requires
      shuffleQuizOptions(out.data);
      const quizWrap = renderQuiz({
        question: out.data.question, details: out.data.details, options: out.data.options,
        correctAnswer: out.data.correctAnswer, explanation: out.data.explanation,
        showDontKnow: true,
        onAnswer: ({ isCorrect, dontKnow, note, selected }) => {
          node.quizHistory = node.quizHistory || [];
          node.quizHistory.push({ question: out.data.question, options: out.data.options, correctAnswer: out.data.correctAnswer, isCorrect, dontKnow, note, selected, ts: Date.now() });
          saveCurrentTopic();
        },
      });
      host.appendChild(quizWrap);
      quizWrap.addEventListener('quiz:next', () => {
        // Mark this node confirmed only if last quiz attempt was correct
        const last = (node.quizHistory || []).slice(-1)[0];
        if (last && last.isCorrect) {
          node.status = 'confirmed';
          registerNodeCoverage(t, node);
          // Reset the next-node pointer so the next render picks a new current
          t.plan.currentNodeId = null;
          saveCurrentTopic();
          render();
        } else {
          // Wrong answer: re-render the card so a NEW check question is
          // generated. Otherwise "Next" dead-ends here — the node stays
          // pending forever with no way to attempt the check again.
          toast('That didn\'t land. Re-read the content above, then we\'ll try another question.', 'error', 5000);
          render();
        }
      });
    } catch (e) {
      // Cancelled via the slow indicator — the card was re-rendered already.
      if (e && e.name === 'CancelError') return;
      slowBox.style.display = 'block';
      slowActions.innerHTML = '';
      slowActions.appendChild(el('div', { class: 'pill bad', text: 'Error: ' + e.message }));
      const raw = rawReplyBlock(e);
      if (raw) slowActions.appendChild(raw);
      slowActions.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [
        el('button', { class: 'btn primary', text: 'Retry', onclick: () => render() }),
        el('button', { class: 'btn ghost', text: 'Skip quiz (mark confirmed)', onclick: () => {
          node.status = 'confirmed';
          node.quizHistory = node.quizHistory || [];
          node.quizHistory.push({ skipped: true, ts: Date.now() });
          registerNodeCoverage(t, node);
          t.plan.currentNodeId = null;
          saveCurrentTopic(); render();
        } }),
      ]));
    } finally {
      // Appending the quiz does not remove the counter — without this it stays
      // on screen ticking away underneath the finished question.
      loader.finish();
    }
  }, 50);

  return card;
}

