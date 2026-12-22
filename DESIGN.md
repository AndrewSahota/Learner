---
impeccable-design: 1
name: Enamel Transit
world: midnight-blue enamel transit mural
modes: [operate, read]
themes: [dark (enamel), light (diazo whiteprint)]
primary: index.html (single <style> block)
---

# Learner — design system

Written from the built world, not planned before it. The single source of truth
is the `<style>` block in `index.html`; this file explains *why* it reads the way
it does, because the reasons are what stop the next change from undoing it.

## The world

A midnight-blue enamel transit mural. The learner's plan — an ordered list of
nodes, some of which must be learned before others — is genuinely a route with
interchanges, so the product is drawn as one.

- Ground `--bg #0b1230` — fired enamel, flat
- Panels are **transparent or one step lighter**, separated by a **1px porcelain
  keyline**, and **never** a shadow
- Structure is carried by **line weight and ink**, never by fill or elevation
- The four inks and the four jobs they do, which never swap:

  | token | ink | job |
  |---|---|---|
  | `--go` / `--go-t` | scarlet `#e21d2d` | the app's action colour: primary button, current nav, focus |
  | `--ink-phy` / `-t` | cobalt `#1e5bff` | the Physics subject line |
  | `--ink-chem` / `-t` | amber `#ffc20e` | the Chemistry subject line |
  | `--ink-math` / `-t` | green `#22b14c` | the Mathematics subject line |

  A **line ink** is for marks ≥3px and for shapes. Its **`-t` tint** is for text
  on the enamel, because the raw line inks measure 3.1:1–3.3:1 and body text
  owes 4.5:1.

## The four rules

Everything in the stylesheet follows these. They exist because the previous
system broke all four.

1. **Structure is line, not fill or shadow.** Every `--sh-*` token is `none`.
   The tokens were kept as *names* rather than deleted so that every rule which
   used to cast a shadow now casts a keyline automatically — no per-rule edit, no
   half-migrated corner.
2. **Nothing glows.** No box-shadow halo, no coloured bloom, no gradient rim. An
   ink is flat ink. Verified: zero `backdrop-filter`, zero `mix-blend-mode`,
   zero `filter: blur()` in the file, and zero non-`none` `box-shadow` computed
   on any element across all five top-level routes.
3. **Four inks, four jobs, never swapped.** The old system had `--accent`
   meaning *both* "physics" and "general highlight", which is why three subjects
   read as three unrelated glows instead of three lines. `js/store.js`
   `SUBJECT_COLORS` now names `--ink-phy/-chem/-math` directly; `--accent*`
   survive only as aliases for unmigrated rules.
4. **Status is tinted from its own ink, never grey, and always ships with a
   word.** The pills read ok/bad/warn in text, so colour is never the only
   channel carrying a state.

## Type

- **Display and labels** — `Barlow Condensed`, upright flat-sided condensed
  all-caps. Transit lettering (California road-signage geometry), deliberately
  not Impact or Arial Black.
- **Reading** — `Literata` for lesson and note prose. This is the single biggest
  lever on how the app feels over a long session: a screen-tuned serif at a real
  measure, rather than a UI sans at whatever size the panel happened to be.
- **Small UI text** — the platform stack, which is what an Operate surface wants.
- **Numerals** — `tabular-nums` wherever a figure is read against another.

Loaded from a **CDN, not self-hosted**, which deliberately overrides the usual
"self-host your fonts" rule: the app has to keep working when `index.html` is
opened straight off disk as `file://`, and Chrome blocks an `@font-face` whose
`src` is a relative path from a `file://` document. A CDN is the same route
KaTeX and Mermaid already take here, and the only one that satisfies both
constraints.

## Light theme — the whiteprint

Not an inversion. The **diazo whiteprint**: the same drawing made by the other
half of the same photographic process, so it is allowed to be the same *kind* of
artefact — ink on paper, no shadows, ink-derived tints. Every ink is re-measured
against a pale ground, because a scarlet that clears 3.3:1 on navy does not clear
on paper.

The light theme stays a **pure token swap**. Any hard-coded colour in a component
rule is a light-theme bug waiting to happen.

## Components

| element | how it is drawn |
|---|---|
| **The stepper** | The signature move. Four phases are **four stations on one line**: a 3px route, porcelain station dots, the current one an **interchange** drawn as a ring with a dark centre. Progress is `scaleX` on `--railN`, never `width`. |
| **Topic rows** | Ruled rows, not floating cards. The **leading stripe is the subject ink**, set inline from the topic's own syllabus subject, so the library sorts itself by colour. A hand-made topic (no `t.sy`) gets **no** stripe rather than a fallback, because scarlet would read as both "primary" and "physics". |
| **Lesson reader** | The one surface where the brief **overrides** the world: a mural has no paragraphs and this is read for hours. It gets the world's other half — the *reading plate* — on the flattest, quietest ground, structure carried by a single hairline. |
| **Display math** | A **plate on the drawing**: its own sunken ground, a hairline frame, and a 2px cobalt spine. KaTeX's `1.21em` and `line-height: 1.2` are both overridden so the paragraph owns the leading. |
| **Buttons** | A porcelain keyline around an ink field; uppercase condensed labels. Pressing re-inks the field — nothing floats. |
| **Quiz options / fork options** | One ground, hairline dividers, a station marker. Correct/wrong is marker fill **plus a word**, never colour alone. |

## Removed, and why

Listed because each was load-bearing to a past bug and its absence needs a
reason: gradient-clipped heading text, drifting radial glow blobs, the rotating
conic brand sweep, the pointer-following spotlight and 3D card tilt, lit top
edges on every panel, progress rings (now **line fill**), the coverage ring and
its comet (now **route lines**), the eyebrow above the hero heading (banned, and
the date moved to a quiet caption rather than being deleted), stat-card grids
(now hairline-ruled figures), and every glass/blur surface.

## Verification

- `design-check.js` — token parity, class coverage across **both** routes
  (`class:` literals and `class="…"` in html strings), brace balance, script
  adjacency. **Colour literals: 112 → 22.**
- `build-stamp-check.js` — `LEARNER_BUILD` and all 17 `?v=` stamps in sync.
- `nav-consistency.js` — one app bar, one screen head, back, crumbs, stepper on
  all five phase screens.
- `.impeccable/contrast-probe.js` — **18 checks, 0 fails**, both themes. Kill
  transitions before reading, and composite translucent washes; both were real
  measurement errors that produced false failures before being fixed.

## Performance floor (do not regress)

Nothing may force a per-frame full-viewport read-modify-write: no
`filter: blur()`, no `mix-blend-mode` on a full-viewport layer, no
`backdrop-filter` anywhere. Ambient layers are **static** — a mural whose map
moves under its own labels is not a map. `@property --pctv` is retained for the
count-ups, and `--anchor-offset` must stay measured rather than a constant.

## Known gaps

- The rail metrics in the quality bar were **not** screenshotted: the browser
  window could not be foregrounded in this session, so verification was numeric
  (computed styles and measured contrast) rather than visual. A human eye on the
  rendered page is still owed.
- Settings markup, the router and the quiz gate have **no automated coverage**.
  Three of those gaps cover code this redesign touched.