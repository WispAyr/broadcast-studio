// Screen dimming for the player page (Main Wall and Main Studio Middle).
//
// A black layer over the whole page; the level (100 = not dimmed, floor 30) arrives as the Crosspoint variable xp:screens.dim.<key> (crosspoint
// bs-vars adapter, from the studio1.screens.brightness channel), over the screen's socket like every other xp:* value. Scene changes and layout
// swaps happen inside the page and never touch this layer. The last level is kept in localStorage and held when the variable goes null (Crosspoint
// or the adapter down), so a drop never changes how bright the wall is. Display 1 and 2 are dimmed by the Studio Display Kiosk app, not here.

export const DIM_FLOOR = 30;
export const DIM_FADE_MS = 300;
export const DIM_KEYS = ['mainwall', 'middle'];

export const dimVarId = (key) => 'xp:screens.dim.' + key;

// Which dim channel this screen follows: an explicit config.dimKey wins, otherwise the screen's name. Displays 1 and 2 (and everything else) follow none.
export function dimKeyFor(screen) {
  if (!screen || typeof screen !== 'object') return null;
  let cfg = screen.config;
  if (typeof cfg === 'string') { try { cfg = JSON.parse(cfg || '{}'); } catch { cfg = null; } }
  const explicit = cfg && typeof cfg === 'object' ? cfg.dimKey : null;
  if (DIM_KEYS.includes(explicit)) return explicit;
  const name = String(screen.name || '');
  if (/\bdisplay\s*[12]\b/i.test(name)) return null;
  if (/\bmain\s*wall\b/i.test(name)) return 'mainwall';
  if (/\bmiddle\b/i.test(name)) return 'middle';
  return null;
}

// A variable value → a level, or null (null / missing / not a number: keep what we have).
export function levelFromVar(v, floor = DIM_FLOOR) {
  const raw = v && typeof v === 'object' && !Array.isArray(v) ? v.value : v;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.max(floor, Math.min(100, Math.round(raw)));
}

export const opacityFor = (level, floor = DIM_FLOOR) => {
  const l = levelFromVar(level, floor);
  return l == null ? 0 : Math.round((1 - l / 100) * 1000) / 1000;
};

const storeKey = (key) => 'bs:screen-dim:' + key;
export function loadLevel(key, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  try { return key && storage ? levelFromVar(JSON.parse(storage.getItem(storeKey(key)))) : null; } catch { return null; }
}
export function saveLevel(key, level, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  try { if (key && storage && level != null) storage.setItem(storeKey(key), JSON.stringify(level)); } catch { /* storage full or unavailable */ }
}

// Follow one dim variable on an xpVars bridge. onLevel(level) fires on a real change only. Returns an unsubscribe.
export function followDim({ key, bridge, onLevel, storage }) {
  if (!DIM_KEYS.includes(key)) return () => {};
  const id = dimVarId(key);
  let cur = loadLevel(key, storage);
  const take = (vars) => {
    if (!vars || !(id in vars)) return;
    const l = levelFromVar(vars[id]);
    if (l == null || l === cur) return;
    cur = l; saveLevel(key, l, storage); onLevel(l);
  };
  take(bridge.snapshot());
  return bridge.subscribe(take);
}
