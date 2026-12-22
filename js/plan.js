// ─── Screen: Plan (Phase 2) ────────────────────────────────────────────────
async function renderPlan(root, id) {
  const t = getTopic(id);
  const plan = t.plan;
  // One chrome covers every state of this screen — building, failed, incomplete
  // and the rendered plan all share the same back destination and breadcrumbs.
  // "Regenerate" is the plan's own reset button, so it sits in the header with
  // the other destructive actions (the topic screen puts Delete there too),
  // away from the forward "Approve & start teaching →" at the foot.
  root.appendChild(screenChrome({
    back: { name: 'topic', id: t.id },
    title: 'Plan',
    crumbs: [crumb('Topics', { name: 'topics' }), crumb(t.title, { name: 'topic', id: t.id }), 'Plan'],
    actions: plan
      ? [el('button', { class: 'btn ghost small', onclick: async () => {
          if (!confirm('Discard the current plan and generate a new one?')) return;
          unregisterTopicSyllabus(t.id);
          t.plan = null; saveCurrentTopic(); render();
        } }, ['Regenerate plan'])]
      : [],
  }));
  root.appendChild(phaseStrip(t));

  if (!t.plan) {
    // Build the plan
    const panel = el('div', { class: 'panel' });
    panel.appendChild(el('h2', { text: 'Building your teaching plan' }));
    panel.appendChild(el('p', { class: 'muted small', text: 'Drafting the dependency graph: unconditional truths at the roots, the goal at the sink, every derived step motivated by what it depends on. This will take a moment.' }));
    const load = loadingLabel('Asking the teacher to plan it');
    panel.appendChild(load);
    // Slow indicator + manual fallback, mirroring the probe screen
    const slowBox = el('div', { class: 'quiz-feedback', style: 'display:none; margin-top:10px' });
    slowBox.appendChild(el('div', { class: 'small', text: 'The model is being slow or returned bad output. You can retry, use a minimal default plan, or write your own.' }));
    const slowActions = el('div', { class: 'quiz-actions' });
    slowBox.appendChild(slowActions);
    panel.appendChild(slowBox);
    root.appendChild(panel);

    // Summarize probe for the planner
    const probeSummary = t.probe.strands.map(s => ({
      strand: s.name,
      bracketed: s.bracketed,
      autoBracketed: s.autoBracketed,
      evidence: s.history.map(h => ({ difficulty: h.difficulty, isCorrect: h.isCorrect, dontKnow: h.dontKnow, question: h.question })),
    }));

    let out;
    try {
      out = await callLLM({
        system: planSystemFor(t),
        user: `Topic: ${t.title}\nGoal: ${t.goal.clarified}\nLearner background: ${t.description || '(none)'}\nProbe results (what they know and where it ends, per strand): ${JSON.stringify(probeSummary)}` + syllabusAssignmentBlock(t) + priorSyllabusCoverage(t),
        // Each node now carries a full undergraduate lesson (definition,
        // derivation, worked examples), so plan generation is a long write:
        // thousands of answer tokens on top of the model's own reasoning.
        maxTokens: 40000,
        onSlow: ({ giveUp }) => {
          slowBox.style.display = 'block';
          slowActions.innerHTML = '';
          slowActions.appendChild(el('button', { class: 'btn', text: 'Retry now', onclick: () => { giveUp(); clear(panel); render(); } }));
          slowActions.appendChild(el('button', { class: 'btn ghost', text: 'Cancel request', onclick: () => { giveUp(); clear(panel); render(); } }));
          slowActions.appendChild(el('div', { class: 'small muted', style: 'margin-top:8px', text: 'or skip the AI:' }));
          slowActions.appendChild(el('button', { class: 'btn', text: 'Use a minimal default plan', onclick: () => { giveUp(); t.plan = makeMinimalPlan(t); saveCurrentTopic(); render(); } }));
          slowActions.appendChild(el('button', { class: 'btn ghost', text: 'Write the plan myself', onclick: () => { giveUp(); t.plan = emptyPlanShell(); t.plan.manual = true; saveCurrentTopic(); render(); } }));
        },
      });
    } catch (e) {
      // Cancelled via the slow indicator — the fallback the user picked
      // already re-rendered this screen; don't paint an error panel over it.
      if (e && e.name === 'CancelError') return;
      // The call failed completely. Show the same fallback options.
      clear(panel);
      const errPanel = el('div', { class: 'panel' }, [
        el('h2', { text: 'Plan generation failed' }),
        el('div', { class: 'pill bad', text: e.message }),
        el('p', { class: 'muted small', style: 'margin-top:8px', text: 'You can retry, fall back to a minimal default, or write the plan yourself.' }),
        rawReplyBlock(e),
        el('div', { class: 'row', style: 'margin-top:10px; gap:8px' }, [
          el('button', { class: 'btn primary', text: 'Retry', onclick: () => render() }),
          el('button', { class: 'btn', text: 'Use a minimal default plan', onclick: () => { t.plan = makeMinimalPlan(t); saveCurrentTopic(); render(); } }),
          el('button', { class: 'btn ghost', text: 'Write the plan myself', onclick: () => { t.plan = emptyPlanShell(); t.plan.manual = true; saveCurrentTopic(); render(); } }),
        ]),
      ]);
      root.appendChild(errPanel);
      return;
    }
    // Hide the slow box since we got a response.
    slowBox.style.display = 'none';

    // Validate the response — small models often return partial JSON.
    const validationErr = validatePlanResponse(out.data);
    if (validationErr) {
      clear(panel);
      const errPanel = el('div', { class: 'panel' }, [
        el('h2', { text: 'Plan came back incomplete' }),
        el('div', { class: 'pill bad', text: validationErr }),
        el('p', { class: 'muted small', style: 'margin-top:8px', text: 'The model returned something, but it was missing required pieces. You can retry, use a default, or write your own.' }),
        el('details', {}, [
          el('summary', { class: 'muted small', text: 'show what the model returned' }),
          el('pre', { style: 'margin-top:6px; max-height:240px; overflow:auto', text: JSON.stringify(out.data, null, 2) }),
        ]),
        el('div', { class: 'row', style: 'margin-top:10px; gap:8px' }, [
          el('button', { class: 'btn primary', text: 'Retry', onclick: () => render() }),
          el('button', { class: 'btn', text: 'Use a minimal default plan', onclick: () => { t.plan = makeMinimalPlan(t); saveCurrentTopic(); render(); } }),
          el('button', { class: 'btn ghost', text: 'Write the plan myself', onclick: () => { t.plan = emptyPlanShell(); t.plan.manual = true; saveCurrentTopic(); render(); } }),
        ]),
      ]);
      root.appendChild(errPanel);
      return;
    }

    // Sanitize node ids
    const used = new Set();
    for (const n of out.data.nodes || []) {
      n.id = String(n.id).replace(/[^a-zA-Z0-9_]/g, '_');
      if (!n.id) n.id = 'n' + (used.size + 1);
      let base = n.id, i = 1;
      while (used.has(n.id)) n.id = base + '_' + (i++);
      used.add(n.id);
      n.status = 'pending';
      if (!n.kind) n.kind = n.id && out.data.edges.some(e => e.to === n.id) ? 'derived' : 'unconditional';
    }
    for (const e of out.data.edges || []) {
      e.from = String(e.from).replace(/[^a-zA-Z0-9_]/g, '_');
      e.to = String(e.to).replace(/[^a-zA-Z0-9_]/g, '_');
    }
    // Filter edges to existing nodes (a node can't depend on itself either)
    const ids = new Set(out.data.nodes.map(n => n.id));
    out.data.edges = (out.data.edges || []).filter(e => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
    // If no mermaid was returned, build one from the edges
    if (!out.data.mermaid) {
      out.data.mermaid = buildMermaidFromGraph(out.data);
    }

    // Build a topologically-ordered list (used in teaching)
    out.data.approved = false;
    out.data.currentNodeId = null;
    out.data.log = [];
    t.plan = out.data;
    saveCurrentTopic();
    clear(panel);
    render();
    // JEE-depth content is verified automatically, in the background: an
    // independent pass checks each node for genuine errors and applies only
    // high-confidence, exactly-quoted fixes (visible in the verification
    // panel once it finishes).
    if (topicDepth(t) === 'jee') setTimeout(() => verifyPlanContent(t), 400);
    // And if a syllabus file is loaded, map the lessons onto it (background).
    if (state.syllabus) setTimeout(() => mapPlanToSyllabus(t), 1200);
    return;
  }

  // Plan exists: show rationale + graph + per-node details + approve/edit
  // Auto-map lessons to the syllabus if a file is loaded and this plan has
  // never been mapped (e.g. it predates the syllabus import).
  ensurePlanSyllabusMapping(t);
  const panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', { text: 'The plan' }));
  panel.appendChild(el('p', { class: 'muted', html: renderInlineMd(plan.rationale) }));
  // Mermaid graph
  const graph = el('div', { class: 'dependency-graph' });
  graph.appendChild(el('div', { class: 'mermaid', text: plan.mermaid || 'graph TD\n  A[no graph]' }));
  panel.appendChild(graph);
  // Per-node details
  const nodesPanel = el('div', {});
  for (const n of plan.nodes) {
    const card = el('div', {
      class: 'node-card',
      'data-kind': n.kind || 'derived',
      'data-tilt': '1',
      style: 'margin-top:12px'
    }, [
      el('div', { class: 'row between' }, [
        el('h2', { text: n.label }),
        el('span', { class: 'pill ' + (n.kind === 'unconditional' ? 'info' : 'warn'), text: n.kind }),
      ]),
      el('div', { class: 'node-section' }, [
        el('h3', { text: 'Why this, now' }),
        el('div', { html: renderInlineMd(n.motivation) }),
      ]),
      el('div', { class: 'node-section' }, [
        el('h3', { text: 'The content' }),
        el('div', { html: renderInlineMd(n.establishment) }),
      ]),
      el('div', { class: 'node-section' }, [
        el('h3', { text: 'How it connects' }),
        el('div', { html: renderInlineMd(n.connection) }),
      ]),
    ]);
    typesetMath(card);
    nodesPanel.appendChild(card);
  }
  panel.appendChild(nodesPanel);
  typesetMath(panel); // rationale + node drafts contain LaTeX
  root.appendChild(panel);

  // Background verification status (auto at JEE depth, manual otherwise).
  root.appendChild(verificationPanel(t, plan));

  // Syllabus mapping status (only when a syllabus file is loaded).
  const syPanel = syllabusPlanPanel(t, plan);
  if (syPanel) root.appendChild(syPanel);

  // ── Manual plan editor — shown if the plan is empty, flagged manual, or
  // contains a dependency cycle (the user must be able to delete the bad edge)
  if (plan.nodes.length === 0 || plan.manual || (plan.nodes.length > 0 && !planIsAcyclic(plan))) {
    const editor = el('div', { class: 'panel' });
    editor.appendChild(el('h2', { text: 'Build the plan by hand' }));
    editor.appendChild(el('p', { class: 'muted small', text: 'Add a few nodes, then connect them. Roots at the top, your goal at the bottom.' }));

    // Existing nodes (editable)
    const nodeList = el('div', { class: 'node-list' });
    const renderNodeList = () => {
      clear(nodeList);
      if (plan.nodes.length === 0) {
        nodeList.appendChild(el('p', { class: 'muted small', text: 'No nodes yet — add one below.' }));
      }
      plan.nodes.forEach((n, idx) => {
        const card = el('div', { class: 'node-card', style: 'margin-top:8px' });
        const labelInput = el('input', { type: 'text', value: n.label, placeholder: 'node label' });
        labelInput.addEventListener('input', () => { n.label = labelInput.value; saveCurrentTopic(); });
        const motInput = el('textarea', { placeholder: 'motivation (why this, now)' });
        motInput.value = n.motivation || '';
        motInput.addEventListener('input', () => { n.motivation = motInput.value; saveCurrentTopic(); });
        const estInput = el('textarea', { placeholder: 'establishment (the content)' });
        estInput.value = n.establishment || '';
        estInput.addEventListener('input', () => { n.establishment = estInput.value; saveCurrentTopic(); });
        const connInput = el('textarea', { placeholder: 'connection (how it connects)' });
        connInput.value = n.connection || '';
        connInput.addEventListener('input', () => { n.connection = connInput.value; saveCurrentTopic(); });
        const kindSel = el('select', {});
        for (const k of ['unconditional', 'derived']) {
          const opt = el('option', { value: k, text: k });
          if ((n.kind || 'derived') === k) opt.setAttribute('selected', 'selected');
          kindSel.appendChild(opt);
        }
        kindSel.addEventListener('change', () => { n.kind = kindSel.value; saveCurrentTopic(); });
        const removeBtn = el('button', { class: 'btn ghost', text: 'Delete', onclick: () => {
          plan.nodes.splice(idx, 1);
          // remove any edges involving this node
          const id = n.id;
          plan.edges = plan.edges.filter(e => e.from !== id && e.to !== id);
          if (plan.nodes.length === 0) plan.mermaid = 'graph TD\n  empty[No nodes yet]';
          else plan.mermaid = buildMermaidFromGraph(plan);
          saveCurrentTopic(); render();
        } });
        card.appendChild(el('div', { class: 'row', style: 'gap:6px' }, [
          el('span', { class: 'muted small', text: `Node #${idx + 1}` }),
          kindSel,
          el('div', { class: 'grow' }),
          removeBtn,
        ]));
        card.appendChild(labelInput);
        card.appendChild(el('label', { text: 'Why this, now' }));
        card.appendChild(motInput);
        card.appendChild(el('label', { text: 'The content' }));
        card.appendChild(estInput);
        card.appendChild(el('label', { text: 'How it connects' }));
        card.appendChild(connInput);
        nodeList.appendChild(card);
      });
      // Edge editor
      const edgeList = el('div', { style: 'margin-top:10px' });
      edgeList.appendChild(el('h3', { text: 'Edges' }));
      if (plan.nodes.length < 2) {
        edgeList.appendChild(el('p', { class: 'muted small', text: 'Add at least 2 nodes before connecting them.' }));
      } else {
        const eList = el('ul', { class: 'list' });
        plan.edges.forEach((e, i) => {
          const fromSel = el('select', {});
          const toSel = el('select', {});
          for (const n of plan.nodes) {
            const of = el('option', { value: n.id, text: n.label || n.id });
            const ot = el('option', { value: n.id, text: n.label || n.id });
            if (n.id === e.from) of.setAttribute('selected', 'selected');
            if (n.id === e.to) ot.setAttribute('selected', 'selected');
            fromSel.appendChild(of); toSel.appendChild(ot);
          }
          fromSel.addEventListener('change', () => { e.from = fromSel.value; plan.mermaid = buildMermaidFromGraph(plan); saveCurrentTopic(); });
          toSel.addEventListener('change', () => { e.to = toSel.value; plan.mermaid = buildMermaidFromGraph(plan); saveCurrentTopic(); });
          eList.appendChild(el('li', {}, [
            el('span', { class: 'muted small', text: 'from' }),
            fromSel,
            el('span', { class: 'muted small', text: 'to' }),
            toSel,
            el('div', { class: 'grow' }),
            el('button', { class: 'btn ghost', text: 'Remove', onclick: () => {
              plan.edges.splice(i, 1);
              plan.mermaid = buildMermaidFromGraph(plan);
              saveCurrentTopic(); render();
            } }),
          ]));
        });
        edgeList.appendChild(eList);
        const addEdge = el('button', { class: 'btn', text: '+ add edge', onclick: () => {
          if (plan.nodes.length < 2) return;
          plan.edges.push({ from: plan.nodes[0].id, to: plan.nodes[1].id });
          plan.mermaid = buildMermaidFromGraph(plan);
          saveCurrentTopic(); render();
        } });
        edgeList.appendChild(addEdge);
      }
      nodeList.appendChild(edgeList);
    };
    renderNodeList();
    editor.appendChild(nodeList);

    // Add node
    editor.appendChild(el('div', { class: 'row', style: 'margin-top:10px; gap:6px' }, [
      el('input', { type: 'text', id: 'newNodeLabel', placeholder: 'new node label' }),
      el('button', { class: 'btn', text: '+ add node', onclick: () => {
        const inp = document.getElementById('newNodeLabel');
        const label = (inp?.value || '').trim();
        if (!label) return;
        const id = 'n' + (plan.nodes.length + 1) + '_' + Math.random().toString(36).slice(2, 6);
        plan.nodes.push({
          id, label, kind: 'derived', status: 'pending',
          motivation: '', establishment: '', connection: '',
        });
        plan.mermaid = buildMermaidFromGraph(plan);
        saveCurrentTopic(); render();
      } }),
    ]));

    root.appendChild(editor);
  }

  if (!plan.approved) {
    root.appendChild(el('div', { class: 'panel' }, [
      el('h2', { text: 'Approve & teach' }),
      el('p', { class: 'muted small', text: 'This is your checkpoint. Wrong roots corrupt everything built on top of them. If a node doesn\'t feel right, regenerate. Once you approve, teaching begins from the roots downward.' }),
      el('div', { class: 'row' }, [
        el('button', { class: 'btn', onclick: () => {
          if (!planIsAcyclic(plan)) {
            return toast('This plan has a dependency cycle (a node depends on itself or on another node that circles back). Remove the bad edge in the editor above — teaching can\'t start until every node is reachable from a root.', 'error', 8000);
          }
          plan.approved = true; saveCurrentTopic(); go({ name: 'teach', id: t.id });
        } }, ['Approve & start teaching →']),
      ]),
    ]));
  } else {
    root.appendChild(el('div', { class: 'panel' }, [
      el('div', { class: 'row between' }, [
        el('div', { class: 'pill ok', text: 'Approved' }),
        el('button', { class: 'btn primary', onclick: () => go({ name: 'teach', id: t.id }) }, ['Open teaching view →']),
      ]),
    ]));
  }

  // Render mermaid after the DOM is in place
  setTimeout(() => renderMermaidIn(root), 0);
}

