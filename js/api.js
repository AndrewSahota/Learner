// ─── API layer (OpenAI-compatible) ─────────────────────────────────────────
//
// Speaks plain OpenAI-compatible POST {baseUrl}/chat/completions, so it works
// with OpenAI, DeepSeek, OpenRouter, Ollama, or any other compatible provider
// — nothing here assumes a particular one. If the base URL points at
// OpenRouter we also send its two recommended headers (HTTP-Referer,
// X-Title); they're never required by the other providers. JSON mode
// (response_format) is tried first; if the provider rejects it or garbles
// the output, we retry without it and salvage the JSON from the reply
// (code fences / embedded objects — see salvageJson below).
//
// ─── LLM call with auto-retry, slow indicator, and hard timeout ───────────
// Returns { data, text, attempts } so the caller can show diagnostics.
// On JSON-mode failure, retries up to `maxRetries` with a stricter prompt
// (re-pastes the schema and demands strict JSON).
//
// salvageJson: models regularly wrap the JSON payload in prose ("Sure — here
// it is: …"), code fences with or without a json tag, or several objects
// (reasoning first, payload last), and some providers return
// `message.content` as an ARRAY of text parts — this recovers from all of it.
function salvageJson(text) {
  if (typeof text !== 'string') text = String(text);
  const tryParse = (s) => {
    if (typeof s !== 'string' || !s.trim()) return undefined;
    let v;
    try { v = JSON.parse(s.trim()); } catch {
      // Tolerant fallback: models sometimes leave a trailing comma after the
      // last property (…"difficulty": "basic",}). Recovery-only; never used
      // when the strict parse succeeds.
      try { v = JSON.parse(s.trim().replace(/,\s*([}\]])/g, '$1')); } catch { return undefined; }
    }
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return undefined;
    if (Object.keys(v).length === 0) return undefined; // {} is never a real payload here
    return v;
  };

  // 1. Direct parse — what response_format json mode should produce.
  const direct = tryParse(text);
  if (direct !== undefined) return direct;

  // 2. Any ``` fenced block, regardless of the language tag.
  const fenceRe = /```[^\n`]*\n?([\s\S]*?)```/g;
  let m;
  while ((m = fenceRe.exec(text))) {
    const got = tryParse(m[1]);
    if (got !== undefined) return got;
  }

  // 3. Balanced-brace regions. A naive "first { to last }" slice breaks when
  //    prose before/after/between JSON objects also contains braces, so try
  //    each self-contained object. The model's final object is usually the
  //    real answer, so iterate from the last closed region backwards.
  const regions = [];
  const opens = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') opens.push(i);
    else if (ch === '}' && opens.length) regions.push([opens.pop(), i]);
  }
  for (let i = regions.length - 1; i >= 0; i--) {
    const got = tryParse(text.slice(regions[i][0], regions[i][1] + 1));
    if (got !== undefined) return got;
  }
  return undefined;
}

// ─── Reasoning policy ──────────────────────────────────────────────────────
// DeepSeek exposes a thinking-mode toggle — {"thinking": {"type": "enabled" |
// "disabled"}} — and an effort dial, {"reasoning_effort": "low" | "high" |
// "max"}. Thinking is ON by default at effort "high", and every reasoning
// token is emitted BEFORE the first answer token.
//
// The policy is split by what the call is FOR, because the two are not alike:
//
//   AUTHORING — the plan, the lessons you actually study from, the
//   verification of that content, syllabus mapping, memory extraction. These
//   ALWAYS reason. They run once per topic, their output IS the material, and
//   nothing in Settings can turn their reasoning off. They are also the calls
//   this file deliberately does not touch: authoring sends NO thinking fields,
//   so the request is exactly what it was before the toggle existed and the
//   provider default (thinking on, effort high) applies untouched. There is
//   no code path by which a question-speed setting can degrade a lesson.
//
//   QUESTION — probe questions and the per-step check quizzes. These are
//   repetitive and latency-sensitive, and each one is a single small JSON
//   object, so reasoning here is the learner's choice. Turning it off also
//   re-enables `temperature`, which thinking mode silently ignores.
//
// Only providers known to accept these fields ever receive them: an unexpected
// field is a 400 on most OpenAI-compatible servers.
function thinkingSupported() {
  const url = ((settings.endpoint && settings.endpoint.trim()) || settings.baseUrl || '').toLowerCase();
  const model = String(settings.model || '').toLowerCase();
  return /deepseek/.test(url) || /deepseek/.test(model);
}

// Thinking fields for one call, or null to send none.
//   'question'            → whatever Settings says about question reasoning
//   anything else / unset → null: authored content keeps the provider default
//                           (thinking on, effort high) and is never downgraded
function resolveThinkingFields(purpose) {
  if (!thinkingSupported()) return null;
  if (purpose !== 'question') return null;
  const mode = settings.quizThinking || 'off';
  if (mode === 'high') return { thinking: { type: 'enabled' }, reasoning_effort: 'high' };
  if (mode === 'low') return { thinking: { type: 'enabled' }, reasoning_effort: 'low' };
  return { thinking: { type: 'disabled' } };
}

// Set once a provider has rejected the thinking fields with a 400. The toggle
// is a latency optimization, never a requirement, so a provider that does not
// know it simply stops receiving it for the rest of the session.
let thinkingRejected = false;

// Strict parse of the WHOLE reply: no fence digging, no region scanning. Used
// when the provider reports the reply was cut off, where any object found
// inside it is a fragment rather than the payload.
function parseWhole(text) {
  try {
    const v = JSON.parse(String(text).trim());
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return undefined;
    return Object.keys(v).length ? v : undefined;
  } catch {
    return undefined;
  }
}

async function callLLM({
  system, user,
  temperature = 0.4,
  jsonMode = true,
  maxTokens = 1800,
  maxRetries = 2,
  timeoutMs = 90000,
  onSlow,
  // What this call is FOR: 'question' (probe questions and check quizzes — the
  // only calls whose reasoning is configurable) or 'authoring' (everything
  // else, which always reasons in full). Defaults to 'authoring', so a call
  // site that says nothing can never accidentally lose its reasoning.
  purpose = 'authoring',
} = {}) {
  if (!settings.apiKey) throw new Error('No API key set. Open Settings and add your key.');

  const url = settings.endpoint && settings.endpoint.trim()
    ? settings.endpoint.trim()
    : settings.baseUrl.replace(/\/+$/, '') + '/chat/completions';

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + settings.apiKey,
  };
  // Only OpenRouter wants these two extra headers — harmless to send, but
  // kept scoped to that host so no other provider sees unexpected fields.
  if (/openrouter\.ai/i.test(settings.baseUrl) || /openrouter\.ai/i.test(url)) {
    headers['HTTP-Referer'] = 'https://learner.local';
    headers['X-Title'] = 'Learner';
  }

  const thinkFields = resolveThinkingFields(purpose);
  const thinkSupported = thinkingSupported();
  let thinkLabel = !thinkSupported ? 'provider-default'
    : !thinkFields ? 'on (provider default)'
      : thinkFields.thinking.type === 'disabled' ? 'off'
        : 'on/' + (thinkFields.reasoning_effort || 'high');

  // Set when a question call degenerates with reasoning disabled — the model
  // narrates its deliberation into the answer instead of a hidden channel,
  // overshoots the budget and truncates. The retry re-enables reasoning for
  // THIS call only; repeating an identical request would fail identically.
  let escalateThinking = false;

  const buildBody = (withJsonMode, tokens) => {
    const b = {
      model: settings.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature,
      max_tokens: tokens == null ? maxTokens : tokens,
    };
    if (jsonMode && withJsonMode) b.response_format = { type: 'json_object' };
    let tf = thinkFields;
    if (escalateThinking && tf && tf.thinking && tf.thinking.type === 'disabled') {
      tf = { thinking: { type: 'enabled' } };
    }
    if (tf && !thinkingRejected) {
      b.thinking = tf.thinking;
      // effort only means anything while thinking is on
      if (tf.reasoning_effort) b.reasoning_effort = tf.reasoning_effort;
    }
    return b;
  };

  const startedAt = Date.now();
  let lastErr = null;
  let attempts = 0;
  // True when the previous attempt was cut off (finish_reason "length") or
  // returned no visible text. Thinking/reasoning models (e.g. DeepSeek V4)
  // count reasoning tokens INSIDE max_tokens and can burn many thousands
  // before writing a single answer token, so a short budget produces empty
  // or half-finished JSON. When that happens the retry must get a far larger
  // budget, not the old ×2.
  let lastWasShort = false;

  // A "give up" from the caller must cancel the WHOLE call — every retry
  // attempt — not just the in-flight fetch. Otherwise abandoned requests
  // keep retrying in the background for minutes and their late results can
  // clobber a screen the user already moved past (e.g. overwriting strands
  // or a plan the user built by hand).
  const userAbort = new AbortController();
  // Note: some engines don't expose AbortController#aborted; the signal's
  // own flag is the reliable cross-environment check.
  const cancelled = () => userAbort.signal.aborted;
  const cancelError = () => {
    const e = new Error('Request cancelled');
    e.name = 'CancelError';
    return e;
  };
  const giveUp = () => userAbort.abort();

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    attempts++;
    if (cancelled()) throw cancelError();
    // Attempt 1 uses the provider's JSON mode. Retries drop response_format
    // and put the strict demand in a NEW USER turn (the last message) instead
    // of an edited system prompt — models like DeepSeek follow the newest
    // user instruction far more reliably. Lower temperature also makes the
    // retry more deterministic.
    const useResponseFormat = jsonMode && attempt === 0;
    const retryDemand = attempt === 1
      ? '\n\nYour previous reply was not valid JSON. Reply with EXACTLY ONE JSON object wrapped in a ```json fenced code block — nothing before it, nothing after it. No narration, no explanation, no markdown tables.'
      : '\n\nYour previous replies were STILL not valid JSON. Output ONLY the bare JSON object now: start directly with "{" and end with "}", no code fence, no prose, no commentary. The reply must be exactly one valid JSON object containing every required field.';
    const messages = attempt === 0
      ? [{ role: 'system', content: system }, { role: 'user', content: user }]
      : [{ role: 'system', content: system }, { role: 'user', content: user }, { role: 'user', content: retryDemand }];
    const temp = attempt === 0 ? temperature : Math.min(temperature, 0.2);
    // If the previous reply was cut off or empty (the whole budget went to
    // reasoning/thinking), give the retry a budget large enough to finish
    // the job: reasoning + the actual JSON answer.
    const attemptTokens = attempt > 0 && lastWasShort
      ? Math.min(Math.max(maxTokens * 3, 12000), 64000)
      : maxTokens;

    const controller = new AbortController();
    const onUserAbort = () => controller.abort();
    userAbort.signal.addEventListener('abort', onUserAbort);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let slowTimer = null;
    if (onSlow) slowTimer = setTimeout(() => onSlow({ attempt, giveUp }), 12000);

    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST', headers, signal: controller.signal,
        body: JSON.stringify({ ...buildBody(useResponseFormat, attemptTokens), temperature: temp, messages }),
      });
    } catch (e) {
      clearTimeout(timer); clearTimeout(slowTimer);
      userAbort.signal.removeEventListener('abort', onUserAbort);
      if (cancelled()) throw cancelError();
      lastErr = e.name === 'AbortError' ? new Error(`Request timed out after ${timeoutMs / 1000}s`) : e;
      if (attempt < maxRetries) continue;
      throw lastErr;
    }
    clearTimeout(timer); clearTimeout(slowTimer);
    userAbort.signal.removeEventListener('abort', onUserAbort);
    if (cancelled()) throw cancelError();

    // The provider may not recognise the thinking fields; that is a 400. Drop
    // them and retry the SAME attempt unchanged rather than failing the whole
    // call over an optimization. (attempt-- cancels the loop's own increment.)
    if (!resp.ok && thinkFields && !thinkingRejected) {
      let tdetail = '';
      try { tdetail = (await resp.clone().json())?.error?.message || ''; } catch {}
      if (resp.status === 400 && /thinking|reasoning/i.test(tdetail)) {
        console.warn('[Learner] provider rejected the thinking parameter — disabling it for this session: ' + tdetail);
        thinkingRejected = true;
        thinkLabel = 'rejected→off';
        attempt--;
        continue;
      }
    }

    if (!resp.ok && jsonMode) {
      let detail = '';
      try { detail = (await resp.clone().json())?.error?.message || ''; } catch {}
      if (/json_object|response_format|json mode/i.test(detail) || resp.status === 400) {
        // The provider said no to JSON mode. Retry without it, asking for a fence.
        const fenced = system +
          '\n\nIMPORTANT: Respond with a single ```json``` fenced code block containing the JSON object. No prose outside the fence.';
        try {
          const controller2 = new AbortController();
          const onUserAbort2 = () => controller2.abort();
          userAbort.signal.addEventListener('abort', onUserAbort2);
          const timer2 = setTimeout(() => controller2.abort(), timeoutMs);
          resp = await fetch(url, {
            method: 'POST', headers, signal: controller2.signal,
            body: JSON.stringify({ ...buildBody(false, attemptTokens), messages: [
              { role: 'system', content: fenced },
              { role: 'user', content: user },
            ] }),
          });
          clearTimeout(timer2);
          userAbort.signal.removeEventListener('abort', onUserAbort2);
          if (cancelled()) throw cancelError();
        } catch (e) {
          clearTimeout(timer2);
          userAbort.signal.removeEventListener('abort', onUserAbort2);
          if (cancelled()) throw cancelError();
          lastErr = e; continue;
        }
      }
    }

    if (!resp.ok) {
      let detail = '';
      try {
        const j = await resp.clone().json();
        detail = j?.error?.message || j?.message || JSON.stringify(j);
      } catch {
        try { detail = await resp.text(); } catch { detail = ''; }
      }
      let hint = '';
      if (resp.status === 401) hint = ' (check that your API key is correct and that your provider account has credit)';
      else if (resp.status === 403) hint = ' (your key may be revoked, or the model may be restricted for your account)';
      else if (resp.status === 404) hint = ' (check the model name in Settings — it must be exactly the name your provider assigns, e.g. "deepseek-chat")';
      else if (resp.status === 429) hint = ' (rate limited — wait a moment and try again, or pick a less-busy model)';
      throw new Error(`API ${resp.status}${detail ? ': ' + detail : hint || ': ' + resp.statusText}`);
    }
    const data = await resp.json();
    // message.content is normally a string, but some providers return an
    // array of content parts ({ type: 'text', text: … }) — flatten those.
    const rawContent = data.choices?.[0]?.message?.content;
    const text = typeof rawContent === 'string'
      ? rawContent
      : Array.isArray(rawContent)
        ? rawContent.map(p => (p && typeof p === 'object' && typeof p.text === 'string') ? p.text : (typeof p === 'string' ? p : '')).join('\n')
        : rawContent == null ? '' : String(rawContent);
    if (!jsonMode) return { data: text, text, attempts, ms: Date.now() - startedAt };

    const choice = data.choices?.[0];
    const finish = choice?.finish_reason || 'unknown';
    const truncated = finish === 'length';

    // Tolerant extraction: direct JSON, fenced blocks, or balanced-brace
    // regions buried in prose. But when the reply was cut off at the token
    // limit, the only braces that balanced are the INNER objects — an option,
    // a nested list — and salvageJson would hand one back as if it were the
    // payload. That turned a truncated answer into an unexplained "the
    // question text was empty" instead of a retry that could fix it. A
    // truncated reply must therefore parse as a whole, or not at all.
    const parsed = truncated ? parseWhole(text) : salvageJson(text);
    if (parsed !== undefined) {
      const ms = Date.now() - startedAt;
      console.debug(`[Learner] "${settings.model}" ok in ${ms}ms (thinking=${thinkLabel}, attempts=${attempts}, reasoning_tokens=${data.usage?.completion_tokens_details?.reasoning_tokens ?? '?'})`);
      return { data: parsed, text, attempts, ms };
    }

    // Diagnose WHY it wasn't parseable — reasoning models routinely spend the
    // whole output budget thinking, leaving content empty or JSON cut
    // mid-object. finish_reason + reasoning usage go into both the console
    // log and the error message the UI shows.
    const reasoningTokens = data.usage?.completion_tokens_details?.reasoning_tokens;
    const empty = !text.trim();
    lastWasShort = truncated || empty;
    // A question that ran away with reasoning switched off is retried with
    // reasoning back on: that degeneration IS the suppressed-reasoning
    // failure mode, so re-running it unchanged would only repeat it.
    if (truncated && thinkFields && thinkFields.thinking.type === 'disabled') {
      escalateThinking = true;
    }
    const diag = `finish_reason="${finish}"${truncated ? ' (reply hit the token ceiling)' : ''}, content_chars=${text.length}, reasoning_tokens=${reasoningTokens == null ? '?' : reasoningTokens}, thinking=${thinkLabel}${escalateThinking ? '→retrying with reasoning ON' : ''}, ${Date.now() - startedAt}ms`;
    lastErr = new Error(empty
      ? `Model returned an EMPTY reply (${diag}). The next attempt gets a much larger token budget.`
      : `Model did not return valid JSON (attempt ${attempt + 1} of ${maxRetries + 1}, ${diag}). First 400 chars:\n` + text.slice(0, 400));
    lastErr.raw = text.slice(0, 6000);
    console.error('[Learner] reply from "' + settings.model + '" was not parseable JSON (attempt ' + (attempt + 1) + '), ' + diag + '. Full reply:\n' + text);
    if (attempt < maxRetries) continue;
    throw lastErr;
  }
  throw lastErr || new Error('LLM call failed');
}

async function callLLMForProbe({ system, user, ...rest }) {
  // Wrapper that returns data directly. Retains legacy semantics so the
  // existing call sites work unchanged.
  const out = await callLLM({ system, user, ...rest });
  return out.data;
}

