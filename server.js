// ─── Learner local server ──────────────────────────────────────────────────
//
// Serves the app and stores all study data in ONE file on disk, so every
// browser on this machine sees identical progress and the history survives
// clearing a browser profile.
//
//   http://127.0.0.1:4545/            the app
//   GET  /api/state                   the saved snapshot
//   PUT  /api/state                   replace it (also accepts POST, so the
//                                     page can flush with sendBeacon on close)
//   GET  /api/ping                    cheap "am I running?" probe
//
// Sharing the app with someone (a tunnel, a LAN address): run a SECOND
// instance in read-only share mode rather than exposing the study instance.
//   LEARNER_PORT=4546 LEARNER_READONLY=1 node server.js
// Read-only still serves your real data, but PUT/POST return 405 and cannot
// overwrite data/learner.json. There is no auth here — whoever has the URL
// can read your study history, so treat the URL itself as the secret.
//
// Data lives at data/learner.json. Writes are atomic (temp file + rename), so
// an interrupted save cannot corrupt the file. A rolling set of snapshots is
// kept in data/backups/ purely as insurance against an accidental deletion —
// it is invisible and needs no maintenance.
//
// No dependencies: Node built-ins only. Run with `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'learner.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const PORT = Number(process.env.LEARNER_PORT || 4545);
const HOST = process.env.LEARNER_HOST || '127.0.0.1';
// Read-only share mode. Off by default; the daily-use instance is unaffected.
//   LEARNER_PORT=4546 LEARNER_READONLY=1 node server.js
// serves the app and your real data to anyone who can reach the port, but
// refuses every write. This matters because a visitor's browser pulls
// data/learner.json on load (its own savedAt is 0) and then pushes its
// near-empty state back on pagehide — with writes allowed, one link click
// would replace the real file. Read-only turns that push into a 405.
const READ_ONLY = process.env.LEARNER_READONLY === '1';
const MAX_BODY = 64 * 1024 * 1024;
const SNAPSHOT_EVERY_MS = 5 * 60 * 1000; // at most one rolling snapshot per 5 min
const KEEP_SNAPSHOTS = 12;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Atomic: a crash or power cut leaves either the old file or the new one,
// never a half-written one.
function atomicWrite(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

let lastSnapshotAt = 0;
function snapshotPrevious(previousText) {
  if (!previousText) return;
  const now = Date.now();
  if (now - lastSnapshotAt < SNAPSHOT_EVERY_MS) return;
  lastSnapshotAt = now;
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(BACKUP_DIR, 'learner-' + stamp + '.json'), previousText, 'utf8');
    const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.json')).sort();
    while (files.length > KEEP_SNAPSHOTS) {
      fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
    }
  } catch (e) {
    console.error('[backup] could not snapshot:', e.message);
  }
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Paths that must NEVER be served, even though they sit inside the app folder:
// data/ holds your study history (and api/state exposes preferences to the app
// itself). Everything the app needs is index.html plus js/.
const DENY_PREFIXES = ['data', 'node_modules'];

function serveStatic(req, res, urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath.split('?')[0]); } catch { res.writeHead(400); res.end('Bad request'); return; }
  const target = rel === '/' ? '/index.html' : rel;
  // target is absolute, so path.normalize collapses every '..' at the root:
  // the result can never climb out of ROOT, by construction.
  const full = path.join(ROOT, path.normalize(target).replace(/^([/\\])+/, ''));
  // Never serve anything outside the app folder.
  if (!full.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  const relToRoot = path.relative(ROOT, full).replace(/\\/g, '/');
  if (DENY_PREFIXES.some(p => relToRoot === p || relToRoot.startsWith(p + '/'))) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      // The app carries its own ?v= cache busters; never let a browser hold a
      // stale copy of a file we just edited.
      'Cache-Control': 'no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(full).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/api/ping') {
    sendJson(res, 200, { ok: true, port: PORT, app: 'learner' });
    return;
  }

  if (urlPath === '/api/state') {
    if (req.method === 'GET') {
      try {
        if (!fs.existsSync(DATA_FILE)) { sendJson(res, 200, { empty: true }); return; }
        const text = fs.readFileSync(DATA_FILE, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(text),
          'Cache-Control': 'no-store',
        });
        res.end(text);
      } catch (e) {
        sendJson(res, 500, { error: e.message });
      }
      return;
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      if (READ_ONLY) {
        // Share mode: served for reading only. Reject before reading the body,
        // so nothing here can touch the data file. The page treats a non-ok
        // response as "kept in this browser only", which is the correct
        // message for a visitor.
        sendJson(res, 405, { error: 'this Learner instance is read-only (share mode)' });
        return;
      }
      try {
        const body = await readBody(req);
        // Validate before touching the existing file: a malformed push must
        // never overwrite good data.
        const parsed = JSON.parse(body);
        if (!parsed || typeof parsed !== 'object' || !parsed.state) {
          sendJson(res, 400, { error: 'expected { state, settings, savedAt }' });
          return;
        }
        ensureDirs();
        // The shared file is plain text on disk, so the API key never belongs
        // in it. Each browser keeps its own key in localStorage.
        if (parsed.settings && typeof parsed.settings === 'object') delete parsed.settings.apiKey;
        let previous = null;
        try { previous = fs.readFileSync(DATA_FILE, 'utf8'); } catch {}
        snapshotPrevious(previous);
        atomicWrite(DATA_FILE, JSON.stringify(parsed));
        sendJson(res, 200, { ok: true, savedAt: parsed.savedAt || null, bytes: Buffer.byteLength(body) });
      } catch (e) {
        sendJson(res, 400, { error: e.message });
      }
      return;
    }
    sendJson(res, 405, { error: 'use GET or PUT' });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  serveStatic(req, res, req.url || '/');
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    // Already running — which is the normal case when the launcher is
    // double-clicked twice. Not an error worth alarming anyone about.
    console.log('Learner is already running on http://' + HOST + ':' + PORT + '/');
    process.exit(0);
  }
  console.error('[Learner] server error:', e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  ensureDirs();
  console.log('Learner is running — open http://' + HOST + ':' + PORT + '/');
  if (READ_ONLY) console.log('READ-ONLY share mode — visitors see your data, writes are refused.');
  console.log('Data file: ' + DATA_FILE);
  console.log('Leave this window open while you study. Ctrl+C to stop.');
});
