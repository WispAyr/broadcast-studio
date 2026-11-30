/* NAR flood scenes — shared runtime for flood.html (Flood Watch) and floodmap.html (Flood Impact Map).
   DATA comes only through Crosspoint: xp:flood.watch (siphon layer flood_ayrshire → bs-vars json, the layer's evidence),
   xp:feed.flood (feed health), xp:travel.ferries.headline / xp:travel.rail.headline (existing travel channels).
   ?sample=live|warning (or the host's simulate &sample=1) loads samples/flood-<name>.json instead, labelled SAMPLE.
   CAMERAS: Traffic Scotland CCTV stills (Ewan's official TS feed) arrive through Crosspoint as xp:flood.cam1..3.* —
   STUDIO / INTERNAL screens only, never a public page. Times on screen are UK time, labelled GMT/BST. */
(function () {
  var N = window.NAR, Q = N.q;
  var SAMPLE = Q.get('sample') === '1' ? 'live' : (Q.get('sample') || '');
  var F = window.FLOOD = { sample: SAMPLE, ev: null, at: 0, liveness: null, cb: [], camBase: null, camCfgAt: 0 };

  F.tz = function (ms) {   // GMT in winter, BST in summer — from the wall clock, never assumed
    try { var p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', timeZoneName: 'short' }).formatToParts(new Date(ms || Date.now()));
      var z = p.filter(function (x) { return x.type === 'timeZoneName'; })[0]; return z && /BST|\+1/.test(z.value) ? 'BST' : 'GMT'; } catch (e) { return 'GMT'; }
  };
  F.t = function (ms) { return typeof ms === 'number' && ms > 1e12 ? N.hhmm(ms) + ' ' + F.tz(ms) : '—'; };
  F.ago = function (ms) {
    if (!(typeof ms === 'number' && ms > 1e12)) return '';
    var m = Math.round((N.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min ago';
  };
  F.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  F.on = function (fn) { F.cb.push(fn); if (F.ev) fn(F.ev); };
  function emit() { F.cb.forEach(function (fn) { try { fn(F.ev); } catch (e) { console.error(e); } }); }
  F.xs = function (id) { var x = N.xpv[id]; return x && x.liveness === 'live' && typeof x.value === 'string' ? x.value : ''; };

  // level → colour class
  F.LV = { none: 'clear', alert: 'alert', warning: 'warning', severe: 'severe' };
  F.STATE = { above: 'Above usual', 'near-top': 'Near top', high: 'High', normal: 'Normal', unknown: 'No reading' };

  if (SAMPLE) {
    document.body.classList.add('is-sample');
    fetch('samples/flood-' + SAMPLE.replace(/[^a-z0-9-]/g, '') + '.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j) return;
      // sample times are relative (minutes before now) so a preview always looks current
      var now = Date.now();
      (function fix(o) { if (o && typeof o === 'object') Object.keys(o).forEach(function (k) {
        if (/_ms$/.test(k) && typeof o[k] === 'number' && o[k] < 1e9) o[k] = now - o[k] * 60000; else fix(o[k]); }); })(j.evidence);
      F.ev = j.evidence; F.at = now; F.liveness = 'live'; F.travel = j.travel || {}; emit();
    }).catch(function () {});
  } else {
    N.onXp(function (id, x) {
      if (id === 'xp:flood.watch') { F.ev = x.liveness === 'live' && x.value && typeof x.value === 'object' ? x.value : null; F.liveness = x.liveness; F.at = Date.now(); emit(); }
      else if (/^xp:(travel\.(ferries|rail)\.headline|feed\.flood)$/.test(id)) emit();
    });
  }
  F.travelText = function (k) { return SAMPLE ? (F.travel && F.travel[k]) || '' : F.xs('xp:travel.' + k + '.headline'); };

  // ---------- cameras: Traffic Scotland stills THROUGH CROSSPOINT ----------
  // xp:flood.cam1..3.image = { value: "data:image/jpeg;base64,…" } (siphon "stills" feed → bs-vars kind image), with
  // xp:flood.camN.name / .why / .updated_ms. Nothing here fetches an image URL. ?sample= previews read the stills from
  // samples/flood-stills-local.json if it exists (gitignored, made locally; no TS image is committed to the repo).
  F.cams = function () {
    var out = [];
    if (SAMPLE) return (F.sampleStills || []).slice(0, 3);
    for (var i = 1; i <= 3; i++) {
      var im = N.xpv['xp:flood.cam' + i + '.image'];
      var v = im && im.liveness === 'live' && im.value && typeof im.value === 'object' ? im.value.value : im && typeof im.value === 'string' ? im.value : null;
      if (typeof v !== 'string' || v.indexOf('data:image/jpeg;base64,') !== 0) continue;
      var u = N.xpv['xp:flood.cam' + i + '.updated_ms'];
      out.push({ slot: i, image: v, name: F.xs('xp:flood.cam' + i + '.name'), why: F.xs('xp:flood.cam' + i + '.why'),
        updated_ms: u && u.liveness === 'live' && typeof u.value === 'number' ? u.value : null });
    }
    return out;
  };
  if (SAMPLE) fetch('samples/flood-stills-local.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || !j.items) return; var now = Date.now();
    F.sampleStills = j.items.map(function (s) { return { slot: s.slot, image: s.image, name: s.name, why: s.why, updated_ms: typeof s.updated_ms === 'number' && s.updated_ms < 1e9 ? now - s.updated_ms * 60000 : s.updated_ms }; });
    emit();
  }).catch(function () {});
  // decode before showing (no half-painted still); cached per data URI
  var dec = {};
  F.decoded = function (uri) {
    if (dec[uri]) return dec[uri];
    var im = new Image(); im.src = uri;
    return (dec[uri] = (im.decode ? im.decode() : Promise.resolve()).then(function () { return uri; }, function () { return null; }));
  };
  N.onXp(function (id) { if (/^xp:flood\.cam\d\./.test(id)) emit(); });
})();
