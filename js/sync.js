// ─── Server sync (optional) ────────────────────────────────────────────────
//
// Opened from the local server, all study data lives in one file on disk, so
// every browser on this machine shows identical progress and clearing a
// browser profile no longer loses anything. Opened straight from disk
// (file://), none of this runs and localStorage alone is used — the app must
// never depend on the server being up.
//
// localStorage remains the WORKING store. Every existing save path stays
// synchronous and unchanged; this layer mirrors it to the server, debounced,
// plus a flush when the tab is hidden or closed. That keeps the blast radius
// of "sync" to one file instead of every call site that saves.
//
// Which copy wins on load: whichever has the newer savedAt. A brand-new
// browser has savedAt 0, so it pulls; a browser with history and an empty
// server pushes. Single user, one machine — last write wins is correct.

const SYNC_META_KEY = 'learner.sync.v1';
const SYNC_DEBOUNCE_MS = 600;
const SYNC_TIMEOUT_MS = 2500;

let syncAvailable = false;
let syncStatus = 'local'; // 'local' | 'synced' | 'pulled' | 'pushing' | 'error'
let syncTimer = null;
let syncInFlight = false;
let syncPending = false;

function syncMeta() {
  try { return JSON.parse(localStorage.getItem(SYNC_META_KEY) || '{}'); } catch { return {}; }
}
function setSyncMeta(m) {
  try { localStorage.setItem(SYNC_META_KEY, JSON.stringify(m)); } catch {}
}
function localSavedAt() { return Number(syncMeta().savedAt || 0); }
function syncStatusText() {
  return {
    local: 'This browser only — open the app from the Learner server to keep every browser in step',
    synced: 'Synced — saved to the shared data file',
    pulled: 'Synced — loaded the shared data file (this browser was behind)',
    pushing: 'Saving…',
    error: 'Server unreachable — changes are being kept in this browser only',
  }[syncStatus] || syncStatus;
}

// The shared file is plain text on disk, so the API key never goes into it.
// Each browser keeps its own key locally, and re-uses it when adopting the
// server's preferences.
function settingsForSync() {
  const copy = { ...settings };
  delete copy.apiKey;
  return copy;
}

// Called from saveState()/saveSettings(). Guarded by a typeof check at the
// call sites, so the app still works if this file is missing.
function scheduleSyncPush() {
  if (!syncAvailable) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(syncPushNow, SYNC_DEBOUNCE_MS);
}

async function syncPushNow() {
  if (!syncAvailable) return;
  if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
  if (syncInFlight) { syncPending = true; return; }
  syncInFlight = true;
  syncStatus = 'pushing';
  const savedAt = Date.now();
  try {
    const r = await fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, settings: settingsForSync(), savedAt }),
      signal: AbortSignal.timeout(15000),
    });
    if (r.ok) {
      setSyncMeta({ savedAt });
      syncStatus = 'synced';
    } else {
      syncStatus = 'error';
    }
  } catch {
    syncStatus = 'error';
  }
  syncInFlight = false;
  if (syncPending) { syncPending = false; syncPushNow(); }
}

// Last-gasp flush when the tab is hidden or closed. sendBeacon survives
// unload where a normal fetch does not.
function syncFlush() {
  if (!syncAvailable) return;
  try {
    const body = JSON.stringify({ state, settings: settingsForSync(), savedAt: Date.now() });
    navigator.sendBeacon('/api/state', new Blob([body], { type: 'application/json' }));
  } catch {}
}

// Runs BEFORE the first paint so adopting the server's copy cannot flash.
async function syncStart() {
  try {
    const ping = await fetch('/api/ping', { cache: 'no-store', signal: AbortSignal.timeout(SYNC_TIMEOUT_MS) });
    if (!ping.ok) return;
    const info = await ping.json();
    if (!info || !info.ok) return;
  } catch {
    return; // no server — stay purely local, exactly as before
  }
  syncAvailable = true;

  try {
    const r = await fetch('/api/state', { cache: 'no-store', signal: AbortSignal.timeout(SYNC_TIMEOUT_MS) });
    const data = await r.json();

    if (!data || data.empty || !data.state) {
      // Empty server: publish what this browser already has.
      await syncPushNow();
      return;
    }

    const serverAt = Number(data.savedAt || 0);
    if (serverAt > localSavedAt()) {
      const here = state.route;            // the URL decides where we are now
      state = data.state;
      if (!state.topics) state.topics = {};
      if (!state.memory) state.memory = {};
      state.route = here;
      // Keep THIS browser's API key — the shared file deliberately holds none.
      if (data.settings) settings = { ...defaultSettings, ...data.settings, apiKey: settings.apiKey || '' };
      // Persist locally WITHOUT bouncing straight back to the server.
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}
      setSyncMeta({ savedAt: serverAt });
      syncStatus = 'pulled';
    } else {
      await syncPushNow();
    }
  } catch {
    syncStatus = 'error';
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') syncFlush();
});
window.addEventListener('pagehide', syncFlush);
