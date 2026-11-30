require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
const express = require('express');
const http = require('http');
const cors = require('cors');
const path = require('path');
const { seed } = require('./db');
const { setupWebSocket } = require('./ws');
const { getCurrentState } = require('./timeline');
const { authenticate } = require('./middleware/auth');
const { startNuro, getNuroManifest } = require('./nuro');

// Run seed on startup
seed();

// Ensure Blackout layout exists
(function ensureBlackout() {
  const { db } = require('./db');
  const { v4: uuidv4 } = require('uuid');
  const existing = db.prepare("SELECT id FROM layouts WHERE name LIKE '%Blackout%' LIMIT 1").get();
  if (!existing) {
    const id = uuidv4();
    const studioRow = db.prepare("SELECT id FROM studios LIMIT 1").get();
    const studioId = studioRow ? studioRow.id : 'default';
    db.prepare("INSERT INTO layouts (id, studio_id, name, grid_rows, grid_cols, modules) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, studioId, '⬛ Blackout', 1, 1, '[]');
    console.log('Created system Blackout layout:', id);
  }
})();

const app = express();
const server = http.createServer(app);

// Setup WebSocket
setupWebSocket(server);

// Cutaway stream signalling relay. MUST come after setupWebSocket: it takes
// socket.io's upgrade listeners off, puts itself in front, and delegates anything
// that is not /api/cutaway/stream straight back to them. (engine.io destroys
// upgrades it does not recognise, so simply adding a second listener does not work
// — see cutaway-stream-proxy.js.)
require('./cutaway-stream-proxy').attach(server);

// Middleware
app.use(cors());
app.use(express.json());

// Mount API routes
app.use('/api/auth', require('./routes/auth'));
const { router: variablesRouter, keyRouter: apiKeysRouter } = require('./routes/variables');
app.use('/api/studios/:studioId/variables', variablesRouter);
app.use('/api/studios/:studioId/api-keys', apiKeysRouter);
app.use('/api/studios', require('./routes/studios'));
app.use('/api/screens', require('./routes/screens'));
// NAR intranet Graphics Studio → one screen (take / clear). 404s unless GFX_AIR_ENABLED=1. docs/gfx-air.md
app.use('/api/gfx-air', require('./routes/gfx-air').makeGfxAir({ getIO: require('./ws').getIO, db: require('./db').db }));
app.use('/api/bingo', require('./routes/bingo'));   // bingo game engine + caller control
app.use('/api/screen-groups', require('./routes/screen-groups'));
// MUST be mounted BEFORE /api/cutaway — Express matches in order and the cutaway
// router would otherwise swallow /api/cutaway/stream/*.
const cutawayStream = require('./cutaway-stream-proxy');
app.use(cutawayStream.PREFIX, cutawayStream.router);
app.use('/api/cutaway', require('./routes/cutaway'));   // trigger-driven temporary screen takeover
app.use('/api/tally', require('./routes/tally'));       // ON AIR / MIC LIVE tally from the studio-tap relay
app.use('/api/shows', require('./routes/shows'));
app.use('/api/layouts', require('./routes/layouts'));
app.use('/api/modules', require('./routes/modules'));
app.use('/api/uploads', require('./routes/uploads'));
app.use('/api/media', require('./routes/media'));   // playout media library (cue points, masters)
app.use('/api/playout', require('./routes/playout'));  // playout engine: channels, logs, as-run
app.use('/api/proxy', require('./routes/proxy'));
app.use('/api/travel', require('./routes/travel'));
app.use('/api/templates', require('./routes/templates'));
app.use('/api/cues', require('./routes/cues'));
app.use('/api/autocue', require('./routes/autocue'));
app.use('/api/autocue-scripts', require('./routes/autocue-scripts'));
app.use("/api/obs", require("./routes/obs"));
app.use("/api/egpk", require("./routes/egpk"));
app.use("/api/channel", require("./routes/channel")); // pu2 engine control plane
app.use('/api/nuro', require('./routes/nuro'));
app.use('/api/display-nodes', require('./routes/display-nodes'));
app.use('/api/scenes', require('./routes/scenes'));
app.use('/api/console', require('./routes/console'));
app.use('/api/decks', require('./routes/decks'));
app.use('/api/looks', require('./routes/looks'));
const contentFabric = require('./routes/content-fabric');
app.use('/api/collections', contentFabric.collections);
app.use('/api/customers', contentFabric.customers);
app.use('/api/content', contentFabric.content);
const workgroupRoutes = require('./routes/workgroups');
app.use('/api/workgroups', workgroupRoutes.workgroups);
app.use('/api/me', workgroupRoutes.me);
app.use('/api/card-wall', require('./routes/card-wall'));
app.use('/api/livetv', require('./routes/livetv'));
app.use('/api/web-sources', require('./routes/web-sources'));
app.use('/api/pavilion-festival', require('./routes/pavilion-festival'));
app.use('/api/pavilion-events', require('./routes/pavilion-events'));
app.use('/api/menus', require('./routes/menus'));   // editable price boards for the menu_board module
// External data feeds (football from the NAR intranet) + the SideLiners director bot.
const slLive = require('./routes/sideliners-live');
app.use('/api/datafeeds', slLive.datafeeds);
app.use('/api/sl-director', slLive.director);
// Banner/emergency push + scheduled layout changes (Kiltwalk live-event ops).
const broadcastRoutes = require('./routes/broadcast');
app.use('/api/broadcast', broadcastRoutes.router);
app.use('/api/broadcast/emergency/:studioId', broadcastRoutes.emergencyRouter);
const scheduledRoutes = require('./routes/scheduled-layouts');
app.use('/api/scheduled-layouts', scheduledRoutes.router);

// ── Playout engine ──
// Targets are registered here rather than inside the engine so the engine never
// imports ws.js — that would be a require cycle (ws -> engine -> ws).
const playout = require('./playout/engine');
playout.registerTarget('screen', require('./playout/targets/screen'));
playout.registerTarget('screen_group', require('./playout/targets/screen'));
playout.registerTarget('obs', require('./playout/targets/obs'));   // pu2 storm channel -> YouTube
playout.start();

// ── Health endpoint — required by Nuro hub coherence sweeps ──
app.get('/api/health', (req, res) => {
  res.json({
    status:  'ok',
    service: 'broadcast-studio',
    version: '1.0.0',
    uptime_s: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Authoritative time for the Studio clock (/clock). Host is NTP-locked; the
// clock offsets its local clock to this instead of flaky third-party time APIs.
app.get('/api/time', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ now: Date.now() });
});

// Serve uploaded files
// Signed delivery for private (sponsor/ad) media. Mounted BEFORE the public static
// mount so it is never shadowed by it.
app.use('/media', require('./routes/media-stream').router);
app.use('/uploads', express.static(path.join(__dirname, '..', 'data', 'uploads')));
app.use('/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/player', express.static(path.join(__dirname, '..', 'public', 'player')));
require('./routes/audience').install(app); // audience interaction (docs/audience-interaction.md)

// Timeline routes (inline)
const { startTimeline, stopTimeline } = require('./timeline');
const { db, getShowById, getLayoutById, getCounter, setCounter, bumpCounter, resetCounter } = require('./db');

// GET /api/timeline/current
app.get('/api/timeline/current', authenticate, (req, res) => {
  try {
    const studioId = req.user.studio_id || req.query.studio_id;
    if (!studioId) {
      return res.status(400).json({ error: 'studio_id is required' });
    }
    const state = getCurrentState(studioId);
    res.json(state);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/timeline/override
app.post('/api/timeline/override', authenticate, (req, res) => {
  try {
    const { studio_id, layout_id } = req.body;
    const studioId = studio_id || req.user.studio_id;
    if (!studioId || !layout_id) {
      return res.status(400).json({ error: 'studio_id and layout_id are required' });
    }

    const layout = getLayoutById(layout_id);
    if (!layout) {
      return res.status(404).json({ error: 'Layout not found' });
    }

    // Stop the current timeline
    stopTimeline(studioId);

    // Set layout on all studio screens
    db.prepare("UPDATE screens SET current_layout_id = ?, updated_at = datetime('now') WHERE studio_id = ?").run(layout_id, studioId);

    const { getIO } = require('./ws');
    getIO().to(`studio:${studioId}`).emit('set_layout', {
      layoutId: layout_id,
      layout: { ...layout, modules: JSON.parse(layout.modules) },
      source: 'override'
    });

    res.json({ message: 'Timeline overridden', layout_id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/timeline/resume
app.post('/api/timeline/resume', authenticate, (req, res) => {
  try {
    const { studio_id } = req.body;
    const studioId = studio_id || req.user.studio_id;
    if (!studioId) {
      return res.status(400).json({ error: 'studio_id is required' });
    }

    // Find active show for studio
    const activeShow = db.prepare('SELECT * FROM shows WHERE studio_id = ? AND active = 1').get(studioId);
    if (!activeShow) {
      return res.status(404).json({ error: 'No active show for this studio' });
    }

    startTimeline(studioId, activeShow);
    res.json({ message: 'Timeline resumed', show_id: activeShow.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// Siphon data proxy — avoids CORS issues for screen modules

const SIPHON_BASE = 'https://siphon.wispayr.online';
const SIPHON_ENDPOINTS = {
  weather: SIPHON_BASE + '/api/weather/ayr',
  aqi: SIPHON_BASE + '/api/weather/ayr',
  marine: SIPHON_BASE + '/api/marine',
  radiation: SIPHON_BASE + '/api/radiation/monitors',
  grid: SIPHON_BASE + '/api/grid/frequency',
  proton: SIPHON_BASE + '/api/proton-flux',
  earthquakes: SIPHON_BASE + '/api/earthquakes',
  'aviation-adsb': SIPHON_BASE + '/api/aviation/adsb',
  'van-pager-pocsag': SIPHON_BASE + '/api/pager',
};
app.get('/api/siphon-proxy/:preset', async (req, res) => {
  const preset = req.params.preset;
  const url = SIPHON_ENDPOINTS[preset];
  if (!url) return res.status(404).json({ error: 'Unknown preset' });
  try {
    const r = await fetch(url, { timeout: 8000 });
    const data = await r.json();
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});


// ── Prism lens proxy ──
// Broadcast Studio is a consumer; all event/lens/raw-traffic data comes from
// prism. This is a generic pass-through so screens can subscribe to any prism
// endpoint (lenses, events-admin, siphon-proxy pass-throughs) through a
// single origin — no CORS, no hostname juggling.
// PRISM_BASE — upstream origin. Can be a direct prism (http://pu2:3885) or a
// proxy like prism-surface-api (http://127.0.0.1:3978).
// PRISM_API_PREFIX — path prefix under the origin. Defaults to `/api` for a
// direct prism; set to `/api/prism` when pointing at prism-surface-api which
// re-exports prism under that namespace.
const PRISM_BASE = process.env.PRISM_BASE || 'http://localhost:3885';
const PRISM_API_PREFIX = process.env.PRISM_API_PREFIX || '/api';

app.get('/api/prism-proxy/*', async (req, res) => {
  const path = req.params[0] || '';
  if (!path) return res.status(400).json({ error: 'path required' });
  const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  const url = `${PRISM_BASE}${PRISM_API_PREFIX}/${path}${qs}`;
  try {
    const r = await fetch(url, { timeout: 10000 });
    if (!r.ok) {
      return res.status(r.status).json({ error: `prism ${r.status}`, url });
    }
    const ct = r.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const data = await r.json();
      return res.json(data);
    }
    // Binary / image pass-through (e.g. /traffic/cameras/image/*.jpg)
    res.setHeader('Content-Type', ct || 'application/octet-stream');
    const cc = r.headers.get('cache-control');
    if (cc) res.setHeader('Cache-Control', cc);
    const buf = Buffer.from(await r.arrayBuffer());
    res.end(buf);
  } catch (e) {
    res.status(502).json({ error: e.message, url });
  }
});


// ── Live Counter Control API ──
// GET /api/counter/:id — get current count
// POST /api/counter/:id/bump — increment by delta (default 1)
// POST /api/counter/:id/set — set absolute value
// POST /api/counter/:id/reset — reset to 0
// GET /api/counter/all — fetch ALL counter values (used by screens on reconnect)
app.get('/api/counter/all', (req, res) => {
  const { getAllCounters } = require('./db');
  const counters = getAllCounters();
  res.json(counters);
});

app.get('/api/counter/:id', (req, res) => {
  const count = getCounter(req.params.id);
  res.json({ id: req.params.id, count });
});

app.post('/api/counter/:id/bump', express.json(), (req, res) => {
  const id = req.params.id;
  const delta = req.body?.delta || 1;
  const count = bumpCounter(id, delta);
  // Push to all screens via WebSocket
  const { getIO } = require('./ws');
  try {
    getIO().emit('update_module_config', { moduleId: id, config: { count } });
  } catch {}
  res.json({ id, count });
});

app.post('/api/counter/:id/set', express.json(), (req, res) => {
  const id = req.params.id;
  const count = setCounter(id, req.body?.value ?? 0);
  const { getIO } = require('./ws');
  try {
    getIO().emit('update_module_config', { moduleId: id, config: { count } });
  } catch {}
  res.json({ id, count });
});

app.post('/api/counter/:id/reset', (req, res) => {
  const id = req.params.id;
  const count = resetCounter(id);
  const { getIO } = require('./ws');
  try {
    getIO().emit('update_module_config', { moduleId: id, config: { count } });
  } catch {}
  res.json({ id, count });
});

// ── Now-playing feed (broadcast.radio cloud API) ──
// GET /api/nowplaying/:stationId — normalised live track + show + 5-song history.
// Served from the in-memory poller cache; falls back to a live fetch (and starts
// a poller) if the station hasn't been polled yet.
// ── NAR studio scene host decision log (v6, 10 Oct 2026) ──
// The scene hosts (player/nar/host.html) POST each decision change here; the studio status board GETs it. Debug data
// only: in memory (last 500) + data/nar-scene-log.jsonl (rotated at 2 MB). Tiny, validated, rate-limited, no auth.
const narSceneLog = [];
let narSceneBucket = { t: 0, n: 0 };
app.post('/api/nar-scene-log', express.json({ limit: '2kb' }), (req, res) => {
  const now = Date.now();
  if (now - narSceneBucket.t > 60000) narSceneBucket = { t: now, n: 0 };
  if (++narSceneBucket.n > 120) return res.status(429).end();
  const b = req.body || {};
  const clean = (v, n) => String(v ?? '').replace(/[^\w :.,;'()\/+%\-\[\]]/g, '').slice(0, n);
  const e = { t: now, screen: clean(b.screen, 16), mode: clean(b.mode, 12), scene: clean(b.scene, 24), would: clean(b.would, 24), reason: clean(b.reason, 160), kind: clean(b.kind, 16) };
  if (!/^(presenter|info)$/.test(e.screen) || !/^(live|dry-run)$/.test(e.mode)) return res.status(400).end();
  narSceneLog.push(e); if (narSceneLog.length > 500) narSceneLog.splice(0, narSceneLog.length - 500);
  try {
    const fs = require('fs'); const f = path.join(__dirname, '..', 'data', 'nar-scene-log.jsonl');
    try { if (fs.statSync(f).size > 2 * 1024 * 1024) fs.renameSync(f, f + '.1'); } catch { /* no file yet */ }
    fs.appendFileSync(f, JSON.stringify(e) + '\n');
  } catch { /* log file is best effort */ }
  res.status(204).end();
});
app.get('/api/nar-scene-log', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ entries: narSceneLog.slice(-100) }); });

// ── Crosspoint variables, read-only (10 Oct 2026) ──
// GET /api/xp-vars[?studio=<id>][&screen=<id>] — needs a BS login, a studio API key or a registered screen (30 Nov 2026). ONLY ids "xp:*" (written by the crosspoint bs-vars adapter; already scrubbed for
// screens), same shape as the screen socket's variable_snapshot. For places with no registered-screen socket: the
// layout editor / previews (?preview=1) and player pages opened directly. Never other studio variables; no writes.
// Without ?studio it serves the one studio that holds xp:* variables (400 if ambiguous).
app.get('/api/xp-vars', (req, res) => {
  try {
    const { db: xdb, getVariablesByStudio } = require('./db');
    let studio = typeof req.query.studio === 'string' ? req.query.studio : '';
    if (studio && !/^[A-Za-z0-9-]{8,64}$/.test(studio)) return res.status(400).json({ error: 'bad studio' });
    if (!studio) {
      const rows = xdb.prepare("SELECT studio_id, COUNT(*) AS n FROM variables WHERE id LIKE 'xp:%' GROUP BY studio_id").all();
      if (rows.length !== 1) return res.status(rows.length ? 400 : 404).json({ error: rows.length ? 'studio required' : 'no xp variables' });
      studio = rows[0].studio_id;
    }
    // 30 Nov 2026: no longer anonymous — BS login, studio API key, or a registered screen of this studio (lib/xp-vars-auth.js)
    const { authorizeXpVars } = require('./lib/xp-vars-auth');
    const { verifyJwt } = require('./middleware/auth');
    const { authenticateApiKey } = require('./middleware/apiKey');
    const az = authorizeXpVars(req, studio, { verifyJwt, authenticateApiKey,
      screenStudio: (id) => { const r = xdb.prepare('SELECT studio_id FROM screens WHERE id = ?').get(id); return r ? r.studio_id : null; } });
    res.set('Cache-Control', 'no-store');
    if (!az.ok) return res.status(az.status).json({ error: az.error });
    const variables = {};
    for (const v of getVariablesByStudio(studio) || []) if (/^xp:[a-zA-Z0-9:_\-.]{1,80}$/.test(v.id)) variables[v.id] = v.value;
    res.set('Cache-Control', 'no-store');
    res.json({ studio, variables, timestamp: Date.now() });
  } catch (e) { res.status(500).json({ error: 'xp-vars failed' }); }
});

const { fetchNowPlaying, getCachedNowPlaying, startNowPlayingPoll } = require('./nowplaying');
app.get('/api/nowplaying/:stationId', async (req, res) => {
  const stationId = req.params.stationId;
  try {
    let np = getCachedNowPlaying(stationId);
    if (!np) {
      np = await fetchNowPlaying(stationId);
      startNowPlayingPoll(stationId, {}); // warm a poller for next time
    }
    res.set('Cache-Control', 'no-store');
    res.json(np);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Generic module config update API
app.post('/api/modules/:moduleId/config', express.json(), (req, res) => {
  const { getIO } = require('./ws');
  const config = req.body || {};
  try {
    const io = getIO();
    const sockets = io.sockets.sockets.size;
    io.emit('update_module_config', { moduleId: req.params.moduleId, config });
    console.log('[module-config] Emitted to', sockets, 'sockets:', req.params.moduleId, JSON.stringify(config).slice(0, 80));
  } catch (e) {
    console.error('[module-config] Emit error:', e.message);
  }
  res.json({ ok: true, moduleId: req.params.moduleId, config });
});


// Serve static files from client build
const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');

// Nuro capabilities manifest — full live snapshot
app.get('/api/nuro', (req, res) => {
  res.json(getNuroManifest());
});

app.use(express.static(clientDist, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith("index.html")) res.setHeader("Cache-Control", "no-cache");
    else if (filePath.includes(path.sep + "assets" + path.sep)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  },
}));

// Static pages from server/public that aren't part of the React SPA.
// `/emergency.html` is the van / field-tablet one-tap red-banner page —
// it needs to resolve BEFORE the SPA catch-all or the React shell is
// served instead (was burnt by that once).
app.get('/emergency.html', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'emergency.html'));
});

// SPA fallback - any non-API route serves index.html
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'API route not found' });
  }
  res.sendFile(path.join(clientDist, 'index.html'));
});

const PORT = process.env.PORT || 3945;
server.listen(PORT, () => {
  console.log(`Broadcast Studio running on port ${PORT}`);
  // Start Nuro heartbeat/telemetry loops after server is ready
  startNuro();
  // Layout scheduler — 15s worker that fires due scheduled pushes.
  scheduledRoutes.startScheduler();
  // Screen claims — 2s sweep that expires temporary takeovers (Cutaway) and puts
  // screens back. Must run: without it a cutaway never ends. Also sweeps at boot,
  // so a restart mid-hold does not strand a screen on the door camera.
  require('./screen-claims').start();
  // Tally — 1s loop: marks a studio LOST after stale_ms without ingest, releases
  // takeover claims that are no longer wanted, re-sends display state every 5s.
  require('./routes/tally').start();
  // Now-playing poller for NAR (broadcast.radio station 7719).
  require('./nowplaying').startNarNowPlaying();
  // Card wall — daypart "now on air" graphic on the main screen wall.
  require('./card-wall').start();
  // Web sources — re-resolve expiring manifest URLs before they die, and keep
  // a last-known-good still for each so a wall never goes black.
  require('./lib/web-source-refresher').start({ relayBase: process.env.WEB_SOURCE_RELAY_BASE });
  // External data feeds + SideLiners director (director studios default to 'off'
  // until someone opens the control page; AUTO needs an explicit, expiring arm).
  require('./datafeeds').start();
  require('./sl-director').start();
});
