// GET /api/xp-vars access (30 Nov 2026, Ewan: "Put a login on /api/xp-vars").
//
// xp:* now carries studio-only material (Traffic Scotland camera stills under Ewan's own TS API access), so the
// read-only snapshot is no longer anonymous. Allowed, in order:
//   1. a Broadcast Studio login       — Authorization: Bearer <JWT> (super_admin, or a user of that studio)
//   2. a studio API key               — X-API-Key (same keys as /api/studios/:id/variables; must be for that studio)
//   3. a registered screen of that studio — ?screen=<id>, X-BS-Screen: <id>, or (for screen pages already deployed,
//      which call it with no parameters) a same-host Referer of /screen/<id>[?preview=1]. A screen id is already what
//      lets a kiosk / preview render that screen's layout — the same pictures — so this keeps every display and
//      preview working (never lock a display out) while anonymous requests get 401.
// Anything else → 401 (nothing presented) or 403 (presented, but for another studio / unknown screen).
const SCREEN_ID = /^[0-9a-fA-F-]{8,64}$/;

function screenFromReferer(req) {
  const ref = req.headers && (req.headers.referer || req.headers.referrer);
  if (!ref || typeof ref !== 'string') return null;
  let u; try { u = new URL(ref); } catch { return null; }
  const host = String((req.headers && req.headers.host) || '').toLowerCase();
  if (!host || u.host.toLowerCase() !== host) return null;
  const m = /^\/screen\/([0-9a-fA-F-]{8,64})\/?$/.exec(u.pathname);
  return m ? m[1] : null;
}

function presentedScreen(req) {
  const q = req.query && typeof req.query.screen === 'string' ? req.query.screen : '';
  const h = req.headers && typeof req.headers['x-bs-screen'] === 'string' ? req.headers['x-bs-screen'] : '';
  const id = q || h || screenFromReferer(req) || '';
  return id && SCREEN_ID.test(id) ? id : (id ? 'invalid' : null);
}

// deps: { verifyJwt(token) → claims | throws, authenticateApiKey(req) → {studio_id} | null, screenStudio(id) → studio id | null }
function authorizeXpVars(req, studio, deps) {
  const auth = req.headers && req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    let u = null; try { u = deps.verifyJwt(auth.slice(7)); } catch { u = null; }
    if (u && (u.role === 'super_admin' || u.studio_id === studio)) return { ok: true, via: 'user' };
    if (u) return { ok: false, status: 403, error: 'user not authorized for this studio' };
    // a bad/expired token falls through: a screen page may still carry a stale token beside its screen id
  }
  let key = null; try { key = deps.authenticateApiKey(req); } catch { key = null; }
  if (key) return key.studio_id === studio ? { ok: true, via: 'api_key' } : { ok: false, status: 403, error: 'API key not authorized for this studio' };
  const sid = presentedScreen(req);
  if (sid && sid !== 'invalid') {
    let st = null; try { st = deps.screenStudio(sid); } catch { st = null; }
    if (st && st === studio) return { ok: true, via: 'screen' };
    return { ok: false, status: 403, error: 'screen not authorized for this studio' };
  }
  return { ok: false, status: 401, error: 'authentication required (BS login, X-API-Key, or a registered screen)' };
}

module.exports = { authorizeXpVars, screenFromReferer, presentedScreen };
