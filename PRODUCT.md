# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Exactly one primary user: the owner of this machine, studying for JEE Advanced
(Physics, Chemistry, Mathematics) on their own, without a tutor or a cohort.

They open the app at a desk on a **desktop** and stay in it for **long, solo,
focused sessions**. It is a daily driver they return to for **months** over a
long runway, not a cram tool and not a novelty. Nothing in the product is
multi-user, and there is no account, deployment, or sharing concern.

## Product Purpose

A local self-study system for JEE Advanced PCM. A topic plus a goal produces a
**probe** of questions that estimate prior knowledge, then an ordered **plan**
whose nodes are each marked `unconditional` (must be learned) or `derived` (can
be derived), then a **teach** stage that generates a lesson followed by an
auto-generated check quiz. Confirmed lessons become revisitable **notes**.

The second entry path is the **syllabus driver**: import the official JEE
syllabus file and "Study next" walks its chapters, rotating between the three
subject tracks and creating one topic per chapter part.

Success means the owner can sit down, be told exactly what they do and do not
know, be taught that gap, prove it on a check quiz, and keep the result
permanently revisitable — with no tutor, no course, and no account.

## Positioning

**Probe before teach.** The product spends its first stage finding out what the
learner already knows, and it separates what must be learned from what can be
derived. A neighboring product could not truthfully copy this: it would have to
build and defend a prior-knowledge estimator and a derivation-dependency model,
not just a lesson generator.

It is also **syllabus-driven rather than library-driven**. The corpus is the
official JEE Advanced syllabus the user imports, walked in subject rotation,
not an authored course the user must navigate.

The mechanism is honest about uncertainty: a generated lesson is only a note
once the learner has answered the quiz and confirmed it.

## Operating Context

- **Runs from disk.** `Learner.cmd` starts a zero-dependency Node static server
  on `http://127.0.0.1:4545/` and opens the browser. There is **no build step**,
  no bundler, no package manager dependency.
- **Must also work from `file://`.** Opened directly as a file there is no
  server, so the sync layer silently no-ops. The app is never allowed to depend
  on the server being up.
- **Model calls** go to an OpenAI-compatible DeepSeek endpoint for plan, lesson,
  question, verification, syllabus-mapping, and memory work.
- **Shared state** lives in `data/learner.json`, mirrored from browser storage,
  with rolling snapshots in `data/backups/`.
- **The browser is the only safe writer of state.** Any browser tab holding
  state is a pending write; opening the app to look at the UI is a write, not a
  read. All state repair happens with every tab closed.
- **The API key never leaves the browser**: not into `data/learner.json`, not
  over HTTP, not into any export. Each browser keeps its own.
- **Source material on hand:** `jee_advanced_syllabus.md` — the official
  syllabus, 3 subjects, 88 chapters, 408 items — is the imported corpus.
  `pyq\` holds extracted 2026 JEE Advanced papers, used only as raw material
  for a parked future test generator.
- **Abandoned by decision:** the spaced-repetition review system was removed
  outright. Notes is the revision surface. The per-lesson check quiz remains.
- **Legacy, left alone:** the PYQ feature in `js/pyq.js` / `js/pyq-data.js`.

## Capabilities and Constraints

**Confirmed functionality:** probe, plan generation with `unconditional` /
`derived` nodes, lesson generation, per-lesson check quiz with validated
multiple-choice options, notes library with Print/PDF, syllabus import and
chapter-part driver, long-term memory extraction, server sync with the shared
state file, settings with import/export and a danger zone, light/dark theme.

**Technical constraints that future work must preserve:**

1. **No build step, no ES modules.** 17 local `<script>` tags share one
   top-level scope. A function defined in one file is directly callable from
   another. Keep it dependency-free and boring.
2. **Load order is load-bearing**, because top-level code runs in file order.
   `js/fx.js` must precede `js/boot.js`, which is what calls `fxInit()`.
3. **KaTeX and Mermaid arrive from a CDN**, so math rendering assumes network
   on first load. Display math, the loud un-rendered-formula warning state, and
   the KaTeX optical overrides are load-bearing, not decoration.
4. **`lang="en"` on `<html>` is load-bearing**: `hyphens: auto` is a no-op
   without a language to find a dictionary for.
5. **A build stamp** (`LEARNER_BUILD` plus the `?v=` on every script) exists
   because a stale browser cache once produced a bug report that could not be
   reproduced from disk. It must move in the same change as any edit.
6. **Authoring always reasons; only question generation follows the speed
   setting.** Truncated replies are rejected, never salvaged leniently.
7. **Syllabus item ids are positional**, so chapter splits, merges, and
   renumbering rewrite them all. Import runs a text-matching migration first.

**Data-safety constraints:** the browser is the only safe writer; scripts read
and never push state; state repair happens with all tabs closed; exports strip
the API key; import restores the whole state object.

**Explicitly undecided product facts:**

- The visual world of the product is an **open decision**. The current
  appearance is treated as evidence and anti-reference, not as a requirement to
  preserve. Product truth above is preserved; the look is not.
- No accessibility standard or specific user requirement has been stated. Treat
  general legibility as baseline craft, not as a confirmed requirement.

## Brand Commitments

- **Name: "Learner."** Plain, lowercase-friendly, no coined word. The Settings
  screen displays the build stamp rather than any marketing claim.
- **Three subject accents** are committed and load-bearing: `--accent`
  (Physics), `--accent-2` (Chemistry), `--accent-3` (Mathematics). Coverage bars
  and per-subject colour coding read as one system across every screen. Renaming
  or recoloring these is a brand change, not a styling detail.
- Voice is plain, lowercase-leaning, and utilitarian. No marketing register, no
  superlatives, no invented claims anywhere in the product.

## Evidence on Hand

- **The syllabus file** `jee_advanced_syllabus.md` — 3 subjects, 88 chapters,
  408 items. This is real corpus and the app's actual spine.
- **Live learner state**, currently 11 topics, 30 registry entries, 14 audited
  "I know this" marks, verified against a known-good snapshot.
- **Extracted 2026 JEE Advanced papers** under `pyq\` — real exam material, but
  currently used only as raw input for a parked generator.
- **No testimonials, no customer counts, no benchmarks, no pricing, no licenses,
  no press.** Nothing like this may be fabricated anywhere in the product.
- **No third-party brand or design reference** has been supplied by the user.
  No logo or identity asset exists; the wordmark is the app title.

## Product Principles

1. **The browser is the only safe writer of state.** Every design decision that
   could turn a viewing session into a destructive one loses to the one that
   cannot. Convenience never justifies a new write path.
2. **Revealing only what is asked for.** This is a study tool for one person
   with a long runway. Show the next useful thing, keep cognitive load low, and
   let the material lead. Nothing is added to look busy.
3. **Uncertainty is visible, never smoothed over.** A probe result, a
   rejected question, an un-rendered formula, a lost import — each must be
   legible on screen rather than silently repaired, because silent repair has
   already destroyed this user's data.
4. **Durable over novel.** A daily driver used for months outlasts any effect.
   Ornament earns its place by making long sessions more comfortable and must
   cost nothing when it is absent, disabled, or on a slow machine.
5. **Refinement preserves, redesign replaces.** Product truth, content, and
   function survive a visual change; the previous look is evidence, not a
   constraint.