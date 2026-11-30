/* NAR screen package — shared runtime (plain script, no modules; works from file:// in OBS too).
   Same model as the SideLiner's runtime (player/sideliners/js/sl.js):
   - Stage: 1920x1080, or 1080x1920 with ?format=portrait / a frame taller than wide. Scaled to fit the frame.
   - Time (v3): STUDIO time from Crosspoint when it is available, otherwise Broadcast Studio server time, otherwise the PC.
       1. Server: /api/time, 5 samples, lowest RTT wins, offsets beyond 30 s rejected. Resync every 10 min.
       2. Studio: Broadcast Studio forwards Crosspoint variables to same-origin pages (postMessage {bs:'vars'}).
          xp:studio.clock (crosspoint bs-vars "studioClock") carries bsOffsetMs = BS server clock − Crosspoint studio
          time, measured against <ref>/studio.timecode. Studio time = server time − bsOffsetMs. It is used only while live,
          fresh (< 5 min) and plausible (|offset| ≤ 30 s).
       Badge: XP SYNC (studio) · SERVER · LOCAL. Nothing here invents a time source.
   - Data: Broadcast Studio now-playing only (/api/nowplaying). Ayrshire travel/weather/power comes ONLY through
     Crosspoint, as native BS text modules bound to xp:* variables on the layout's top layer (pages draw the frames).
   - Theme (v3): the backdrop and accents follow the on-air show (themes.json, matched on nowplaying onAir.title) and
     cross-fade at show changes. Falls back to the master guideline palette when off-air, unknown or stale.
     ?show=<key|family> forces one (previews); ?theme=master pins the master palette.
   - Motion: body.in plays everything to rest after fonts load (max 3 s). ?static=1 renders the finished frame. */
(function () {
  var Q = new URLSearchParams(location.search);
  var FMT = (Q.get('format') || '').toLowerCase();
  var PORTRAIT = FMT === 'portrait' || (FMT !== 'landscape' && innerWidth > 0 && innerHeight > 0 && innerWidth / innerHeight < 1);
  var B = document.body;
  if (PORTRAIT) B.classList.add('portrait');
  if (Q.get('static') === '1') B.classList.add('static');
  // v6: inside the NAR studio scene host (host.html) — the host owns the one clock, so pages hide theirs (nar.css) and
  // draw their own xp:* layer (the native BS text modules of their layout, exported to layers/<page>.json).
  var HOSTED = Q.get('hosted') === '1';
  if (HOSTED) B.classList.add('hosted');
  var W = PORTRAIT ? 1080 : 1920, H = PORTRAIT ? 1920 : 1080;

  function fit() {
    var s = Math.min(innerWidth / W, innerHeight / H) || 1;
    B.style.transform = 'translate(' + ((innerWidth - W * s) / 2) + 'px,' + ((innerHeight - H * s) / 2) + 'px) scale(' + s + ')';
  }
  addEventListener('resize', fit); fit();

  var WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MO = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var LDN = null;
  try { LDN = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: 'numeric',
    day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' }); } catch (e) {}
  var WDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  var N = window.NAR = {
    q: Q, portrait: PORTRAIT, W: W, H: H, WD: WD, MO: MO, pad: pad,
    STATION: Q.get('station') || '7719',
    p: function (k, d) { var v = Q.get(k); return v == null || v === '' ? (d == null ? '' : d) : v; },
    el: function (id) { return document.getElementById(id); },
    esc: function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); },
    decode: function (s) { var t = document.createElement('textarea'); t.innerHTML = String(s == null ? '' : s); return t.value; },

    // ---------- time ----------
    off: 0, synced: false,
    xp: null,       // {off, at, ref, exact, refSynced} from xp:studio.clock
    xpLive: function () { var x = N.xp; return !!(x && N.synced && Date.now() - x.at < 5 * 60000 && Math.abs(x.off) <= 30000); },
    now: function () { return Date.now() + N.off - (N.xpLive() ? N.xp.off : 0); },
    clockSource: function () { return N.xpLive() ? 'xp' : N.synced ? 'server' : 'local'; },
    badge: function () {
      var src = N.clockSource(), txt = src === 'xp' ? 'XP sync' : src === 'server' ? 'Server' : 'Local';
      var title = src === 'xp' ? 'Crosspoint studio time (' + (N.xp.ref || '?') + ')' : src === 'server' ? 'Broadcast Studio server time; Crosspoint studio time not available' : 'This PC\'s clock';
      document.querySelectorAll('.src').forEach(function (s) {
        var c = 'src ' + (src === 'xp' ? 'xp' : src === 'server' ? 'sync' : 'local');
        if (s.className !== c) s.className = c;
        if (s.textContent !== txt) s.innerHTML = '<b></b><span>' + txt + '</span>';
        s.title = title;
      });
    },
    wall: function (ms) {
      if (!LDN) { var d = new Date(ms); return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), s: d.getSeconds(), wd: d.getDay() }; }
      var o = {}; LDN.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
      return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, wd: WDS.indexOf(o.weekday) };
    },
    hhmm: function (ms) { var w = N.wall(ms); return pad(w.h) + ':' + pad(w.mi); },
    dateLine: function (ms) { var w = N.wall(ms); return w.d + ' ' + MO[w.mo - 1] + ' ' + w.y; },
    dur: function (ms) {   // h:mm:ss or m:ss
      var t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
      return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
    },
    sync: function () {
      var best = null, n = 0;
      function one() {
        var t0 = performance.now();
        return fetch(N.p('time', '/api/time'), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
          var t1 = performance.now(), srv = Number(j && j.now), rtt = t1 - t0;
          if (!isFinite(srv) || srv < 1e12) throw 0;
          var s = { rtt: rtt, off: srv + rtt / 2 - Date.now() };
          if (!best || s.rtt < best.rtt) best = s;
        }).catch(function () {});
      }
      function next() { return n++ >= 5 ? Promise.resolve() : one().then(next); }
      return next().then(function () {
        if (best && Math.abs(best.off) <= 30000) { N.off = best.off; N.synced = true; } else { N.off = 0; N.synced = false; }
        N.badge();
      });
    },
    // second ticker: rAF plus a 250 ms fallback (rAF pauses in background iframes; a wall clock never sits on --:--)
    ticks: [],
    onSecond: function (fn) { N.ticks.push(fn); },
    _last: -1,
    _tick: function () { var sec = Math.floor(N.now() / 1000); if (sec !== N._last) { N._last = sec; var t = sec * 1000, w = N.wall(t); N.ticks.forEach(function (f) { try { f(t, w); } catch (e) { console.error(e); } }); } },

    // ---------- LED dial ----------
    dial: function (svg) {
      var h = '', i, a, R = 356, RH = 392;
      for (i = 0; i < 12; i++) { a = i / 12 * 2 * Math.PI; h += '<circle class="hm" cx="' + (400 + RH * Math.sin(a)).toFixed(1) + '" cy="' + (400 - RH * Math.cos(a)).toFixed(1) + '" r="8"/>'; }
      for (i = 0; i < 60; i++) { a = i / 60 * 2 * Math.PI; h += '<circle class="sd' + (i % 5 ? '' : ' q') + '" cx="' + (400 + R * Math.sin(a)).toFixed(1) + '" cy="' + (400 - R * Math.cos(a)).toFixed(1) + '" r="' + (i % 5 ? 9.5 : 11) + '"/>'; }
      svg.setAttribute('viewBox', '0 0 800 800'); svg.innerHTML = h;
      var dots = Array.prototype.slice.call(svg.querySelectorAll('.sd')), lit = -2;
      return function (s) {
        if (s === lit) return;
        for (var k = 0; k < 60; k++) { var c = k < s ? 'sd on' : k === s ? 'sd lead' : 'sd' + (k % 5 ? '' : ' q'); if (dots[k].getAttribute('class') !== c) dots[k].setAttribute('class', c); }
        lit = s;
      };
    },

    // ---------- feeds ----------
    feeds: {},
    feed: function (name, url, everyMs, maxAgeMs, cb) {
      var f = N.feeds[name] = { data: null, at: 0, maxAge: maxAgeMs };
      function go() {
        fetch(url, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function (d) { f.data = name === 'np' && N.fixNp ? N.fixNp(d) : d; f.at = Date.now(); }).catch(function () {})
          .then(function () { try { cb && cb(N.fresh(name) ? f.data : null); } catch (e) { console.error(e); } setTimeout(go, everyMs); });
      }
      go();
      return f;
    },
    fresh: function (name) { var f = N.feeds[name]; return !!(f && f.data && Date.now() - f.at <= f.maxAge); },
    get: function (name) { return N.fresh(name) ? N.feeds[name].data : null; },
    // v3: no direct third-party feeds (weather, news, warnings and schedule fetches removed). Ayrshire data = Crosspoint.
    nowplaying: function (cb) { return N.feed('np', '/api/nowplaying/' + N.STATION, 15000, 90000, function (d) { N.autoTheme(d); cb && cb(d); }); },

    // ---------- Crosspoint variables (forwarded by Broadcast Studio; inert until it does) ----------
    xpv: {}, _xpCbs: [],
    onXp: function (fn) { N._xpCbs.push(fn); },
    _xpIn: function (vars) {
      Object.keys(vars).forEach(function (id) {
        if (!/^xp:/.test(id)) return;
        var raw = vars[id], v = raw && typeof raw === 'object' && 'liveness' in raw ? raw : { value: raw, liveness: 'live' };
        N.xpv[id] = { value: v.value, liveness: v.liveness, at: Date.now() };
        if (id === N.p('xpclock', 'xp:studio.clock')) {
          var c = v.value;
          N.xp = v.liveness === 'live' && c && typeof c.bsOffsetMs === 'number' && isFinite(c.bsOffsetMs)
            ? { off: c.bsOffsetMs, at: Date.now(), ref: c.ref || null, exact: !!c.exact, refSynced: !!(c.refClock && c.refClock.synced) } : null;
          N._last = -1; N.badge();
        }
        if (id === N.p('xpmic', 'xp:desk.mic-live') || id === N.p('xponair', 'xp:studio.onair')) N.airState();
        N._xpCbs.forEach(function (f) { try { f(id, N.xpv[id]); } catch (e) { console.error(e); } });
      });
    },

    // ---------- real ON AIR / mic-live (v4) ----------
    // The red "On air" tag is steady by default (the station is on air). Its dot pulses ONLY on a real mic-live from
    // Crosspoint (desk.mic-live via bs-vars); studio.onair = false dims it to "Off air". No data or stale data (> 2 min,
    // not live) = steady tag, never a fake blink.
    _xpFresh: function (id) { var x = N.xpv[id]; return x && x.liveness === 'live' && Date.now() - x.at < 120000 ? x.value : undefined; },
    airState: function () {
      var mic = N._xpFresh(N.p('xpmic', 'xp:desk.mic-live')), oa = N._xpFresh(N.p('xponair', 'xp:studio.onair'));
      var micLive = mic === true || !!(mic && typeof mic === 'object' && mic.micLive === true);
      var offAir = oa === false || !!(oa && typeof oa === 'object' && oa.onAir === false);
      B.classList.toggle('mic-live', micLive && !offAir); B.classList.toggle('xp-offair', offAir);
      Array.prototype.forEach.call(document.querySelectorAll('.tag.live'), function (t) {
        var tn = t.lastChild; if (!tn || tn.nodeType !== 3) return;
        if (!t._on) t._on = tn.nodeValue;
        tn.nodeValue = offAir ? 'Off air' : micLive ? 'Mic live' : t._on;
      });
    },
    // (times: prefer the epoch-ms copies — bs-vars scrubs digit runs, so ISO dates arrive withheld)
    // Myriad now-playing via Crosspoint (xp:myriad.nowplaying), preferred over broadcast.radio when live + fresh.
    myriad: function () {
      var m = N._xpFresh(N.p('xpnp', 'xp:myriad.nowplaying')), c = m && m.current;
      if (!c || !c.title || c.state === 'completed') return null;
      if (c.type !== 'song') return null;   // jingles / links / adverts never reach a screen as 'now playing'
      var music = true;
      return { title: c.title, artist: c.artist || '', art: '', music: music, started: (typeof c.startedAtMs === 'number' ? c.startedAtMs : Date.parse(c.startedAt)) || 0,
               endsAt: (typeof c.endsAtMs === 'number' ? c.endsAtMs : Date.parse(c.endsAt)) || 0, next: m.next && m.next.title ? { title: m.next.title, artist: m.next.artist || '' } : null, src: 'myriad' };
    },
    segueIn: function () { var t = N.myriad(); return t && t.endsAt ? Math.max(0, Math.round((t.endsAt - N.now()) / 1000)) : null; },

    // ---------- show theme ----------
    themes: null, themeKey: null,
    _themeVars: function (f) {
      var r = document.documentElement.style;
      r.setProperty('--t1', f.stops[0]); r.setProperty('--t2', f.stops[1]); r.setProperty('--t3', f.stops[2]);
      r.setProperty('--accent', f.accent); r.setProperty('--panel', f.panel); r.setProperty('--b1a', f.dark === false ? '.36' : '.5');
    },
    themeFor: function (title) {
      var T = N.themes; if (!T) return null;
      var t = String(title || '').toLowerCase();
      if (!t) return null;
      for (var k in T.shows) {
        var sh = T.shows[k];
        for (var i = 0; i < sh.match.length; i++) { try { if (new RegExp(sh.match[i], 'i').test(t)) return k; } catch (e) {} }
      }
      return null;
    },
    setTheme: function (key) {   // show key, family key, or null for the master palette
      var T = N.themes; if (!T) return;
      var fam = (T.shows[key] && T.shows[key].family) || (T.families[key] ? key : T['default']);
      var f = T.families[fam] || T.families[T['default']];
      var k = (T.shows[key] ? key : fam);
      if (k === N.themeKey) return;
      N.themeKey = k; N._themeVars(f);
      B.setAttribute('data-show', T.shows[key] ? key : ''); B.setAttribute('data-theme', fam);
    },
    autoTheme: function (np) {
      if (!N.themes || Q.get('show') || Q.get('theme') === 'master') return;
      var on = np && np.onAir && np.onAir.title;   // offAir = no current track item (links, ads); the show is still on
      N.setTheme(on ? N.themeFor(on) : null);
    },

    // "Saturday Afternoon - with Paul Harper" -> {name, host}
    show: function (t) {
      t = String(t || '').trim(); var m = t.match(/^(.*?)\s+[-–—]\s+(?:with\s+)?(.+)$/i);
      return m ? { name: m[1], host: m[2] } : { name: t, host: '' };
    },
    // Track text: never empty; hide on stale/off-air
    track: function (np) { var my = N.myriad(); if (my) return my; return np && !np.offAir && np.title ? { title: np.title, artist: np.artist || '', art: np.artwork || '', music: np.isMusic !== false, started: Date.parse(np.startedAt) || 0 } : null; },

    // ---------- text fitting ----------
    shrink: function (el, min) {
      if (!el) return; el.style.fontSize = '';
      var fs = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollWidth > el.clientWidth + 1 && fs > (min || 24)) { fs -= 2; el.style.fontSize = fs + 'px'; }
    },
    _fit: [],
    setText: function (el, txt, min) { if (!el) return false; if (N._fit.indexOf(el) < 0) N._fit.push(el); el._min = min; if (el.textContent === txt) return false; el.textContent = txt; N.shrink(el, min); return true; },
    refit: function () { N._fit.forEach(function (el) { N.shrink(el, el._min); }); },
    swap: function (el) { if (!el) return; el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap'); },

    play: function () { requestAnimationFrame(function () { requestAnimationFrame(function () { B.classList.add('in'); }); }); }
  };

  // Crosspoint variables from the hosting Broadcast Studio screen (same origin only)
  addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.bs !== 'vars' || !e.data.vars || typeof e.data.vars !== 'object') return;
    N._bridgeAt = Date.now();
    N._xpIn(e.data.vars);
  });
  // Opened directly (no Broadcast Studio screen around it, or one with no Crosspoint values yet): read the public
  // read-only xp:* snapshot (GET /api/xp-vars) every 5 s, changed values only. Stops as soon as BS forwards vars.
  N._bridgeAt = 0; var xpSeen = {};
  // 30 Nov 2026: /api/xp-vars needs a BS login, a studio API key or a registered screen. Pages hosted on a BS screen
  // (kiosk or ?preview=1, possibly nested: screen → host.html → scene) pass that screen's id; ?bs_screen=<id> also works.
  function xpScreen() {
    var id = N.p('bs_screen', ''); if (/^[0-9a-fA-F-]{8,64}$/.test(id)) return id;
    var w = window;
    for (var i = 0; i < 4; i++) {
      try { var m = /^\/screen\/([0-9a-fA-F-]{8,64})\/?$/.exec(w.location.pathname); if (m) return m[1]; } catch (e) { return ''; }
      if (w.parent === w) break; w = w.parent;
    }
    return '';
  }
  function xpUrl() {
    var u = N.p('xpvars', '/api/xp-vars'), sid = xpScreen();
    return sid ? u + (u.indexOf('?') < 0 ? '?' : '&') + 'screen=' + encodeURIComponent(sid) : u;
  }
  function xpPoll() {
    if (N._bridgeAt) return;
    fetch(xpUrl(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.variables || N._bridgeAt) return;
      var ch = {}, n = 0;
      Object.keys(j.variables).forEach(function (id) { var k = JSON.stringify(j.variables[id]); if (xpSeen[id] !== k) { xpSeen[id] = k; ch[id] = j.variables[id]; n++; } });
      if (n) N._xpIn(ch);
    }).catch(function () {});
  }
  setTimeout(function () { xpPoll(); setInterval(xpPoll, 5000); }, 4000);
  setInterval(N.badge, 15000);
  setInterval(function () { N.airState && N.airState(); }, 30000);   // stale mic/on-air data ages out to the steady tag   // the studio offset ages out → badge falls back honestly

  // themes: load the map; ?show= forces a show/family (previews), otherwise the nowplaying feed drives it
  if (Q.get('static') === '1' || Q.get('show')) document.documentElement.classList.add('static-theme');
  fetch(N.p('themes', 'themes.json'), { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (T) {
    if (!T || !T.families) return;
    N.themes = T;
    if (Q.get('show')) N.setTheme(Q.get('show'));
    else if (Q.get('theme') !== 'master') N.autoTheme(N.get('np'));
  }).catch(function () {});

  // ---------- show times (v7.2, 11 Oct 2026) ----------
  // broadcast.radio's start_tza/end_tza (what BS /api/nowplaying passes on as onAir/next start/end) are the station
  // WALL-CLOCK time labelled as UTC: Ayrshire Insights 10:00 BST arrives as 10:00Z and shows as 11:00. Until the BS server
  // fix (src/nowplaying.js, marks tzFixed:true) is running, the studio scene hosts convert them back to real instants.
  // Hosted (studio) pages only, so other walls are unchanged; never applied twice (tzFixed / _tz).
  function lonOff(ms) { var w = N.wall(ms); return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000; }
  function wallToInstant(W) { return W - lonOff(W - lonOff(W)); }
  N.fixNp = function (d) {
    if (!HOSTED || !d) return d;
    ['onAir', 'next'].forEach(function (k) {
      var s = d[k]; if (!s || s.tzFixed || s._tz) return;
      if (typeof s.start === 'number') s.start = wallToInstant(s.start);
      if (typeof s.end === 'number') s.end = wallToInstant(s.end);
      s._tz = 1;
    });
    return d;
  };

  // ---------- xp layer (hosted pages): the layout's native text modules, drawn here from N.xpv ----------
  // Same geometry and styling as Broadcast Studio's TextModule on a 1920x1080 screen (48x48 grid = 40 x 22.5 px cells,
  // 1rem = 16px, padding/align/vertAlign/whiteSpace/overflow hidden). Values bind by variable_id; nothing else.
  N.hosted = HOSTED;
  N.xpLayer = function (mods) {
    var root = document.createElement('div'); root.className = 'xplayer';
    root.style.cssText = 'position:absolute;left:0;top:0;width:' + W + 'px;height:' + H + 'px;pointer-events:none;z-index:50';
    var cw = W / 48, ch = H / 48, rem = function (v, d) { v = String(v == null ? d : v); var m = /^([\d.]+)rem$/.exec(v); return m ? (+m[1] * 16) + 'px' : v; };
    var VA = { top: 'flex-start', center: 'center', bottom: 'flex-end' }, HA = { left: 'flex-start', center: 'center', right: 'flex-end' };
    var bound = [];
    (mods || []).forEach(function (m) {
      if (!m || m.type !== 'text' || !m.config) return; var c = m.config;
      var box = document.createElement('div'), sp = document.createElement('span');
      // v7: a hosted page can re-place its xp modules (N.xpMap: px box in, {x, y, w, h, f = font scale} out)
      var r = { x: m.x * cw, y: m.y * ch, w: m.w * cw, h: m.h * ch, f: 1 }; if (N.xpMap) r = Object.assign(r, N.xpMap(r, m) || {});
      var fs = rem(c.fontSize, '1.5rem'); if (r.f !== 1 && /px$/.test(fs)) fs = (parseFloat(fs) * r.f).toFixed(2) + 'px';
      box.style.cssText = 'position:absolute;display:flex;box-sizing:border-box;left:' + r.x + 'px;top:' + r.y + 'px;width:' + r.w + 'px;height:' + r.h + 'px;' +
        'background:' + (c.background || 'transparent') + ';color:' + (c.color || '#fff') + ';text-align:' + (c.align || 'center') + ';align-items:' + (VA[c.vertAlign] || 'center') +
        ';justify-content:' + (HA[c.align] || 'center') + ';padding:' + rem(c.padding, '1rem') + ';overflow:' + (c.overflow || 'hidden');
      sp.style.cssText = 'font-size:' + fs + ';font-weight:' + (c.fontWeight || '700') + ';font-family:' + (c.fontFamily || 'inherit') + ';letter-spacing:' + (c.letterSpacing || '0') +
        ';line-height:' + (c.lineHeight || '1.2') + ';text-transform:' + (c.textTransform || 'none') + ';white-space:' + (c.whiteSpace || 'nowrap') + ';font-style:normal';
      sp.textContent = c.text || ''; box.appendChild(sp); root.appendChild(box);
      if (c.variable_id) bound.push({ id: c.variable_id, el: sp, dflt: c.text || '' });
    });
    B.appendChild(root);
    function paint(id) { bound.forEach(function (b) { if (id && b.id !== id) return; var x = N.xpv[b.id], v = x ? x.value : undefined; var t = v == null || typeof v === 'object' ? (v === undefined ? b.dflt : '') : String(v); if (b.el.textContent !== t) b.el.textContent = t; }); }
    paint(); N.onXp(function (id) { paint(id); });
    return root;
  };
  if (HOSTED) {
    var base = (location.pathname.split('/').pop() || '').replace(/\.html$/, '');
    fetch('layers/' + base + '.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.modules) N.xpLayer(j.modules); }).catch(function () {});
  }

  requestAnimationFrame(function loop() { N._tick(); requestAnimationFrame(loop); });
  setInterval(N._tick, 250);
  var booted = false;
  N.boot = function () { if (booted) return; booted = true; N._last = -1; N.play(); };
  setTimeout(N.boot, 3000);
  Promise.all([N.sync(), document.fonts ? document.fonts.ready : 0]).then(function () { N.refit(); setTimeout(N.boot, 150); });
  if (document.fonts) document.fonts.addEventListener('loadingdone', function () { N.refit(); });
  setInterval(N.sync, 10 * 60000);
})();
