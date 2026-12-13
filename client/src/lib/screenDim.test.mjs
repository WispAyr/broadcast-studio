// node --test client/src/lib/screenDim.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createXpVarsBridge } from './xpVarsBridge.js';
import { dimKeyFor, levelFromVar, opacityFor, loadLevel, saveLevel, followDim, dimVarId, DIM_FADE_MS } from './screenDim.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

test('which screens follow a dim channel: the Main Wall and the Middle, by config or by name; Displays 1 and 2 never', () => {
  assert.equal(dimKeyFor({ name: 'NAR — Main Wall' }), 'mainwall');
  assert.equal(dimKeyFor({ name: 'NAR — Main Studio Middle' }), 'middle');
  assert.equal(dimKeyFor({ name: 'NAR — Studio Display 1' }), null);
  assert.equal(dimKeyFor({ name: 'NAR — Studio Display 2' }), null);
  assert.equal(dimKeyFor({ name: 'Anything', config: '{"dimKey":"middle"}' }), 'middle');
  assert.equal(dimKeyFor({ name: 'Anything', config: { dimKey: 'bogus' } }), null);
  assert.equal(dimKeyFor({ name: 'Display 2 Main Wall copy' }), null, 'display 1/2 never double-dim with the kiosk');
  assert.equal(dimKeyFor(null), null);
  assert.equal(dimKeyFor({ name: 'x', config: '{nope' }), null);
});

test('levels: numbers held between the floor and 100; null, text and booleans mean "keep what you have"', () => {
  assert.equal(levelFromVar(70), 70);
  assert.equal(levelFromVar(5), 30);
  assert.equal(levelFromVar(400), 100);
  assert.equal(levelFromVar({ value: 55, liveness: 'live' }), 55);
  for (const bad of [null, undefined, '70', true, NaN, {}, []]) assert.equal(levelFromVar(bad), null);
  assert.equal(opacityFor(100), 0); assert.equal(opacityFor(30), 0.7); assert.equal(opacityFor(null), 0);
  assert.equal(DIM_FADE_MS, 300);
});

test('the last level is remembered and a bad stored value is ignored', () => {
  const s = mem();
  assert.equal(loadLevel('mainwall', s), null);
  saveLevel('mainwall', 64, s);
  assert.equal(loadLevel('mainwall', s), 64);
  s.m.set('bs:screen-dim:middle', '"hello"'); assert.equal(loadLevel('middle', s), null);
  s.m.set('bs:screen-dim:middle', '{broken'); assert.equal(loadLevel('middle', s), null);
});

test('followDim: takes the snapshot, then changes; only its own variable; null (Crosspoint down) holds the level', () => {
  const b = createXpVarsBridge(), s = mem(), seen = [];
  b.publish({ [dimVarId('mainwall')]: 80, [dimVarId('middle')]: 40 });
  const off = followDim({ key: 'mainwall', bridge: b, storage: s, onLevel: (l) => seen.push(l) });
  assert.deepEqual(seen, [80]);
  b.publish({ [dimVarId('middle')]: 35 }); assert.deepEqual(seen, [80], 'the other screen does not move this one');
  b.publish({ [dimVarId('mainwall')]: 60 }); assert.deepEqual(seen, [80, 60]);
  b.publish({ [dimVarId('mainwall')]: 60 }); assert.deepEqual(seen, [80, 60], 'no repeat');
  b.publish({ [dimVarId('mainwall')]: null }); assert.deepEqual(seen, [80, 60], 'null holds the last level');
  assert.equal(loadLevel('mainwall', s), 60, 'kept for the next page load');
  off();
  b.publish({ [dimVarId('mainwall')]: 100 }); assert.deepEqual(seen, [80, 60], 'unsubscribed');
});

test('followDim ignores a key it does not own, and a stored level is not re-announced', () => {
  const b = createXpVarsBridge(), s = mem(), seen = [];
  assert.equal(typeof followDim({ key: 'display1', bridge: b, onLevel: (l) => seen.push(l) }), 'function');
  b.publish({ 'xp:screens.dim.display1': 50 }); assert.deepEqual(seen, []);
  saveLevel('middle', 45, s);
  followDim({ key: 'middle', bridge: b, storage: s, onLevel: (l) => seen.push(l) });
  b.publish({ [dimVarId('middle')]: 45 }); assert.deepEqual(seen, [], 'same as the stored level');
});
