# Learner

A local-first adaptive study app mapped to the full JEE Advanced Physics, Chemistry, and Mathematics syllabus (88 chapters, 408 topics).

## Why I built this

Generic AI chat windows are bad for serious exam prep: they either lecture you on things you already know or hand you passive summaries that feel productive until you hit a real problem.

I built `Learner` for my own JEE Advanced prep to force active recall. Instead of freeform chatting, every topic runs through a structured loop that tests what you actually know first and locks summary notes behind mastery checks.

## How the study loop works

1. **Probe**: short diagnostic questions to map what is solid vs. shaky.
2. **Plan**: builds a focused sub-topic plan around the gaps it found.
3. **Teach**: worked lessons and derivations targeting those specific weak spots.
4. **Check**: MCQ mastery checks and JEE Advanced PYQ practice (`pyq/`).
5. **Note**: unlocks concise takeaways and updates your concept map and printable syllabus poster.

## Design choices

- **Zero build step**: plain HTML/CSS and vanilla JavaScript ES modules (`js/`). You can literally double-click `index.html` and run it from `file://`.
- **Zero-dependency Node.js sync server** (`server.js`): optional local server on `http://127.0.0.1:4545/` that saves progress atomically to `data/learner.json` with rolling backups in `data/backups/`.
- **Browser-only API keys**: your OpenAI-compatible API key (OpenAI, DeepSeek, OpenRouter, Ollama, etc.) stays in browser `localStorage` and is stripped before anything is written to disk.

## Quick start

With the local sync server (requires Node.js, no `npm install`):

```bash
node server.js
```

Then open [http://127.0.0.1:4545/](http://127.0.0.1:4545/) (or double-click `Learner.cmd` on Windows), open **Settings**, and plug in your model endpoint and API key.

To run without Node.js at all, open `index.html` directly in your browser.
