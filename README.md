# Learner

A local-first adaptive study app built for JEE Advanced PCM (Physics, Chemistry, Mathematics).

It runs you through a **Probe → Plan → Teach → Check → Note** loop for each topic:

1. **Probe** — short diagnostic questions to map what you already know vs. what is shaky.
2. **Plan** — builds a chapter-part study plan tailored to the gaps found in the probe.
3. **Teach** — interactive lessons with worked examples and derivations.
4. **Check** — mastery checks and practice (including JEE Advanced PYQ banks in `pyq/`).
5. **Note** — consolidates takeaways and feeds a cross-topic concept map and printable syllabus poster.

## Architecture

- **Zero build, vanilla JS** — `index.html` plus modular scripts in `js/`. Can be opened directly from disk (`file://`) or served locally.
- **Zero-dependency Node.js sync server** (`server.js`) — serves the app on `http://127.0.0.1:4545/` and persists study state atomically to `data/learner.json` with rolling snapshots in `data/backups/`.
- **Browser-only API keys** — your OpenAI-compatible provider key is stored only in `localStorage`. `server.js` strips `settings.apiKey` before writing `data/learner.json` to disk.

## Quick start

### With the local sync server (recommended)

Requires [Node.js](https://nodejs.org/). No `npm install` needed.

```bash
node server.js
```

Then open [http://127.0.0.1:4545/](http://127.0.0.1:4545/).

On Windows, you can double-click `Learner.cmd` to start the server in the background and open your browser.

### Without a server

Open `index.html` directly in a modern browser. Progress stays in that browser's `localStorage`.

## Configuration

Open **Settings** inside the app and enter any OpenAI-compatible endpoint, model, and API key (OpenAI, DeepSeek, OpenRouter, Ollama, etc.).

### Optional server environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `LEARNER_PORT` | `4545` | Port to listen on |
| `LEARNER_HOST` | `127.0.0.1` | Interface to bind |
| `LEARNER_READONLY` | unset | Set to `1` to run a read-only share instance (`PUT`/`POST` return `405`) |

## Project layout

- `index.html` — app shell, styles, and script loader
- `server.js` — local static server and `/api/state` JSON persistence
- `Learner.cmd` — Windows launcher for `server.js`
- `js/` — application modules (probe, plan, teach, lessons, notes, memory map, syllabus driver, poster, PYQ viewer, store, sync)
- `pyq/` — structured JEE Advanced PYQ question banks (JSON)
- `jee_advanced_*_syllabus.md` — JEE Advanced syllabus reference files
- `data/` — local study state (`data/learner.json`, gitignored)
