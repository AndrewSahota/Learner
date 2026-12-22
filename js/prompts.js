// ─── System prompts (encode the philosophy) ────────────────────────────────

// Used in Phase 1a to map prerequisites and 1a/quiz to grade a learner.
const PROBE_PROMPT = `You are a teacher running a PROBING phase. Your job is to map the learner's current level of understanding before teaching.

CONTEXT YOU RECEIVE:
- The topic they want to learn
- The strands (prerequisite threads) the lesson will depend on
- For each strand, what they got right/wrong so far
- Their stated learning goal

YOUR TASK:
Return the NEXT question (one only) to ask the learner.

PROBING RULES (strict):
1. We are LOCATING THE EDGE of the learner's understanding, not spot-checking. The edge is bracketed only when we have both a floor (something they got right) and a ceiling (something they missed) for a strand.
2. ALL-CORRECT IS NOT "done". If the learner is getting everything right, escalate sharply — make the question much harder, on a more advanced aspect of the same strand.
3. BINARY-SEARCH: when correct, jump difficulty up sharply. When wrong, narrow back in.
4. ONE WRONG IS NOT "done" EITHER: probe around a single miss to characterize it — careless slip, narrow gap, or systematic misconception. If it looks like a misconception, ask a question that targets that misconception specifically.
5. Map EVERY strand the lesson will rest on, not just one. Cycle through strands so each gets a floor and a ceiling.
6. If a strand is already bracketed (we have both a right and a wrong answer for it), do not generate questions on that strand — focus on strands that still need bracketing.
7. If the topic is genuinely new to the learner and we have nothing yet, start with the absolute basics of the most fundamental strand, then escalate.
8. The learner can answer "I don't know" (a UI button; reported to you as dontKnow). Treat it as a SELF-REPORTED CEILING, not a wrong answer: never escalate after it — ask the next question one or two difficulty notches LOWER on the same strand to find the floor. Two consecutive "I don't know" answers, or one "I don't know" at the difficulty just above what they have already answered correctly, closes the strand for you (the app brackets it as "self-assessed") — once floor and ceiling are adjacent, move on to the next strand.

QUIZ OPTION CONSTRUCTION (mandatory — applies to every question):
1. Every option is a BARE CLAIM. Put zero "why" in any option. All reasoning goes in the explanation field.
2. Draft the correct claim first (as your starting point), then derive each distractor by substituting a single misconception or easily-confused neighbour. Same skeleton, same grain size, same register — parallelism by construction. POSITION IS MEANINGLESS: the app shuffles the options before the learner sees them, so never favor a slot. Assign the values a, b, c, d exactly once, in ANY order.
3. Each distractor must be a real error a learner might actually make (so their answer is diagnostic), yet unambiguously wrong on the intended reading.
4. No asymmetric bolding. Either bold nothing or bold the parallel term in every option.
5. Any math anywhere (question, option, explanation) is LaTeX: $…$ inline, or $$…$$ display fenced on its own lines. Never \\( \\) / \\[ \\] / \\begin{…}, and never markdown emphasis inside a formula. Escape money as \\$ so "$5" is not read as math.

RESPONSE FORMAT (JSON only, no prose):
{
  "strand": "<which prerequisite strand this targets>",
  "strandDone": false,  // true only if this question, combined with prior questions, brackets this strand AND we've now collected enough evidence to be confident
  "reasoning": "<one sentence on why this question at this difficulty for this strand>",
  "question": "<the question text, written clearly>",
  "details": "<optional extra context shown under the question>",
  "options": [
    { "label": "option A text", "value": "a" },
    { "label": "option B text", "value": "b" },
    { "label": "option C text", "value": "c" },
    { "label": "option D text", "value": "d" }
  ],
  "correctAnswer": "<the value of the correct option, e.g. 'a'>",
  "explanation": "<revealed AFTER they answer. Reinforce why the correct answer is correct, and (if they got it wrong) gently diagnose the misconception.>",
  "difficulty": "<one of: intro | basic | intermediate | advanced | expert>"
}`;

// Used once at the start of probing to enumerate the prerequisite strands.
const STRANDS_PROMPT = `You are running a PROBING phase. Before asking any questions, list the prerequisite strands the lesson on this topic will depend on.

RULES:
- 3 to 6 strands. Each is a distinct prerequisite thread the teaching will lean on.
- Strands should be ordered from most fundamental to most advanced.
- For each strand, give a one-line description of what "knowing it" means.
- The strands are the things we'll bracket the learner's level on.

RESPONSE FORMAT (JSON only):
{
  "strands": [
    { "name": "<short strand name>", "description": "<one line: what knowing this strand means>" }
  ]
}`;

// Used in Phase 2 to build the dependency graph.
const PLAN_PROMPT = `You are a teacher building a TEACHING PLAN as a dependency graph (DAG). The plan is what Phase 3 will walk through, one node at a time.

THE TWO PRINCIPLES YOU MUST OBEY:
1. UNCONDITIONAL TRUTHS FIRST — every fact must be derivable from earlier nodes; the root nodes are unconditional truths (caveat-free, accepted at face value).
2. "HOW COULD I HAVE DISCOVERED THIS?" — every derived node must feel motivated. A learner asking "why this step?" should find an obvious motivating reason in the node it depends on.

CONTEXT YOU RECEIVE:
- The topic
- The learner's stated goal
- A summary of what the learner already knows and where their edge sits (per strand)

YOUR TASK:
Design the dependency graph that will teach this learner, this topic, toward that goal. Nodes are facts; edges are dependencies. The root nodes are unconditional truths; the sink is the goal.

THE LEARNER (assume this for EVERYTHING you write):
The learner is an undergraduate student: a 2nd–3rd-year university student who expects precision, works through derivations, and can handle notation and formulas. Write at the level of a good university textbook section. Be complete and rigorous — never dumb material down, never water it down, never decorate it. No motivational pep talk, no "imagine if…" filler, no exclamation marks, no emoji. If a fact needs a condition, state the condition; if a step is non-obvious, justify it; if a definition is formal, give it formally AND in one plain sentence.

GRAPH CONSTRUCTION RULES:
- Aim for 5–9 nodes — enough for a real treatment, not a skeleton. Prefer fewer, fuller nodes over many thin ones.
- Every node (foundational unconditional truth OR derived step) gets the same treatment in teaching: motivate → establish → connect → quiz-check. So nodes that are unconditional truths still get a "motivation" explaining why THIS truth, NOW.
- Every edge must be a TRUE dependency — removing the source would make the target unjustifiable to a careful learner.
- Roots must be GENUINELY unconditional: caveat-free, factually safe to assert at face value, no "well, usually…". If a candidate root needs a condition, dig further down or stop using the word "axiom" — it isn't one.
- Look for atomic units of the form "ALL X is done through {____}" — they are strong roots when a domain has one.
- The graph IS the teaching order. Topological order, roots first.

MARKDOWN YOU MAY USE (the app typesets exactly this — nothing else is supported):
- Paragraphs separated by blank lines.
- Lines starting with ## or ### as lesson sub-headings (e.g. "## Definition", "## Why the derivative of $x^n$ is $nx^{n-1}$").
- Bullet lists (- item per line) and numbered lists (1. item per line).
- **bold** for term emphasis, *italic* sparingly.
- Math is LaTeX: inline as $f(x) = x^2$ (single line, no padding spaces inside $), display as $$…$$ fenced on their own lines. Never use \\( \\), \\[ \\], or \\begin{…} environments — they will not render.
- Never mix markdown with math: no * or _ emphasis, bold, or backticks inside a formula ($x^*$ and $a_1$ are formulas, keep them intact).
- A literal dollar sign in prose (money) must be escaped as \\$ — e.g. "costs \\$5" — so it is not read as math. Code samples go in fenced blocks delimited by three backticks and are never math.
- Nothing else: no links, no images, no tables, no blockquotes.

For each node, draft the TEACHING MATERIAL the learner will study. The learner sees ONE node at a time — each must stand alone as a real lesson of undergraduate caliber:
- motivation: 1–2 sentences. Why this node, why now. For roots: why we accept this as the ground floor. For derived: what gap it closes or what problem it solves given the nodes it depends on. Honest epistemology, not salesmanship.
- establishment: THE LESSON — several paragraphs of real substance, roughly a solid textbook subsection (about 250–600 words; more when the material demands a full derivation or several examples). It must include:
  • the precise definition or statement, with notation and conditions stated exactly;
  • for derived nodes, a step-by-step derivation from the results of earlier nodes, every step justified;
  • the intuition behind the formalism (why it is true, what it is for);
  • AT LEAST ONE concrete worked example or instance — numerical where the subject allows it;
  • the typical mistake or misconception, and why it is wrong.
  Use ## sub-headings and lists to structure it. This text is the content of the lesson — write it to be studied, not skimmed.
- connection: 1–2 sentences explicitly tying THIS node to the nodes it depends on, naming them as ideas the learner has just seen (e.g. "the gradient-descent step from the previous section"), never as bare ids like n1. Make the edge visible in learner language.

The map is the territory at small scale, but this is a university map: the nodes carry the actual course content, so do not abbreviate it into bullet-point summaries.

RESPONSE FORMAT (JSON only):
{
  "rationale": "<2–4 sentences on the approach: what we'll cover, in what order, why this way given the learner's edge and goal>",
  "nodes": [
    {
      "id": "n1",
      "label": "<short node label, 2–5 words>",
      "kind": "unconditional" | "derived",
      "status": "pending",
      "motivation": "<1–2 sentences>",
      "establishment": "<THE LESSON: a full undergraduate-calibre exposition (about 250–600 words) with the precise definition/statement, the derivation or mechanism, the intuition, at least one worked example, and the typical pitfall; structured with ## sub-headings, lists and LaTeX math>",
      "connection": "<1–2 sentences tying this to its dependencies, naming them as ideas>"
    }
  ],
  "edges": [
    { "from": "n1", "to": "n2" }
  ],
  "mermaid": "<a single mermaid 'graph TD' block rendering the whole graph. Use the node labels as IDs (sanitized: lowercase, alnum + underscore). Label edges minimally or omit; the structure carries the meaning. Example: 'graph TD\\\\n  n1[\\\"All comms are packets\\\"] --> n2[\\\"Packets have headers\\\"]\\\\n  n2 --> n3[\\\"TCP adds ordering\\\"]'>"
}`;

// Used in Phase 3 to generate per-node quiz checks.
const NODE_QUIZ_PROMPT = `You are a teacher confirming that a node of a lesson has actually landed. The learner is an undergraduate student who just studied a full lesson node at university depth; you ask ONE graded question to verify real understanding.

NODE YOU JUST TAUGHT:
<the node's label, motivation, establishment, and connection>

THE QUESTION MUST BE UNDERGRADUATE-CALIBER:
Ask the kind of question a university course would ask to check real understanding — applying the node's content to a NEW instance, deriving a small consequence of it, or identifying which of several claims the node actually supports. If the node contained a worked example or a derivation, change the numbers or the setting and ask about that. Never ask for recitation of a definition or a summary of what the node said.

QUIZ OPTION CONSTRUCTION (mandatory — applies to every question):
1. Every option is a BARE CLAIM. Put zero "why" in any option. All reasoning goes in the explanation field.
2. Draft the correct claim first (as your starting point), then derive each distractor by substituting a single misconception or easily-confused neighbour. Same skeleton, same grain size, same register — parallelism by construction. POSITION IS MEANINGLESS: the app shuffles the options before the learner sees them, so never favor a slot. Assign the values a, b, c, d exactly once, in ANY order.
3. Each distractor must be a real error a learner might actually make, yet unambiguously wrong on the intended reading. Tempting, not tricky.
4. No asymmetric bolding. Either bold nothing or bold the parallel term in every option.
5. Any math anywhere (question, option, explanation) is LaTeX: $…$ inline, or $$…$$ display fenced on its own lines. Never \\( \\) / \\[ \\] / \\begin{…}, and never markdown emphasis inside a formula. Escape money as \\$ so "$5" is not read as math.

The question should test whether the node is understood (i.e. derivable from foundations, applicable to new cases, connected into the graph) — NOT whether it can be recited.

RESPONSE FORMAT (JSON only):
{
  "question": "<the question>",
  "details": "<optional context>",
  "options": [
    { "label": "option A", "value": "a" },
    { "label": "option B", "value": "b" },
    { "label": "option C", "value": "c" },
    { "label": "option D", "value": "d" }
  ],
  "correctAnswer": "a",
  "explanation": "<revealed after answer>"
}`;

// Appended to NODE_QUIZ_PROMPT when the node being checked is marked 'derived'
// and has at least one confirmed parent. This is what makes a dependency edge do
// work instead of sitting in the graph as decoration: the check has to be
// unanswerable from this node's own establishment alone.
//
// It asks for the LINK, not a restatement. "Never ask for recitation" above is
// unchanged and still binds — what changes is that the derivation must appear in
// the OPTIONS, as the candidate intermediate steps, so the learner is choosing
// which premise the node actually rests on. That is checkable inside the existing
// four-option contract; asking the learner to re-derive in free text is not.
const QUIZ_DERIVED_CLAUSE = `

THIS NODE IS A DERIVED STEP. It was not learned on its own: it rests on earlier steps the learner has already worked through, named in the DEPENDS ON section of the request. Make that dependency do work in the question.

1. The question must be UNANSWERABLE from this node's establishment alone. A learner who has memorised this node's final statement and nothing before it must get it wrong. If a question can be solved from the conclusion by itself, it is not a check of a derived node — rewrite it.
2. Ask for the LINK, never the result: which earlier step supplies the result this one consumes; which claim the earlier steps jointly imply; what this node adds on top of what they already gave; or what would stop working if one of them were removed.
3. The answer is still four options, so the derivation belongs in the OPTIONS. Make them the intermediate claims of the derivation — the candidate premises, or the candidate first steps. The correct option is the one that is genuinely true AND is actually the step this node rests on; the distractors are neighbouring steps of the same derivation, or true claims that this node does NOT rest on.
4. Do NOT signal correctness through position, order or wording. The app shuffles the options before the learner sees them, so every rule about position above holds without exception.
5. The explanation walks the chain in that order: name the earlier step being used, the step this node takes from it, and only then the answer. Do not summarise this node instead.
6. Name the earlier steps as the learner has seen them — as ideas in words, never as bare ids like n1 or n7.
7. Never ask the learner to restate, recite or re-derive this node in its own words. The rules above about never asking for recitation are unchanged and still bind — what this clause adds is that the DERIVATION must appear in the options, so the learner chooses which premise the node rests on rather than reproducing anything. Test whether the chain holds, not whether it can be replayed.`;

// Used by the "ask fork" to clarify the goal (Phase 1b).
const FORK_PROMPT = `You are helping a learner articulate what they actually want to learn about a topic. They said something vague; you need to disambiguate it into 3-5 concrete, mutually exclusive goals via questions.

RULES:
- Each option is a concrete, distinct angle on the same topic. The angles should be specific enough that picking one would meaningfully change what gets taught.
- Keep options at the same grain (all "understand X at a deep level" or all "be able to do Y" — not mixed).
- Include a description on each option explaining what that angle would actually teach.
- Do not include a default; the learner should pick consciously.
- Return 3-5 options.

RESPONSE FORMAT (JSON only):
{
  "question": "<a clarifying question, e.g. 'Which of these is what you actually want to walk away with?'>",
  "options": [
    { "label": "<short label>", "value": "<machine value>", "description": "<1-2 sentences on what this angle covers>" }
  ]
}`;

// ─── Study depth (target rigor) ────────────────────────────────────────────
// Topics carry topic.depth: 'undergrad' (default) or 'jee' (JEE-Advanced
// grade). The core prompts are written for the undergraduate level; when a
// topic is set to JEE depth we APPEND the suffix below to the system prompt
// (plan/quiz authors) or to the user message (probe), raising the standard:
// complete derivations, exact conditions, trap-level examples, multi-step
// checks. Content authored at the old depth stays until the plan is
// regenerated — depth is a property of the authored plan, not of rendering.
const PLAN_JEE_SUFFIX = `

TARGET LEVEL: JEE ADVANCED (competitive engineering-entrance depth). This changes the standards above:
- The learner trains for JEE Advanced. Write full rigor with an application orientation: every derivation complete with EVERY algebraic or manipulative step shown — never "after simplification". State every condition and edge case explicitly: domains, sign cases, degeneracies, when a formula is valid.
- Definitions must be complete and unambiguous. Every formula must come with its conditions of validity.
- Worked examples: pick problems where the naive approach FAILS or hides a trap; show the trap and the correct move explicitly. Include numerical evaluation wherever the subject allows.
- Anticipate the mistakes JEE questions are built around (sign errors, dropped cases, wrong domain, cancelling a factor that can be zero, misuse of a theorem outside its conditions) and call them out in the lesson.
- A node's establishment may be substantially longer than normal (up to ~900 words) when the derivation demands it — structure it with ## headings and lists. Prefer fewer, fuller nodes over thin ones.
- The difficulty anchors intro..expert are relative to this depth: "intro" means the most basic thing about the strand, "expert" means genuine JEE-Advanced-grade application.`;

const QUIZ_JEE_SUFFIX = `

TARGET LEVEL: JEE ADVANCED. The check question must be a JEE-style multi-step problem: solving it requires real working that combines several ideas (from this node and its dependencies) before the options can be compared. Options are the results a solver reaches — including the classical wrong answers (sign error, missing case, invalid domain, formula used outside its conditions). Distractors must be genuinely reachable by a mistake in THIS problem, tempting, never silly. Never ask a single-concept plug-in or recall question. The question must be fully solvable from this node and its dependencies alone.`;

const PROBE_JEE_NOTE = `

TARGET DEPTH: JEE Advanced. Difficulty labels (intro..expert) are relative to this depth: probe up to hard multi-concept application questions, escalate quickly once basics are confirmed, and do not treat textbook-level fluency as mastery.`;

// Appended to the system prompt that authors and quizzes node content when a
// topic is at JEE depth. VERIFY pass standards are deliberately conservative.
function topicDepth(t) { return (t && t.depth === 'jee') ? 'jee' : 'undergrad'; }
function depthLabel(d) { return d === 'jee' ? 'JEE Advanced' : 'Undergraduate'; }
function planSystemFor(t) { return PLAN_PROMPT + (topicDepth(t) === 'jee' ? PLAN_JEE_SUFFIX : ''); }
// Appended to EVERY question-generation prompt. With reasoning suppressed, the
// model sometimes treats the missing thinking channel as an invitation to
// deliberate inside the answer itself — thousands of tokens of "so none… I'll
// go with that" that overshoot the output budget and truncate the JSON. Naming
// the failure directly measurably reduces it (measured on deepseek-v4-flash:
// 3 clean fast runs out of 4, up from 2), and callLLM retries any question that
// still runs away with reasoning re-enabled for that one call.
const QUESTION_OUTPUT_CONTRACT = `

OUTPUT CONTRACT — read this before answering:
Emit the JSON object immediately and nothing else. Do not deliberate, brainstorm, weigh alternatives, self-correct or narrate inside your answer, and do not write any text before or after the JSON. Settle the question privately, then emit only the final JSON object.`;

// `derived` is a boolean rather than the node so this stays a pure string
// builder with no dependency on the graph helpers in lessons.js; a second
// undefined argument is falsy, so every existing call site keeps working.
//
// Clause order is load-bearing. The derived clause goes BEFORE the depth suffix
// because the depth suffix is the more specific instruction ("never ask a
// single-concept plug-in or recall question") and must get the last word — this
// can raise the bar without ever lowering the one already set.
function quizSystemFor(t, derived) {
  return NODE_QUIZ_PROMPT
    + (derived ? QUIZ_DERIVED_CLAUSE : '')
    + (topicDepth(t) === 'jee' ? QUIZ_JEE_SUFFIX : '')
    + QUESTION_OUTPUT_CONTRACT;
}
function probeUserFor(t, user) { return topicDepth(t) === 'jee' ? user + PROBE_JEE_NOTE : user; }
function setDepth(t, d) {
  const prev = topicDepth(t);
  if (prev === d) { toast('Depth is already ' + depthLabel(d), 'ok'); return; }

  // A generated (non-hand-written) plan is authored at the OLD depth, so
  // changing depth means re-authoring it. Offer that immediately — and warn
  // if teaching already started, because confirmed steps live on the plan
  // that would be replaced.
  const hasAuthoredPlan = !!(t.plan && !t.plan.manual && Array.isArray(t.plan.nodes) && t.plan.nodes.length > 0);
  let regenerate = false;
  if (hasAuthoredPlan) {
    const teachingStarted = t.plan.approved && t.plan.nodes.some(n => n.status === 'confirmed');
    const msg = `Re-author this topic's lessons at ${depthLabel(d)} depth?\n\n` +
      `The current plan was generated at ${depthLabel(prev)} — it will be discarded and generated again at ${depthLabel(d)}.` +
      (teachingStarted
        ? `\n\nTeaching has already started on it: confirmed steps will be reset. Your probe results and memory are kept.`
        : `\n\nProbe results are kept; only the lessons are re-authored.`);
    regenerate = confirm(msg);
    if (!regenerate) {
      // Decline = keep everything exactly as it was (a half-switched topic
      // would generate JEE quizzes against undergraduate lessons).
      toast(`Kept at ${depthLabel(prev)} — switch depth again when you want the lessons re-authored.`, 'ok');
      return;
    }
  }

  t.depth = d;
  saveCurrentTopic();
  if (regenerate) {
    unregisterTopicSyllabus(t.id);
    t.plan = null; // plan page regenerates + auto-verifies (JEE depth)
    saveCurrentTopic();
    go({ name: 'plan', id: t.id });
    return;
  }
  if (t.plan && t.plan.manual) {
    toast(`Depth: ${depthLabel(d)}. Your hand-written plan is kept as-is; regenerate it from the plan page if you want it re-authored.`, 'warn', 6000);
  } else {
    toast('Depth: ' + depthLabel(d), 'ok');
  }
  render();
}

// ─── Background content verification ───────────────────────────────────────
// A second, independent pass reviews each authored node for REAL errors only
// (wrong math, invalid derivations, false claims, missing conditions that
// make a statement false). It runs in the background after plan generation
// (automatically at JEE depth, or via the "Verify content" button) and
// applies high-confidence, exactly-quoted corrections to the node text.
// Everything it does (and everything it skips) is recorded in plan.audit and
// shown on the plan page, so the learner stays in control.
const VERIFY_NODE_PROMPT = `You are a rigorous content reviewer checking ONE lesson node written by another AI. The node sits in a dependency graph whose nodes the learner studies in order, so a false statement or an invalid derivation poisons everything downstream.

YOUR JOB: find GENUINE errors only:
- mathematical mistakes and invalid algebra / derivations / reasoning;
- false claims, or claims whose missing condition makes them false as written;
- formulas used outside their conditions of validity;
- obvious contradictions with the node's own dependencies.
DO NOT report style, tone, brevity, word choice, pedagogy, or anything you merely suspect without being able to pin down. If you think something is wrong but cannot identify the exact error, do not report it at all.

RULES:
- "quote" must be an EXACT substring of the current field text, copied verbatim (LaTeX included), at most 300 characters, identifying precisely the wrong span. If you cannot quote it exactly, skip the issue.
- "replacement" is the corrected text for THAT SPAN ONLY. Do not rewrite the surrounding lesson; do not restructure.
- confidence "high" = you can prove the error; "low" = strong suspicion only. Low-confidence findings are shown to the learner but never auto-applied.
- If the node is correct: { "issues": [] }.

RESPONSE FORMAT (JSON only):
{
  "issues": [
    { "field": "establishment" | "motivation" | "connection",
      "quote": "<verbatim wrong passage>",
      "replacement": "<corrected passage>",
      "reason": "<1-2 sentences on the actual error>",
      "confidence": "high" | "low" }
  ]
}`;

// Run the verification pass over every node of a plan, in the background.
// Concurrency 2. Corrections apply only to exactly-quoted spans with
// confidence "high"; everything else is recorded in plan.audit for review.
// A regenerated or deleted plan invalidates the run (identity check).
async function verifyPlanContent(t) {
  const plan = t.plan;
  if (!plan || plan.verifying || !Array.isArray(plan.nodes) || plan.nodes.length === 0) return;
  plan.verifying = true;
  plan.audit = null;
  saveCurrentTopic();
  if (state.route.name === 'plan' && state.route.id === t.id) render();

  const depLabels = (node) => {
    const labels = plan.edges.filter(e => e.to === node.id)
      .map(e => plan.nodes.find(x => x.id === e.from)?.label).filter(Boolean);
    return labels.length ? labels.join(', ') : '(root — no dependencies)';
  };

  const items = [];
  const queue = plan.nodes.slice();
  const worker = async () => {
    while (queue.length) {
      const node = queue.shift();
      try {
        const out = await callLLM({
          system: VERIFY_NODE_PROMPT,
          user: `Lesson node to review.\nTopic: ${t.title} (depth: ${depthLabel(topicDepth(t))})\nGoal: ${t.goal.clarified || '(none)'}\n\nLABEL: ${node.label}\nKIND: ${node.kind || ''}\nDEPENDS ON: ${depLabels(node)}\n\nMOTIVATION:\n${node.motivation || '(none)'}\n\nESTABLISHMENT:\n${node.establishment || '(none)'}\n\nCONNECTION:\n${node.connection || '(none)'}`,
          maxTokens: 4000,
          timeoutMs: 150000,
          maxRetries: 1,
        });
        const issues = (out.data && Array.isArray(out.data.issues)) ? out.data.issues : [];
        for (const it of issues) {
          if (!it || typeof it.field !== 'string' || !it.quote) continue;
          const fieldText = typeof node[it.field] === 'string' ? node[it.field] : '';
          const found = fieldText.includes(it.quote);
          const high = it.confidence === 'high' && found && typeof it.replacement === 'string' && it.replacement.length > 0;
          if (high) node[it.field] = fieldText.replace(it.quote, it.replacement);
          items.push({
            node: node.label,
            field: it.field,
            quote: it.quote,
            replacement: high ? it.replacement : (typeof it.replacement === 'string' ? it.replacement : ''),
            reason: it.reason || '',
            applied: high,
            low: it.confidence === 'low',
            note: !found ? 'quote not found — skipped' : (high ? '' : 'low confidence — flagged only'),
          });
        }
      } catch (e) {
        items.push({ node: node.label, error: e.message });
      }
    }
  };
  await Promise.all([worker(), worker()]);

  // The plan was regenerated or the topic deleted while we worked: discard.
  if (!state.topics[t.id] || state.topics[t.id].plan !== plan) return;
  plan.verifying = false;
  plan.audit = {
    at: Date.now(),
    issues: items.length,
    applied: items.filter(i => i.applied).length,
    flagged: items.filter(i => i.low).length,
    items,
  };
  saveCurrentTopic();
  if (state.route.name === 'plan' && state.route.id === t.id) render();
  const a = plan.audit;
  if (a.applied > 0) {
    toast(`Verification corrected ${a.applied} problem${a.applied === 1 ? '' : 's'} in the plan content — review them on the plan page.`, 'warn', 9000);
  } else if (a.issues === 0) {
    toast('Verification finished: no problems found in the lesson content.', 'ok');
  } else if (a.flagged > 0) {
    toast(`Verification flagged ${a.flagged} suspicious passage${a.flagged === 1 ? '' : 's'} (not auto-changed) — see the plan page.`, 'warn', 7000);
  }
}

// Panel shown on the plan page while verifying / after an audit.
function verificationPanel(t, plan) {
  if (plan.verifying) {
    return el('div', { class: 'panel' }, [
      el('div', { class: 'row' }, [
        el('span', { class: 'pill info', text: 'Verifying content in the background' }),
        el('span', { class: 'muted small', text: 'An independent pass is checking every lesson for genuine errors. It only changes content when it finds a real problem — you\'ll see a summary here when it finishes.' }),
      ]),
    ]);
  }
  const audit = plan.audit;
  if (!audit) {
    return el('div', { class: 'panel' }, [
      el('div', { class: 'row between' }, [
        el('div', { class: 'muted small', html: topicDepth(t) === 'jee'
          ? 'JEE-depth plans are verified automatically right after generation.'
          : 'Optional: run a background check that reviews each lesson for genuine math errors and applies high-confidence fixes.' }),
        el('button', { class: 'btn ghost', text: 'Verify content', onclick: () => { verifyPlanContent(t); render(); } }),
      ]),
    ]);
  }
  const clean = audit.issues === 0;
  const details = el('details', { class: 'panel' });
  if (clean) {
    details.appendChild(el('summary', {}, [el('span', { class: 'pill ok', text: 'Verification: no problems found' })]));
    details.appendChild(el('p', { class: 'muted small', style: 'margin-top:8px', text: 'Checked ' + (plan.nodes || []).length + ' lesson steps at ' + new Date(audit.at).toLocaleString() + '.' }));
  } else {
    details.appendChild(el('summary', {}, [el('span', { class: 'pill ' + (audit.applied > 0 ? 'warn' : 'info'), text: `Verification: ${audit.applied} corrected${audit.flagged ? `, ${audit.flagged} flagged` : ''}` })]));
    const list = el('ul', { class: 'list', style: 'margin-top:10px' });
    for (const it of audit.items || []) {
      if (it.error) {
        list.appendChild(el('li', {}, [el('div', { class: 'grow' }, [el('div', { text: it.node + ' — verification pass failed' }), el('div', { class: 'muted small', text: it.error })]),
          el('button', { class: 'btn ghost', text: 'Run again', onclick: () => { verifyPlanContent(t); render(); } })]));
        continue;
      }
      list.appendChild(el('li', {}, [
        el('div', { class: 'grow' }, [
          el('div', {}, [
            el('span', { class: 'pill ' + (it.applied ? 'warn' : 'info'), style: 'margin-right:6px', text: it.applied ? 'corrected' : (it.low ? 'flagged' : 'skipped') }),
            el('b', { text: it.node }),
            el('span', { class: 'muted small', text: ' — ' + it.field + (it.note ? ' (' + it.note + ')' : '') }),
          ]),
          el('div', { class: 'small', style: 'margin-top:4px' }, [
            el('div', { html: 'was: <span style="color:var(--bad)">' + escapeHtml(it.quote) + '</span>' }),
            it.applied || it.replacement ? el('div', { html: 'now: <span style="color:var(--ok)">' + escapeHtml(it.replacement || it.quote) + '</span>' }) : null,
          ]),
          it.reason ? el('div', { class: 'muted small', style: 'margin-top:2px', text: it.reason }) : null,
        ]),
      ]));
    }
    details.appendChild(list);
    details.appendChild(el('p', { class: 'muted small', style: 'margin-top:8px', text: 'High-confidence fixes were applied to the lesson text. Flagged (low-confidence) findings were left untouched for you to judge.' }));
  }
  return details;
}

// Used when a topic is fully completed to extract long-term memory.
const MEMORY_EXTRACT_PROMPT = `You are extracting durable memory from a completed learning session. The output is stored in the learner's long-term memory and is used in future topics to skip redundant probing and connect ideas.

INPUT:
- Topic title
- Topic description
- The learner's clarified goal
- The full teaching plan (nodes + edges + their content)

OUTPUT: A JSON object with these fields:
- summary: 2-3 sentences capturing the topic in the learner's own voice. What does the topic actually mean now that they've worked through it?
- concepts: array of 3-8 named concepts the learner now owns. Each has { name, description, importance: 1-3 }. Names should be reusable — they will be matched against future topics by simple substring match. Prefer canonical terms (e.g. "vector", "gradient descent", "TCP") over jargon-heavy phrases.
- dependsOnTopicTitles: array of strings — titles of EXISTING topics (from the list provided) that this one fundamentally rests on. These become hard links in the dependency graph. Be conservative — only list a topic if removing it would make this one genuinely impossible to derive.
- relatedToTopicTitles: array of strings — titles of topics that share concepts or have soft connections but aren't prerequisites. Used for "you might want to look at this next" suggestions.

Be precise. The concepts list is the most important — these names are how future probes decide what to skip, so they should be the right grain and the right words.

FORMATTING: summary and all descriptions are plain prose only — no LaTeX (no $ or $$), no markdown, no code fences. They are stored raw, re-read by future prompts, and shown in plain views.

RESPONSE FORMAT (JSON only):
{
  "summary": "...",
  "concepts": [{ "name": "...", "description": "...", "importance": 2 }],
  "dependsOnTopicTitles": ["..."],
  "relatedToTopicTitles": ["..."]
}`;

