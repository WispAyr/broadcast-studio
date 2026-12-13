import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { xpVars, ensureXpFallback } from '../lib/xpVarsBridge.js';
import { followDim, loadLevel, opacityFor, DIM_FADE_MS } from '../lib/screenDim.js';

// Black layer over the whole screen page, outside the page's own transform/filter so a display profile never moves it.
// Mounted for the life of the page: the 300 ms fade is CSS and a scene change never remounts it.
export default function ScreenDimLayer({ dimKey }) {
  const [level, setLevel] = useState(() => loadLevel(dimKey));
  useEffect(() => {
    if (!dimKey) return undefined;
    setLevel((cur) => cur ?? loadLevel(dimKey));
    const stopFallback = ensureXpFallback();   // previews / the Middle snapshot get no socket snapshot; the fallback reads the same variable
    const off = followDim({ key: dimKey, bridge: xpVars, onLevel: setLevel });
    return () => { off(); stopFallback(); };
  }, [dimKey]);
  if (!dimKey || typeof document === 'undefined') return null;
  return createPortal(
    <div aria-hidden="true" data-screen-dim={dimKey} style={{ position: 'fixed', inset: 0, background: '#000', pointerEvents: 'none', zIndex: 2147483000,
      opacity: opacityFor(level), transition: 'opacity ' + DIM_FADE_MS + 'ms linear' }} />,
    document.body,
  );
}
