// Crosspoint variable bridge for web_source pages.
//
// A screen gets studio variables over its socket (variable_snapshot / variable_update). Native modules bind them;
// a web_source page (an iframe) could not see them at all. This forwards ONLY Crosspoint-fed variables (ids "xp:*",
// written by the crosspoint bs-vars adapter) to SAME-ORIGIN iframes, as
//   postMessage({ bs: 'vars', v: 1, vars: { 'xp:…': value, … } }, location.origin)
// A full snapshot goes out when the frame loads, then each change. Proxied or cross-origin frames get nothing.
// Other studio variables (counters, scores, operator state) are never forwarded.

export const XP_ID = /^xp:[a-zA-Z0-9:_\-.]{1,80}$/;

export function createXpVarsBridge() {
  const store = {};
  const listeners = new Set();
  let socketFed = false;
  return {
    // Merge a {id: value} map (snapshot or a single update); returns the xp:* subset that changed.
    // src 'poll' = the read-only fallback below; anything else = the registered screen's socket.
    publish(vars, src) {
      if (!vars || typeof vars !== 'object') return {};
      if (src !== 'poll') socketFed = true;
      else if (socketFed) return {};
      const changed = {};
      for (const [id, value] of Object.entries(vars)) {
        if (!XP_ID.test(id)) continue;
        store[id] = value; changed[id] = value;
      }
      if (Object.keys(changed).length) for (const fn of listeners) { try { fn(changed); } catch { /* one bad frame never stops the rest */ } }
      return changed;
    },
    snapshot() { return { ...store }; },
    socketFed() { return socketFed; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// Is this iframe src one we may hand Crosspoint values to? Same origin as the screen, and not via the fetch proxy
// (proxied pages are third-party content served from our origin).
export function bridgeable(src, origin, useProxy) {
  if (!src || useProxy) return false;
  try {
    const u = new URL(src, origin + '/');
    return u.origin === origin && !u.pathname.startsWith('/api/proxy/');
  } catch { return false; }
}

export function postVars(win, vars, origin) {
  if (!win || !vars || !Object.keys(vars).length) return false;
  try { win.postMessage({ bs: 'vars', v: 1, vars }, origin); return true; } catch { return false; }
}

// One bridge per screen window.
export const xpVars = createXpVarsBridge();

// Fallback (10 Oct 2026): the layout editor, previews (?preview=1, which never register a screen and so never get a
// variable_snapshot) had no xp:* values at all — empty travel tiles, SERVER clock badge. While anything that needs xp:*
// is mounted and no screen socket has fed the store, poll the read-only GET /api/xp-vars (login / screen gated since 30 Nov 2026) every 5 s and publish
// only changed values. Stops for good once a socket feeds the store.
let xpUsers = 0, xpTimer = null;
const xpLast = {};
function xpTick() {
  if (xpVars.socketFed() || typeof fetch !== 'function') return;
  // 30 Nov 2026: /api/xp-vars needs a BS login, a studio API key or a registered screen — send the screen id when on
  // /screen/<id> (previews) and the BS login when there is one (layout editor). Same-origin Referer also covers screens.
  const m = typeof location !== 'undefined' ? /^\/screen\/([0-9a-fA-F-]{8,64})\/?$/.exec(location.pathname) : null;
  let tok = null; try { tok = localStorage.getItem('broadcast_token'); } catch { tok = null; }
  fetch('/api/xp-vars' + (m ? '?screen=' + encodeURIComponent(m[1]) : ''), { cache: 'no-store', headers: tok ? { Authorization: 'Bearer ' + tok } : {} }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j || !j.variables || xpVars.socketFed()) return;
    const ch = {};
    for (const [id, v] of Object.entries(j.variables)) { const k = JSON.stringify(v); if (xpLast[id] !== k) { xpLast[id] = k; ch[id] = v; } }
    if (Object.keys(ch).length) xpVars.publish(ch, 'poll');
  }).catch(() => {});
}
export function ensureXpFallback() {
  xpUsers++;
  if (!xpTimer && typeof window !== 'undefined') { xpTimer = setInterval(xpTick, 5000); setTimeout(xpTick, 1500); }
  let done = false;
  return () => { if (done) return; done = true; if (--xpUsers <= 0) { xpUsers = 0; clearInterval(xpTimer); xpTimer = null; } };
}
