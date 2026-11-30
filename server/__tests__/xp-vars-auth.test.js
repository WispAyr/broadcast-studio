/**
 * GET /api/xp-vars access (30 Nov 2026): anonymous → 401; BS login / studio API key / registered screen → allowed.
 */
const { authorizeXpVars, screenFromReferer } = require('../src/lib/xp-vars-auth');

const STUDIO = 'c916d613-d5c1-4beb-8db2-14da3a228c74';
const OTHER = '11111111-2222-3333-4444-555555555555';
const SCREEN = 'b7efea8b-c54f-4dad-94f7-fa1c0ebf7836';
const FOREIGN_SCREEN = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const HOST = 'broadcast.studio.wispayr.online';

const deps = {
  verifyJwt: (t) => { if (t === 'good-admin') return { id: 1, role: 'super_admin' }; if (t === 'good-user') return { id: 2, role: 'producer', studio_id: STUDIO }; if (t === 'other-user') return { id: 3, role: 'producer', studio_id: OTHER }; throw new Error('bad'); },
  authenticateApiKey: (req) => (req.headers['x-api-key'] === 'k-studio' ? { studio_id: STUDIO } : req.headers['x-api-key'] === 'k-other' ? { studio_id: OTHER } : null),
  screenStudio: (id) => (id === SCREEN ? STUDIO : id === FOREIGN_SCREEN ? OTHER : null),
};
const req = (headers = {}, query = {}) => ({ headers: { host: HOST, ...headers }, query });

describe('xp-vars auth', () => {
  test('anonymous → 401', () => {
    expect(authorizeXpVars(req(), STUDIO, deps)).toMatchObject({ ok: false, status: 401 });
  });
  test('bad bearer token alone → 401', () => {
    expect(authorizeXpVars(req({ authorization: 'Bearer nope' }), STUDIO, deps)).toMatchObject({ ok: false, status: 401 });
  });
  test('BS login: super_admin or a user of the studio', () => {
    expect(authorizeXpVars(req({ authorization: 'Bearer good-admin' }), STUDIO, deps)).toMatchObject({ ok: true, via: 'user' });
    expect(authorizeXpVars(req({ authorization: 'Bearer good-user' }), STUDIO, deps)).toMatchObject({ ok: true, via: 'user' });
    expect(authorizeXpVars(req({ authorization: 'Bearer other-user' }), STUDIO, deps)).toMatchObject({ ok: false, status: 403 });
  });
  test('studio API key', () => {
    expect(authorizeXpVars(req({ 'x-api-key': 'k-studio' }), STUDIO, deps)).toMatchObject({ ok: true, via: 'api_key' });
    expect(authorizeXpVars(req({ 'x-api-key': 'k-other' }), STUDIO, deps)).toMatchObject({ ok: false, status: 403 });
  });
  test('registered screen via ?screen=, X-BS-Screen, or same-host /screen/<id> Referer (deployed previews)', () => {
    expect(authorizeXpVars(req({}, { screen: SCREEN }), STUDIO, deps)).toMatchObject({ ok: true, via: 'screen' });
    expect(authorizeXpVars(req({ 'x-bs-screen': SCREEN }), STUDIO, deps)).toMatchObject({ ok: true, via: 'screen' });
    expect(authorizeXpVars(req({ referer: `https://${HOST}/screen/${SCREEN}?preview=1` }), STUDIO, deps)).toMatchObject({ ok: true, via: 'screen' });
    expect(authorizeXpVars(req({ referer: `https://${HOST}/screen/${SCREEN}` }), STUDIO, deps)).toMatchObject({ ok: true, via: 'screen' });
  });
  test('unknown / other-studio screen → 403; a stale bearer beside a good screen id still works', () => {
    expect(authorizeXpVars(req({}, { screen: '00000000-0000-0000-0000-000000000000' }), STUDIO, deps)).toMatchObject({ ok: false, status: 403 });
    expect(authorizeXpVars(req({}, { screen: FOREIGN_SCREEN }), STUDIO, deps)).toMatchObject({ ok: false, status: 403 });
    expect(authorizeXpVars(req({ authorization: 'Bearer expired' }, { screen: SCREEN }), STUDIO, deps)).toMatchObject({ ok: true, via: 'screen' });
  });
  test('Referer must be same host and exactly /screen/<id>', () => {
    expect(screenFromReferer(req({ referer: `https://evil.example/screen/${SCREEN}` }))).toBeNull();
    expect(screenFromReferer(req({ referer: `https://${HOST}/player/nar/host.html?screen=info` }))).toBeNull();
    expect(screenFromReferer(req({ referer: `https://${HOST}/screen/${SCREEN}/x` }))).toBeNull();
    expect(authorizeXpVars(req({ referer: `https://evil.example/screen/${SCREEN}` }), STUDIO, deps)).toMatchObject({ ok: false, status: 401 });
  });
  test('malformed screen id is not accepted', () => {
    expect(authorizeXpVars(req({}, { screen: "x'; drop" }), STUDIO, deps)).toMatchObject({ ok: false, status: 401 });
  });
});
