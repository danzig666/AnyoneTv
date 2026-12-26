/* Anyone TV – webOS app.
 * Screens: login → profile picker → channel list (All / Favourites) → playback with a control overlay.
 * On the TV the background service (com.anyonetv.player.service) runs a local HTTP server on port 47800;
 * in a PC browser dev/server.mjs provides the same API on its own address. */
'use strict';
applyI18n(); // i18n.js

var SERVICE_ID = 'com.anyonetv.player.service';
var SERVICE_PORT = 47800;
var IS_TV = typeof window.PalmServiceBridge !== 'undefined';
var BASE = IS_TV ? 'http://127.0.0.1:' + SERVICE_PORT : location.origin;
var USE_PROXY = true; // the CDN sends no CORS headers, so media is fetched through the background service
var ZAP_DELAY = 600;  // ms – wait this long after zapping before asking for a DRM session (their number is limited)
var OV_TIMEOUT = 5000;
var PREVIEW_ON_HOVER = true; // staying on a channel in the list for PREVIEW_DELAY starts a small preview
var PREVIEW_DELAY = 2000;

var KEY = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, BACKSPACE: 8, ESC: 27,
  CH_UP: 33, CH_DOWN: 34, PLAY: 415, PAUSE: 19, PLAY_PAUSE: 10252, STOP: 413, FF: 417, RW: 412,
  INFO: 457, SPACE: 32, I: 73, RED: 403, P: 80, GREEN: 404, YELLOW: 405, GUIDE: 458, G: 71,
};

var $ = function (id) { return document.getElementById(id); };
var video = $('video');
var player = null;
var channels = [];
var epg = {};
var cur = -1;          // index of the playing channel (in channels)
var sel = 0;           // selected row in the current list view (-1 = header)
var tab = 'all';       // 'fav' | 'all'
var headIdx = 0;       // header focus: 0 All, 1 Favourites, 2 Categories, 3 Settings, 5 TV guide, 4 Profile, 6 gear (Settings), 7 Exit
var heartFocus = false;
var mode = 'loading';  // loading | login | profiles | profile | browse | player | guide
var user = null;
var profileId = null;
var profileName = null;
var profileList = [];
var ppIdx = 0;
var playToken = 0;
var zapTimer = null;
var numBuf = '';
var numTimer = null;
var ovTimer = null;
var ovFocus = 'play';  // back | prev | play | next
var serviceBridge = null; // the subscription keeps the background service alive on the TV
var timersStarted = false;
var profileReturn = 'browse';
var streamOn = false;     // is a stream running (or starting) – shown small in the list view
var previewTimer = null;
var resumeOnShow = false, resumePos = 0;
var detailOpen = false;
var restartFocus = false;
var videoFocus = false;   // the mini video is focused (with the description open)

// ---------- helpers ----------
function pad(n) { return (n < 10 ? '0' : '') + n; }
function hhmm(sec) { var d = new Date(sec * 1000); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function nowSec() { return Math.floor(Date.now() / 1000); }
function show(id, on) { $(id).className = on ? '' : 'hidden'; }

function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function toast(msg, info, ms) {
  var t = $('toast');
  t.textContent = msg;
  t.className = info ? 'info' : '';
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { t.className = 'hidden'; }, ms || (info ? 2500 : 8000));
  if (!info) console.error(msg);
}

function api(path, opts) {
  return fetch(BASE + path, opts).then(function (r) {
    return r.json().then(function (j) {
      if (!r.ok) {
        var err = new Error(j && j.error ? j.error : 'HTTP ' + r.status);
        err.needLogin = !!(j && j.needLogin);
        err.refused = j && j.refused;      // OneTV refused the stream: { limit, code }
        if (err.needLogin && mode !== 'login') showLogin(T('A bejelentkezés lejárt, lépj be újra.'));
        throw err;
      }
      return j;
    });
  });
}
function postJson(path, body) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
}
var playId = null;   // the stream last started through /api/play; a stop names it, so a late one cannot close a newer stream
function beaconStop() {
  var url = BASE + '/api/stop' + (playId ? '?id=' + playId : '');
  if (navigator.sendBeacon) navigator.sendBeacon(url);
  else fetch(url, { method: 'POST' });
}

function nowNext(ch) {
  var list = (ch && epg[ch.channelId]) || [];
  var t = nowSec();
  for (var i = 0; i < list.length; i++) {
    if (list[i].start <= t && t < list[i].end) return { now: list[i], next: list[i + 1] || null };
    if (list[i].start > t) return { now: null, next: list[i] };
  }
  return { now: null, next: null };
}
function progress(p) {
  if (!p) return 0;
  return Math.max(0, Math.min(100, ((nowSec() - p.start) / (p.end - p.start)) * 100));
}
// Logos come from the service, which keeps them on the TV. While one is not saved yet it leads to OneTV's image server,
// which has no square logo for some channels (HTTP 500), only a 16:9 one
var logoWide = {};   // logo -> true: use the wide one
function wideLogo(url) {
  return url.charAt(0) === '/' ? url + '?wide=1' : url;
}
function setLogo(img, square) {
  var url = square && logoWide[square] ? wideLogo(square) : square;
  if (url && url.charAt(0) === '/') url = BASE + url;
  if (url && img.getAttribute('src') === url) return; // do not reload (it would flicker)
  img.style.visibility = url ? 'visible' : 'hidden';
  img.onerror = function () {
    if (!logoWide[square] && wideLogo(square) !== square) { logoWide[square] = true; setLogo(img, square); return; }
    delete logoWide[square];   // neither loaded (e.g. no network): start with the square one next time
    img.style.visibility = 'hidden';
  };
  if (url) img.src = url; else img.removeAttribute('src');
}

// ---------- favourites (per profile, stored locally) ----------
function favKey() { return 'favorites:' + (user || '') + ':' + (profileId || 'default'); }
function getFavs() {
  try { return JSON.parse(localStorage.getItem(favKey()) || '[]'); } catch (e) { return []; }
}
function isFav(ch) { return getFavs().indexOf(ch.drmId) >= 0; }
function toggleFav(ch) {
  var f = getFavs();
  var i = f.indexOf(ch.drmId);
  if (i >= 0) f.splice(i, 1); else f.push(ch.drmId);
  try { localStorage.setItem(favKey(), JSON.stringify(f)); } catch (e) {}
}
/** Indexes (in channels) of the channels shown on the current tab. */
/** Categories of a channel (from OneTV's editorial.Categories field), normalised. */
var HIDDEN_CATS = ['Kizárólag HD tartalmak']; // not a genre, most channels are in it
function catsOf(ch) {
  var raw = ch.genres;
  var arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  var out = [];
  arr.forEach(function (x) {
    var n = typeof x === 'string' ? x : x && (x.name || x.value || x.label || x.title || x.id);
    String(n || '').split(/[;,|]/).forEach(function (p) {
      p = p.trim();
      if (p && out.indexOf(p) < 0 && HIDDEN_CATS.indexOf(p) < 0) out.push(p);
    });
  });
  return out.length ? out : ['Egyéb']; // translated when displayed
}
var catCache = null;
/** Category view: { idx: [channel indexes], label: [category per position] } – a channel can be in several categories. */
function catView() {
  if (catCache && catCache.n === channels.length) return catCache;
  var groups = {};
  channels.forEach(function (c, i) { catsOf(c).forEach(function (k) { (groups[k] = groups[k] || []).push(i); }); });
  var names = Object.keys(groups).sort(function (a, b) {
    if (a === 'Egyéb') return 1;
    if (b === 'Egyéb') return -1;
    return a.localeCompare(b, 'hu');
  });
  var idx = [], label = [];
  names.forEach(function (k) { groups[k].forEach(function (i) { idx.push(i); label.push(k); }); });
  catCache = { n: channels.length, idx: idx, label: label, groups: groups, names: names };
  return catCache;
}
// Categories tab (hidden): category buttons on top, the list shows only the selected category
var catSel = null;
try { catSel = localStorage.getItem('catSel'); } catch (e) {}
function curCat() {
  var cv = catView();
  if (!catSel || !cv.groups[catSel]) catSel = cv.names[0] || null;
  return catSel;
}
function setCat(delta) {
  var names = catView().names;
  var i = names.indexOf(curCat());
  catSel = names[Math.max(0, Math.min(names.length - 1, i + delta))];
  try { localStorage.setItem('catSel', catSel); } catch (e) {}
}
function renderChips() {
  var box = $('cat-chips');
  document.body.classList.toggle('cattab', tab === 'cat');
  if (tab !== 'cat') { box.className = 'hidden'; return; }
  box.className = sel === -2 ? 'focus' : '';
  var names = catView().names, c = curCat();
  box.innerHTML = '';
  var onEl = null;
  names.forEach(function (n) {
    var b = document.createElement('span');
    b.className = 'chip' + (n === c ? ' on' : '');
    b.textContent = n;
    b.onclick = function () { catSel = n; try { localStorage.setItem('catSel', n); } catch (e) {} sel = 0; renderList(); schedulePreview(); };
    box.appendChild(b);
    if (n === c) onEl = b;
  });
  // the right panel always starts below the category row, whatever its height
  document.documentElement.style.setProperty('--cat-bottom', $('l-items').getBoundingClientRect().top + 'px');
}
// All channels tab: category filter dropdown (OK on the already active tab)
var catFilter = null, ddOpen = false, ddIdx = 0;
function ddItems() { return [null].concat(catView().names); }
function renderDropdown() {
  var dd = $('cat-dd');
  $('tab-all-name').textContent = catFilter ? T(catFilter) : T('Összes csatorna');
  if (!ddOpen) { dd.className = 'hidden'; return; }
  dd.className = '';
  dd.innerHTML = '';
  ddItems().forEach(function (n, i) {
    var d = document.createElement('div');
    d.className = 'dd-item' + (n === catFilter ? ' on' : '') + (i === ddIdx ? ' focus' : '');
    d.textContent = n ? T(n) : T('Összes csatorna');
    d.onclick = function (ev) { ev.stopPropagation(); ddIdx = i; ddPick(); };
    d.onmouseenter = function () { ddIdx = i; Array.prototype.forEach.call(dd.children, function (x, j) { x.classList.toggle('focus', j === i); }); };
    dd.appendChild(d);
    if (i === ddIdx) setTimeout(function () { d.scrollIntoView({ block: 'nearest' }); }, 0);
  });
}
function openDropdown() {
  ddOpen = true;
  ddIdx = Math.max(0, ddItems().indexOf(catFilter));
  renderDropdown();
}
function closeDropdown() { ddOpen = false; renderDropdown(); }
document.addEventListener('click', function (e) { if (ddOpen && !$('tab-all').contains(e.target)) closeDropdown(); }, true);
function ddPick() {
  catFilter = ddItems()[ddIdx] || null;
  playCat = null;
  ddOpen = false;
  tab = 'all';
  sel = -1; headIdx = 0;                 // the focus stays on the category; Down goes into the list
  detailOpen = false; heartFocus = false;
  renderList();
  schedulePreview();
}
function view(t) {
  t = t || tab;
  if (t === 'all') {
    if (catFilter && catView().groups[catFilter]) return catView().groups[catFilter].slice();
    return channels.map(function (_, i) { return i; });
  }
  if (t === 'cat') return catView().groups[curCat()] || [];
  var f = getFavs();
  var out = [];
  channels.forEach(function (c, i) { if (f.indexOf(c.drmId) >= 0) out.push(i); });
  return out;
}

// ---------- background service (TV only) ----------
function startService() {
  if (!IS_TV) return Promise.resolve();
  return new Promise(function (resolve, reject) {
    var done = false;
    serviceBridge = new PalmServiceBridge();
    serviceBridge.onservicecallback = function (msg) {
      var r = {};
      try { r = JSON.parse(msg); } catch (e) {}
      if (done) return;
      done = true;
      if (r.returnValue === false) reject(new Error(T('Háttérszolgáltatás hiba: ') + (r.errorText || msg)));
      else resolve(r);
    };
    serviceBridge.call('luna://' + SERVICE_ID + '/start', JSON.stringify({ subscribe: true }));
    setTimeout(function () { if (!done) { done = true; reject(new Error(T('A háttérszolgáltatás nem válaszol'))); } }, 15000);
  }).then(function () {
    var tries = 0;
    return (function ping() {
      return api('/api/ping').catch(function (e) {
        if (++tries > 20) throw e;
        return new Promise(function (r) { setTimeout(r, 300); }).then(ping);
      });
    })();
  });
}

// ---------- player engine ----------
function toProxy(uri) {
  var u = new URL(uri, BASE + '/');
  if (u.origin === BASE) return uri;
  return BASE + '/p/' + u.protocol.replace(':', '') + '/' + u.host + u.pathname + u.search;
}

/** Before the next channel Shaka closes the DRM session and waits for its "closed" signal. LG TVs close it in some 40 ms
 *  but never send the signal, so every channel change lost the 1 s limit of that wait. A finished close() is enough. */
function closeSessionsFast() {
  var P = window.MediaKeySession && MediaKeySession.prototype;
  var d = P && Object.getOwnPropertyDescriptor(P, 'closed'), close = P && P.close;
  if (!d || !d.get || !d.configurable || !close) return;
  var closing = new WeakMap();
  P.close = function () { var r = close.apply(this, arguments); closing.set(this, r); return r; };
  Object.defineProperty(P, 'closed', { configurable: true, enumerable: d.enumerable, get: function () {
    var c = d.get.call(this), r = closing.get(this);
    return r ? Promise.race([c, r]) : c;
  } });
}
function initPlayer() {
  shaka.polyfill.installAll();
  if (IS_TV) try { closeSessionsFast(); } catch (e) {}
  if (!shaka.Player.isBrowserSupported()) throw new Error(T('A Shaka Player nem támogatott ezen az eszközön'));
  bindVideo(video);
  return createPlayer();
}
function createPlayer() {
  var p = player = new shaka.Player();
  return p.attach(video).then(function () {
    p.configure({
      drm: { servers: { 'com.widevine.alpha': BASE + '/api/license' } },
      streaming: { bufferingGoal: 20, rebufferingGoal: 2,
        // on short network drops Shaka retries the segments itself
        retryParameters: { maxAttempts: 5, baseDelay: 1000, backoffFactor: 2, fuzzFactor: 0.5, timeout: 20000 } },
    });
    configureVideo();
    var T = shaka.net.NetworkingEngine.RequestType;
    p.getNetworkingEngine().registerResponseFilter(function (type, res) {
      if (type === T.MANIFEST && p === player) growManifest(res);
    });
    p.getNetworkingEngine().registerRequestFilter(function (type, req) {
      if (type === T.MANIFEST && p === player && growing(req.uris[0])) req.uris = req.uris.map(growUrl);
      if (USE_PROXY && (type === T.MANIFEST || type === T.SEGMENT)) req.uris = req.uris.map(toProxy);
      if (type === T.LICENSE) return sessionReady;    // the stream loads while the DRM session is still being set up
    });
    // a replaced player may still send events: ignore them
    p.addEventListener('error', function (e) { if (p === player && refused !== playToken) onPlayerError(e.detail); });
    p.addEventListener('buffering', function (e) {
      if (p !== player) return;
      show('spinner', mode === 'player' && e.buffering);
      if (e.buffering) { startBuffering = starting; return; }
      if (!startBuffering) return;          // also reported once before the stream loads: that is not the start
      startBuffering = false;
      mark('plays');
      var my = playToken;
      setTimeout(function () {
        if (my !== playToken || p !== player) return;
        starting = false;
        p.configure({ streaming: { rebufferingGoal: REBUFFER } });
      }, START_PHASE);
    });
  });
}
function bindVideo(v) {
  function on(type, fn) { v.addEventListener(type, function () { if (v === video) fn(); }); }
  on('playing', function () { if (previewWanted()) setPreviewHidden(false); show('spinner', false); updatePlayBtn(); hasPlayed = true; recoverOk(); });
  on('play', updatePlayBtn);
  on('pause', updatePlayBtn);
  on('ended', onVideoEnded);
}

// On the TV the video element sometimes never opens for the next stream. Shaka then waits forever inside unload()
// and every later channel queues up behind it, so after a time limit both are replaced with new ones.
var PLAYER_LIMIT = 5000;
function withLimit(promise) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { var e = new Error('A videólejátszó nem válaszol'); e.stuck = true; reject(e); }, PLAYER_LIMIT);
    promise.then(function (r) { clearTimeout(t); resolve(r); }, function (e) { clearTimeout(t); reject(e); });
  });
}
function replacePlayer() {
  console.log('player stuck, replacing it');
  var oldP = player, oldV = video;
  video = oldV.cloneNode(false);           // keeps the id, the position and the visibility
  video.volume = oldV.volume;
  video.muted = oldV.muted;
  bindVideo(video);
  oldV.parentNode.replaceChild(video, oldV);
  try { oldV.pause(); oldV.innerHTML = ''; oldV.removeAttribute('src'); oldV.load(); } catch (e) {}   // frees the TV's decoder
  oldP.destroy().catch(function () {});
  return withLimit(createPlayer());
}
/** Closes the running stream. It takes the TV about half a second, so an already empty player is not closed again. */
var emptied = null;      // { p: player, done: promise } from the unload until the next load
function emptyPlayer() {
  var p = player;
  if (!emptied || emptied.p !== p) {
    var e = emptied = { p: p, done: p.unload() };
    e.done.catch(function () { if (emptied === e) emptied = null; });
  }
  return emptied.done;
}
/** Closes the previous stream; only the newest start (my) may replace a stuck player. */
function unloadPlayer(my) {
  var p = player;
  return withLimit(emptyPlayer()).catch(function (e) {
    if (!e.stuck) throw e;
    if (my === playToken && p === player) return replacePlayer();
  });
}

function showPlayerError(err) {
  var code = err && err.code;
  var hint = code === 6001 ? T('\nA böngészőben nincs Widevine.') : '';
  show('spinner', false);
  toast(T('Lejátszási hiba ') + (code || '') + (err && err.message ? ': ' + T(err.message) : '') + hint);
}

// ---------- fault tolerance: automatic restart ----------
// On a network drop or a stalled stream the app restarts the channel by itself instead of only showing an error.
// First try without a new DRM session (retryStreaming), then a full reload with increasing delays,
// because the provider allows only about 2 sessions per ~5 minutes.
var RECOVER_DELAYS = [3, 10, 30, 60, 60, 120];
var recoverTry = 0, recoverTimer = null, lastTime = -1, stallSince = 0, hasPlayed = false;
function recovering() { return recoverTimer != null || recoverTry > 0; }
function recoverOk() {
  if (recoverTry > 0) toast(T('Visszaállt a kapcsolat'), true, 2000);
  recoverTry = 0; clearTimeout(recoverTimer); recoverTimer = null; stallSince = 0;
}
function scheduleRecover(reason, minDelay) {
  if (!streamOn || recoverTimer) return;
  var d = Math.max(minDelay || 0, RECOVER_DELAYS[Math.min(recoverTry, RECOVER_DELAYS.length - 1)]);
  recoverTry++;
  show('spinner', mode === 'player');
  toast(T('{0}. Újracsatlakozás {1} mp múlva…', T(reason || 'Megszakadt az adás'), d), true, Math.min(d, 8) * 1000);
  recoverTimer = setTimeout(doRecover, d * 1000);
}
/** startStream options that continue the current catch-up programme at pos (seconds from its start). */
function cuOpts(pos) {
  return { url: catchupUrl(channels[cur], cu.prog), seek: CU_GUARD_START + pos, seekEpoch: cu.prog.start + pos, keepCu: true };
}
function doRecover() {
  recoverTimer = null;
  if (!streamOn || cur < 0) return;
  if (!navigator.onLine) { scheduleRecover('Nincs internetkapcsolat'); return; }
  if (recoverTry === 1 && player && player.retryStreaming && player.retryStreaming()) { stallSince = 0; return; }
  reloadStream();
}
function reloadStream() {
  var opts = {};
  if (cu) { opts = cuOpts(cu.at); grow = false; }   // the last position: a failed try leaves the player empty
  opts.recover = true;
  startStream(cur, opts);
}
function onPlayerError(err) {
  if (!err) return;
  if (err.severity !== 2) return;                          // only fatal errors (Shaka handles the rest)
  if (err.code === 6001) { showPlayerError(err); return; } // no Widevine: retrying does not help
  if (streamOn) scheduleRecover(); else showPlayerError(err);
}
// stall watchdog: if the stream is on but does not advance for 15 s, restart it
setInterval(function () {
  if (!streamOn || !player || !hasPlayed || video.paused || recoverTimer) { lastTime = -1; stallSince = 0; return; }
  var t = video.currentTime;
  if (t !== lastTime) { lastTime = t; stallSince = 0; if (cu) cu.at = cuPos().pos; return; }
  if (growRanOut()) { growBad = true; recoverTry = recoverTry || 1; reloadStream(); return; }
  if (!stallSince) stallSince = Date.now();
  else if (Date.now() - stallSince > 15000) { stallSince = 0; scheduleRecover('Elakadt az adás'); }
}, 2000);
window.addEventListener('offline', function () { if (streamOn) toast(T('Megszakadt az internetkapcsolat'), true, 4000); });
window.addEventListener('online', function () {
  if (!streamOn || !recovering()) return;
  clearTimeout(recoverTimer); recoverTimer = null; doRecover();
});

/** Immediate start (from the list). */
// ---------- catch-up / start over ----------
// OneTV's catch-up URL is the live URL with start_time/end_time parameters
// (5 minutes before and 10 minutes after the programme, as in the programme data).
var CU_GUARD_START = 300, CU_GUARD_END = 600;
var cu = null;          // { prog } during catch-up playback, otherwise null
var cuTimer = null;
function isoSec(sec) { return new Date(sec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'); }
function catchupUrl(ch, p) {
  // built by hand so that the colons are not encoded (OneTV's URLs do not encode them either)
  var parts = ch.manifestUrl.split('?');
  var keep = (parts[1] || '').split('&').filter(function (kv) { return kv && !/^(start_time|end_time)=/.test(kv); });
  // for a programme that is still running, end the request now: with a future end_time the stream is a live one
  // whose seek window is only about a minute, so a seek minutes back was clamped to near the live edge
  // (such a recording is then kept growing, see growManifest)
  var end = catchupEnd(p);
  return parts[0] + '?start_time=' + isoSec(p.start - CU_GUARD_START) + '&end_time=' + isoSec(end) +
    (keep.length ? '&' + keep.join('&') : '');
}
function catchupEnd(p) { return Math.min(p.end + CU_GUARD_END, nowSec() - LIVE_DELAY_TOP); }

// The recording of a running programme ends at the moment it was asked for. Loading the next part as a new stream made a
// break and used a DRM session each time, so the player is told that the recording is a live one and asks for its manifest
// again and again, each time with a later end_time. Once the whole programme is there, it is a finished recording.
var GROW_MAX = 30, GROW_MIN = 5;        // seconds between two manifests
var grow = false;                       // off after a failure: then the parts are loaded one after the other
var growBad = false;                    // it did not work: not tried again until the app is restarted
var growEnd = 0, growNext = 0;          // end of the newest manifest (epoch s), when the next one is due
function growing(uri) {
  return grow && !!cu && uri.indexOf('start_time=' + isoSec(cu.prog.start - CU_GUARD_START)) >= 0;
}
function growUrl(uri) { return uri.replace(/end_time=[^&]*/, 'end_time=' + isoSec(catchupEnd(cu.prog))); }
function growManifest(res) {
  if (!growing(res.uri)) return;
  var m = /end_time=([^&]*)/.exec(res.uri), end = m ? Date.parse(decodeURIComponent(m[1])) / 1000 : 0;
  if (!end) return;
  growEnd = end; growNext = Infinity;
  if (end >= cu.prog.end + CU_GUARD_END) return;             // complete
  var xml = shaka.util.StringUtils.fromUTF8(res.data), tag = /<MPD\b[^>]*>/.exec(xml);
  if (!tag || !/\stype="static"/.test(tag[0]) || !/\savailabilityStartTime="/.test(tag[0])) { grow = false; growBad = true; return; }
  // often enough that the next part is there well before the picture gets to the end of this one
  var cp = cuPos(), left = end - (cu.prog.start + (cp && cp.pos ? cp.pos : cu.at || 0));
  var wait = Math.max(GROW_MIN, Math.min(GROW_MAX, Math.floor(left / 3)));
  growNext = nowSec() + wait;
  var live = tag[0].replace(/\s(mediaPresentationDuration|minimumUpdatePeriod|timeShiftBufferDepth|suggestedPresentationDelay)="[^"]*"/g, '')
    .replace(/\stype="static"/, ' type="dynamic" minimumUpdatePeriod="PT' + wait + 'S"');
  xml = xml.replace(tag[0], function () { return live; });
  var last = xml.lastIndexOf('<Period');                     // its end moves too
  if (last >= 0) xml = xml.slice(0, last) + xml.slice(last).replace(/^<Period\b[^>]*>/, function (t) { return t.replace(/\sduration="[^"]*"/, ''); });
  res.data = shaka.util.StringUtils.toUTF8(xml);
}
/** The growing recording does not reach this moment yet, or would run out before its next part comes. */
function growTooFar(epoch) { return grow && !!cu && growNext !== Infinity && epoch + Math.max(0, growNext - nowSec()) + 8 > growEnd; }
/** The picture stands at the end of the recording because its next part did not come. */
function growRanOut() {
  var cp = grow && nowSec() > growNext + 2 ? cuPos() : null;
  return !!cp && cu.prog.start + cp.pos > growEnd - 8;
}
/** Catch-up of a running programme reaches its end (the moment it was requested): continue from there, or go live if close. */
function onVideoEnded() {
  if (!cu || cur < 0) return;
  var p = cu.prog;
  if (p.end <= nowSec() - 60) return;                 // a finished programme simply ends
  var cp = cuPos(), at = p.start + (cp ? cp.pos : 0);
  if (nowSec() - at < 60) backToLive();
  else playCatchup(cur, p, at - p.start);
}
var FROMSTART_MIN = 60;   // the "from the start" offer appears once the programme has run this many seconds
/** The running programme can be watched from its start (OneTV allows it) and has been on for a while. */
function fromStartOk(p) { return !!(p && !p.filler && (p.so || p.cu) && nowSec() - p.start >= FROMSTART_MIN && nowSec() < p.end); }
/** Player: the "Elejétől" button, in place of ÉLŐ, while watching live. */
function fromStartShown() {
  if (cu || !streamOn || cur < 0 || mode !== 'player' || goLiveShown()) return false;
  var p = nowNext(channels[cur]).now;
  return fromStartOk(p) && progAllowed(p);
}
function canRestart(i) {
  var nn = nowNext(channels[i]);
  return !!(nn.now && (nn.now.so || nn.now.cu));
}
var CU_START_LEAD = 60;   // "from the start" begins this many seconds before the listed start (schedules are not exact)
/** Play the current programme (or an earlier one) from the start; offset = seconds from the listed start. */
function playCatchup(i, p, offset) {
  if (offset == null) offset = -CU_START_LEAD;
  cu = { prog: p, at: offset };
  grow = !growBad;
  startStream(i, { url: catchupUrl(channels[i], p), seek: CU_GUARD_START + offset, seekEpoch: p.start + offset, keepCu: true });
  showOverlay(ovFocus === 'bar' ? 'bar' : 'play');
}
/** From the list: the channel's current programme from the start, full screen. */
function restartFromList(i) {
  var nn = nowNext(channels[i]);
  if (!nn.now) return;
  restartFocus = false;
  if (tab === 'cat' && sel >= 0) playCat = curCat();
  clearTimeout(previewTimer);
  mode = 'player';
  document.body.className = '';
  placePip();
  show('list', false);
  show('detail', false);
  cur = i;
  playCatchup(i, nn.now);
}
function backToLive() {
  cu = null;
  startStream(cur);
  showOverlay(ovFocus === 'bar' ? 'bar' : 'play');
}
/** Wall-clock time (epoch s) of the picture on screen, from the stream itself; null if the stream does not tell it. */
function streamDateAt() {
  try {
    var d = player && player.getPlayheadTimeAsDate && player.getPlayheadTimeAsDate();
    if (!d) return null;
    var s = d.getTime() / 1000, n = nowSec();
    return s > n - 8 * 86400 && s < n + 600 ? s : null;
  } catch (e) { return null; }
}
/** Seek to a wall-clock time inside the loaded stream. Returns false if it is outside the stream's window. */
function seekToEpoch(T, clampOk) {
  if (!player) return false;
  var r = player.seekRange(), D = streamDateAt(), c;
  if (D != null) c = video.currentTime + (T - D);
  else if (cu) c = r.start + CU_GUARD_START + (T - cu.prog.start);   // fallback: the requested 5-minute lead-in
  else return false;
  if (!clampOk && (c < r.start + 2 || c > r.end)) return false;
  video.currentTime = Math.max(r.start + 1, Math.min(r.end - 1, c));
  return true;
}
function curLiveDelay() { return liveDelay(); }
function cuPos() {
  if (!cu || !player) return null;
  var r = player.seekRange();
  var D = streamDateAt();
  var rel = D != null ? D - cu.prog.start : video.currentTime - r.start - CU_GUARD_START;
  return { pos: Math.max(0, rel), dur: cu.prog.end - cu.prog.start, range: r };
}
function seekBy(sec) {
  if (!player) return;
  var r = player.seekRange();
  video.currentTime = Math.max(r.start, Math.min(r.end - 1, video.currentTime + sec));
}
function mmss(sec) { sec = Math.floor(sec); var h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60; return (h ? h + ':' + pad(m) : m) + ':' + pad(sec % 60); }

// Steps of the last channel starts with their times in ms, to see what takes long (readable in the debugger).
var zapTimes = [], zapStart = 0;
function mark(step) {
  if (!step) { zapStart = Date.now(); zapTimes.push({}); if (zapTimes.length > 20) zapTimes.shift(); return; }
  var z = zapTimes[zapTimes.length - 1];
  if (z && !z[step]) z[step] = Date.now() - zapStart;
}
var refused = -1;        // the start whose session was refused: the player's own error about it (no licence) says less
var sessionReady = Promise.resolve();   // the DRM session of the newest start; licence requests wait for it
/** Sets up the DRM session and loads the stream side by side. With opts.sessionAt (while zapping) the video already
 *  loads, but the session is only asked for at that time: a channel that is just passed by uses no session. */
function playAndLoad(ch, opts, my) {
  var p = player, session = sessionReady = new Promise(function (go) {
    setTimeout(go, Math.max(0, (opts.sessionAt || 0) - Date.now()));
  }).then(function () {
    if (my !== playToken) throw new Error('superseded');
    playId = Date.now() + '-' + my;
    return postJson('/api/play', { drmId: ch.drmId, id: playId });
  }).catch(function (e) {
    if (my === playToken) { refused = my; mark('refused'); zapTimes[zapTimes.length - 1].why = e.message; }
    throw e;
  });
  session.then(function () { limitTry = 0; limitUntil = 0; if (my === playToken) mark('session'); }, function () {});
  configureVideo();
  var url = opts.url || ch.manifestUrl;
  emptied = null;
  var load = opts.seek ? p.load(url, opts.seek) : p.load(url);
  load.then(function () { if (my === playToken) mark('loaded'); }, function () {});
  return session.then(function () { return load; }, function (e) {
    if (my === playToken && p === player) emptyPlayer();   // no session: stop loading, report the session's error
    throw e;
  });
}

// ---------- OneTV refuses a new stream ----------
// After many channel changes in a short time OneTV starts no new stream for some minutes. The reason stays on the
// screen with a countdown, then the app tries again by itself. Until then no channel asks OneTV for anything.
var LIMIT_WAITS = [45, 60, 90, 120, 180];   // seconds
var limitUntil = 0, limitTry = 0, limitOpts = null, limitTimer = null, notice = null;
function onRefused(why, opts) {
  if (!why.limit) { showNotice({ code: why.code }); return; }
  limitUntil = Date.now() + LIMIT_WAITS[Math.min(limitTry++, LIMIT_WAITS.length - 1)] * 1000;
  waitForLimit(opts);
}
/** The selected channel starts when the countdown ends. */
function waitForLimit(opts) {
  limitOpts = opts;
  streamOn = true;                         // as while reconnecting: the channel is on, it only has no picture yet
  updatePip();
  show('spinner', false);
  showNotice({ limit: true });
  clearInterval(limitTimer);
  limitTimer = setInterval(function () {
    if (Date.now() < limitUntil) { renderNotice(); return; }
    var o = limitOpts;
    startStream(cur, o);
  }, 500);
}
function showNotice(n) { notice = n; renderNotice(); }
/** Also called when a stream starts or stops. */
function clearNotice() { clearInterval(limitTimer); limitTimer = limitOpts = notice = null; renderNotice(); }
/** The message lies on the picture's place: large in full screen, small in the list and in the TV guide. */
function renderNotice() {
  var on = !!notice && (mode === 'player' || (streamOn && (mode === 'browse' || mode === 'guide')));
  show('notice', on);
  if (!on) return;
  var r = video.getBoundingClientRect(), el = $('notice'), s = Math.max(0, Math.ceil((limitUntil - Date.now()) / 1000));
  el.className = r.width < window.innerWidth * 0.6 ? 'small' : '';
  el.style.left = r.left + 'px'; el.style.top = r.top + 'px'; el.style.width = r.width + 'px'; el.style.height = r.height + 'px';
  $('nt-title').textContent = T(notice.limit ? 'A OneTV most nem indít új csatornát' : 'A OneTV nem engedi elindítani ezt a csatornát');
  $('nt-text').textContent = T(notice.limit ? 'Rövid idő alatt túl sok csatornaváltás történt. Ez a szolgáltató korlátja.' : 'Próbáld meg később, vagy válassz másik csatornát.');
  $('nt-time').textContent = notice.limit ? T('Újrapróbálás: ') + mmss(s) : '';
  $('nt-code').textContent = notice.limit ? '' : T('Hibakód: ') + notice.code;
}

function startStream(i, opts) {
  opts = opts || {};
  var ch = channels[i];
  if (!ch) return;
  if (!opts.keepCu) cu = null;
  if (kidsMode() && !progAllowed(opts.keepCu && cu ? cu.prog : nowNext(ch).now)) {
    cu = null;
    if (mode === 'player') toast(T('Ez a műsor nem gyerekeknek való.'), true, 4000);   // quiet for the list preview
    if (streamOn) stopStream();
    if (mode === 'player') backToList();
    return Promise.resolve();
  }
  clearNotice();
  hasPlayed = false;
  if (chPick && chPick.drmId !== ch.drmId) chPick = null;
  if (!opts.recover) { recoverTry = 0; clearTimeout(recoverTimer); recoverTimer = null; }
  if (typeof closeTracks === 'function') closeTracks();
  var my = ++playToken;
  starting = true; startBuffering = false;
  mark();
  streamOn = true;
  updatePip();
  show('spinner', true);
  try { localStorage.setItem('lastChannel', ch.drmId); } catch (e) {}
  if (Date.now() < limitUntil) {
    if (player) emptyPlayer().catch(function () {});
    waitForLimit(opts);
    return Promise.resolve();
  }
  return unloadPlayer(my)
    .then(function () { if (my === playToken) { mark('unloaded'); return playAndLoad(ch, opts, my); } })
    .then(function () {
      if (my === playToken) { applyQuality(); applyTrackPrefs(); ensurePlaying(); }
      if (my !== playToken || !opts.seek) return;
      if (opts.seekEpoch && streamDateAt() != null && seekToEpoch(opts.seekEpoch, true)) return;
      var r = player.seekRange();
      video.currentTime = Math.min(r.start + opts.seek, r.end - 1);
    })
    .catch(function (e) {
      if (my !== playToken || (e && e.code === 7000) || e.needLogin) return;
      if (e.refused && e.refused.limit) { onRefused(e.refused, opts); return; }
      if (grow && cu && opts.url && (e.category === 3 || e.category === 4)) {   // the player cannot use it as a growing one
        grow = false; growBad = true;
        return startStream(i, opts);
      }
      if (opts.recover && streamOn) {                       // while reconnecting: do not give up
        scheduleRecover('Még nincs kapcsolat');
        return;
      }
      show('spinner', false);
      streamOn = false;
      updatePip();
      if (e.refused) {
        cu = null;
        onRefused(e.refused, opts);
        if (mode !== 'player') toast(T('A OneTV nem engedi elindítani ezt a csatornát') + '\n' + T('Hibakód: ') + e.refused.code);
      }
      else if (opts.url) { toast(T('Ez a műsor nem nézhető vissza (a szolgáltató nem engedi).')); cu = null; }
      else if (e instanceof shaka.util.Error) showPlayerError(e);
      else toast(T('Hiba: ') + T(e.message));
    });
}

/** A PC browser does not allow autoplay with sound before a user gesture: then we start muted
 *  and unmute on the first key press / click. This does not happen on the TV. */
var autoMuted = false;
function ensurePlaying() {
  var pr = video.play();
  if (!pr || !pr.catch) return;
  pr.catch(function (e) {
    if (!e || e.name !== 'NotAllowedError') return;
    video.muted = true;
    autoMuted = true;
    video.play().catch(function () {});
  });
}
function unmuteAfterGesture() {
  if (!autoMuted) return;
  autoMuted = false;
  video.muted = false;
  if (video.paused && streamOn) video.play().catch(function () {});
}
document.addEventListener('keydown', unmuteAfterGesture, true);
document.addEventListener('click', unmuteAfterGesture, true);

function stopStream() {
  recoverTry = 0; clearTimeout(recoverTimer); recoverTimer = null;
  playToken++;
  streamOn = false;
  clearNotice();
  updatePip();
  clearTimeout(zapTimer);
  clearTimeout(previewTimer);
  show('spinner', false);
  if (player) emptyPlayer();
  beaconStop();
}

// ---------- player screen ----------
function openPlayer(i) {
  clearTimeout(previewTimer);
  if (kidsMode() && !progAllowed(nowNext(channels[i]).now)) {
    toast(T('Ez a műsor nem gyerekeknek való.'), true, 4000);
    if (i === cur && streamOn) { stopStream(); renderList(); }
    return;
  }
  videoFocus = false;
  document.body.classList.remove('vfocus');
  if (tab === 'cat' && mode === 'browse' && sel >= 0) playCat = curCat();
  detailOpen = false;
  mode = 'player';
  document.body.className = '';
  placePip();
  show('list', false);
  show('detail', false);
  // if this channel is already playing (preview), do not restart it – no new DRM session needed
  if (!(i === cur && streamOn)) { cur = i; startStream(i); }
  showOverlay('play');
}

/** Back to the list: the stream keeps playing small on the right (no new session). */
function backToList() {
  if (gFrom) { openGuide(true); return; }   // opened from the TV guide: back to the same place there
  closeSide(); show('zapbar', false);
  hideOverlay();
  openBrowse(tab);
}

/** In the list view the video is shown in a small window if a stream is running. */
function updatePip() {
  if (mode === 'guide') { guidePip(); renderGuide(); return; }
  if (mode !== 'browse') return;
  document.body.className = 'browse' + (streamOn ? ' pip' : '') + (videoFocus ? ' vfocus' : '') + (tab === 'cat' ? ' cattab' : '');
  placePip();
}

/** In the list the preview of the previous channel is hidden and silent while another row is selected,
 *  until the new channel actually plays (or the selection returns to the playing channel). */
var pvHidden = false;
function setPreviewHidden(h) {
  if (pvHidden === h) return;
  pvHidden = h;
  video.style.visibility = h ? 'hidden' : '';
  video.volume = h ? 0 : 1;
}
/** Preview: staying on the selected row for PREVIEW_DELAY starts that channel small. */
/** On another channel's row the running preview is hidden. On the tabs it goes on, unless the chosen list does not have its channel. */
function previewWanted() { return mode !== 'browse' || (sel >= 0 ? view()[sel] === cur : view().indexOf(cur) >= 0); }
function updatePreview() {
  if (mode !== 'browse' || !streamOn) return;
  if (!previewWanted()) setPreviewHidden(true);
  else if (hasPlayed) setPreviewHidden(false);      // still loading: shown when it plays
}
function schedulePreview() {
  clearTimeout(previewTimer);
  updatePreview();
  if (!PREVIEW_ON_HOVER || mode !== 'browse' || sel < 0) return;
  var idx = view()[sel];
  if (idx == null || (idx === cur && streamOn)) return;
  previewTimer = setTimeout(function () {
    if (mode !== 'browse' || view()[sel] !== idx) return;
    if (tab === 'cat') playCat = curCat();
    cur = idx;
    startStream(idx);
    renderList();
  }, PREVIEW_DELAY);
}

/** Zap within the current tab; the stream starts only after a short pause. */
/** What we step through while watching: the source tab (or the selected category). */
var playCat = null;
function zapView() {
  if (tab === 'cat' && playCat && catView().groups[playCat]) return catView().groups[playCat];
  var v = view();
  return v.length ? v : view('all');
}
/** False if the current list (e.g. a category) has only this channel: no previous / next then. */
function hasNeighbours() { var v = zapView(); return v.length > 1 && v.indexOf(cur) >= 0; }
function zap(delta) {
  var v = zapView();
  if (v.length === 1 && v[0] === cur) return;   // do not restart the same channel
  var pos = v.indexOf(cur);
  zapTo(pos < 0 ? v[0] : v[(pos + delta + v.length) % v.length]);
}
function zapTo(idx) {
  tlTarget = null;
  clearTimeout(tlTimer);
  cu = null;               // catch-up belongs to the previous channel
  cur = idx;
  clearTimeout(zapTimer);
  if (kidsMode()) {        // the check for blocked programmes comes only once the zapping stops
    playToken++;
    if (player) emptyPlayer();
    show('spinner', true);
    zapTimer = setTimeout(function () { startStream(cur); }, ZAP_DELAY);
  } else startStream(cur, { sessionAt: Date.now() + ZAP_DELAY });
  renderOverlay();
}

function togglePause() {
  if (video.paused) video.play(); else video.pause();
  updatePlayBtn();
}
var ICON_RESTART = '<svg viewBox="0 0 24 24"><path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/></svg>';
var ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
var ICON_PAUSE = '<svg viewBox="0 0 24 24"><path d="M7.5 5h2.6v14H7.5zm6.4 0h2.6v14h-2.6z"/></svg>';
function updatePlayBtn() {
  var want = video.paused ? 'play' : 'pause';
  var b = $('ov-play');
  if (b.getAttribute('data-icon') === want) return;
  b.setAttribute('data-icon', want);
  b.innerHTML = want === 'play' ? ICON_PLAY : ICON_PAUSE;
}
// Previous/next channel: the two neighbour cards are the buttons themselves
var NB_VARIANT = 'a';

// ---------- overlay ----------
function renderOverlay() {
  var ch = channels[cur];
  if (!ch) return;
  var nn = nowNext(ch);
  setLogo($('ov-logo'), ch.logo);
  $('ov-name').textContent = ch.name;
  $('ov-num').textContent = chNum(ch);
  var d = new Date();
  $('ov-clock').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
  if (cu) {
    var cp = cuPos();
    var _t = tlState();
    $('ov-now-tag').textContent = T('VISSZANÉZÉS') + (CU_UI.a && _t ? ' · −' + mmss(Math.max(0, _t.edge - (tlTarget != null ? tlTarget : _t.pos))) : '');
    $('ov-now-tag').className = 'tag cu';
    $('ov-now-title').textContent = cu.prog.title;
    $('ov-now-time').textContent = hhmm(cu.prog.start) + ' – ' + hhmm(cu.prog.end);
    $('ov-next-row').style.visibility = 'hidden';
  } else {
    var _tl = tlState();                              // show the delay while seeking or after a seek inside the live window
    var _p = _tl ? (tlTarget != null ? tlTarget : _tl.pos) : 0;
    if (_tl && _tl.edge - _p >= AT_LIVE) {
      $('ov-now-tag').textContent = T('VISSZANÉZÉS') + ' · −' + mmss(_tl.edge - _p);
      $('ov-now-tag').className = 'tag cu';
    } else {
      $('ov-now-tag').textContent = T('MOST');
      $('ov-now-tag').className = 'tag';
    }
    $('ov-now-title').textContent = nn.now ? nn.now.title : T('Nincs műsoradat');
    $('ov-now-time').textContent = nn.now ? hhmm(nn.now.start) + ' – ' + hhmm(nn.now.end) : '';
    $('ov-next-row').style.visibility = ovFocus === 'bar' ? 'hidden' : '';
    $('ov-next-title').textContent = nn.next ? nn.next.title : '–';
    $('ov-next-time').textContent = nn.next ? hhmm(nn.next.start) : '';
  }
  renderTimeline();
  updatePlayBtn();
  if (!streamOn && ovFocus === 'gear') ovFocus = 'next';
  if ((ovFocus === 'prev' || ovFocus === 'next') && !hasNeighbours()) ovFocus = 'play';   // these buttons are not there
  renderNeighbours();
  ['back', 'prev', 'play', 'next'].forEach(function (k) {
    $('ov-' + k).className = 'ovbtn ' + (k === 'back' ? 'back round' : 'round' + (k === 'play' ? ' big' : '')) + (ovFocus === k ? ' focus' : '');
  });
  var gl = goLiveShown();
  if (!gl && ovFocus === 'golive') ovFocus = 'play';
  $('ov-golive').className = 'ovbtn pill' + (gl ? '' : ' hidden') + (ovFocus === 'golive' ? ' focus' : '');
  var fs = fromStartShown();
  if (!fs && ovFocus === 'fromstart') ovFocus = 'play';
  $('ov-fromstart').className = 'ovbtn pill' + (fs ? '' : ' hidden') + (ovFocus === 'fromstart' ? ' focus' : '');
  $('ov-gear').className = 'ovbtn round side' + (streamOn ? '' : ' hidden') + (ovFocus === 'gear' ? ' focus' : '') + (trkOpen ? ' open' : '');
}
// ---------- timeline (seeking within the programme) ----------
// catch-up indicators: a = LIVE button + badge, b = striped delay, c = hint at the bar
var CU_UI = { a: true, b: false, c: true };
var tlTarget = null;   // target position while seeking (seconds from programme start), otherwise null
var tlTimer = null, tlLast = 0, tlStreak = 0;
var TL_STEPS = [10, 10, 30, 30, 60, 60, 120, 120, 300];
var AT_LIVE = 12;      // closer than this to the live point counts as live (tolerance for stalls / drift)
function tlProg() { return cu ? cu.prog : nowNext(channels[cur]).now; }
function goLiveShown() { if (!CU_UI.a || !cu) return false; var t = tlState(); return !!t && t.edge - t.pos >= AT_LIVE; }
function tlAvailable() { var p = tlProg(); return !!(p && (cu || p.so || p.cu)); }
function tlState() {
  var p = tlProg();
  if (!p) return null;
  var dur = p.end - p.start;
  var live = Math.max(0, Math.min(dur, nowSec() - p.start));
  // edge = where normal live playback sits (live minus the live delay); "behind" is measured from here
  var edge = Math.max(0, live - curLiveDelay());
  var D = cu ? null : streamDateAt();
  // live stream: the player's own live point (end of the seek range, already behind by the live delay) counts as live
  if (D != null && player) { var r = player.seekRange(); edge = Math.max(0, Math.min(live, D + (r.end - video.currentTime) - p.start)); }
  var pos = cu ? (cuPos() ? cuPos().pos : 0) : (D != null ? D - p.start : edge);
  return { p: p, dur: dur, live: live, edge: edge, pos: Math.max(0, Math.min(pos, live)) };
}
function renderTimeline() {
  var t = tlState();
  var bar = $('ov-tl');
  if (!t) { bar.style.visibility = 'hidden'; return; }
  bar.style.visibility = '';
  var avail = tlAvailable();
  if (!avail && ovFocus === 'bar') ovFocus = 'play';
  var pos = tlTarget != null ? tlTarget : t.pos;
  var pct = function (x) { return Math.max(0, Math.min(100, x / t.dur * 100)) + '%'; };
  $('ov-avail').style.width = pct(t.edge);   // available part ends at the (delayed) live point
  $('ov-progress').style.width = pct(pos);
  $('ov-knob').style.left = pct(pos);
  $('ov-mark').style.left = pct(pos); // small white line: current playback position
  var lag = $('ov-lag');                // striped part: how far behind live we are
  lag.style.left = pct(pos); lag.style.width = pct(Math.max(0, t.live - pos));
  lag.style.display = CU_UI.b && t.edge - pos >= AT_LIVE ? '' : 'none';
  var hint = $('ov-hint');
  hint.textContent = CU_UI.c && avail && ovFocus === 'bar' ? T(tlTarget != null ? 'OK: ugrás ide' : '◀ ▶ tekerés') : '';
  var behind = t.edge - pos;
  var atLive = behind < AT_LIVE;
  var lv = $('ov-live');
  lv.style.left = pct(t.edge);
  lv.className = atLive ? 'on' : '';
  var nd = new Date();
  lv.textContent = pad(nd.getHours()) + ':' + pad(nd.getMinutes()); // current time above the live point
  lv.style.display = '';
  var lab = $('ov-tl-label');
  lab.style.left = pct(pos);
  lab.textContent = hhmm(t.p.start + pos);
  bar.className = 'progress tl' + (ovFocus === 'bar' ? ' focus' : '') + (avail ? ' avail' : '') + (tlTarget != null || !atLive ? ' behind' : '');
}
/** Left/right on the timeline: accelerating steps, only moves the marker; OK seeks there. */
function tlScrub(dir) {
  var t = tlState();
  if (!t) return;
  var nowMs = Date.now();
  tlStreak = nowMs - tlLast < 600 ? tlStreak + 1 : 0;
  tlLast = nowMs;
  var step = TL_STEPS[Math.min(tlStreak, TL_STEPS.length - 1)];
  if (tlTarget == null) tlTarget = t.pos;
  tlTarget = Math.max(0, Math.min(t.edge, tlTarget + dir * step));
  clearTimeout(tlTimer);   // the seek happens only on OK (Misi); leaving the timeline cancels it
}
function tlApply() {
  var t = tlState();
  var target = tlTarget;
  tlTarget = null;
  if (!t || target == null) return;
  if (t.edge - target < 5) {                                         // to live
    if (cu) backToLive();
    else { seekToEpoch(t.p.start + t.edge, true); renderOverlay(); }
    return;
  }
  if (cu && growTooFar(t.p.start + target)) playCatchup(cur, t.p, target);
  else if (cu) { seekToEpoch(t.p.start + target, true); renderOverlay(); }
  else if (seekToEpoch(t.p.start + target)) renderOverlay();       // inside the live window (~1 min): no reload
  else playCatchup(cur, t.p, target);                              // further back: load the programme from the start
}

function renderNeighbours() {
  var v = zapView();
  var pos = v.indexOf(cur);
  var n = v.length;
  [['prev', -1], ['next', 1]].forEach(function (d) {
    var el = $('ov-nb-' + d[0]);
    var ch = hasNeighbours() ? channels[v[(pos + d[1] + n) % n]] : null;
    el.style.display = ch ? '' : 'none';
    if (!ch) return;
    setLogo(el.querySelector('img'), ch.logo);
    el.querySelector('.nb-name').textContent = ch.name;
    var nn = nowNext(ch);
    el.querySelector('.nb-prog').textContent = nn.now ? nn.now.title : '';
  });
  if (overlayVisible()) $('ov').className = ovClass();
}
function ovClass() { return 'nb-' + NB_VARIANT + ' f-' + ovFocus; }

function overlayVisible() { return $('ov').className !== 'hidden'; }
function showOverlay(focus) {
  if (csOpen) return;
  show('zapbar', false);
  if (focus) ovFocus = focus;
  $('ov').className = ovClass();
  renderOverlay();
  clearTimeout(ovTimer);
  ovTimer = setTimeout(hideOverlay, trkOpen ? OV_TIMEOUT * 3 : OV_TIMEOUT);
}
function hideOverlay() { clearTimeout(ovTimer); tlTarget = null; closeTracks(); show('ov', false); }
setInterval(function () { if (mode === 'player' && overlayVisible()) renderOverlay(); }, 1000);
function ovActivate(k) {
  k = k || ovFocus;
  if (k === 'back') backToList();
  else if (k === 'prev') zap(-1);
  else if (k === 'next') zap(1);
  else if (k === 'play') togglePause();
  else if (k === 'gear') { if (trkOpen) closeTracks(); else openTracks(); }
  else if (k === 'golive') { tlTarget = null; ovFocus = 'play'; backToLive(); }
  else if (k === 'fromstart') { ovFocus = 'play'; if (fromStartShown()) playCatchup(cur, nowNext(channels[cur]).now); }
  else if (k === 'bar') { if (tlTarget != null) { clearTimeout(tlTimer); tlApply(); } else togglePause(); } // OK on the timeline: seek now, otherwise pause / play
}
$('ov-back').onclick = function () { ovActivate('back'); };
$('ov-prev').onclick = function () { ovFocus = 'prev'; ovActivate('prev'); showOverlay(); };
$('ov-next').onclick = function () { ovFocus = 'next'; ovActivate('next'); showOverlay(); };
$('ov-nb-prev').onclick = function () { ovFocus = 'prev'; ovActivate('prev'); showOverlay(); };
$('ov-nb-next').onclick = function () { ovFocus = 'next'; ovActivate('next'); showOverlay(); };
$('ov-golive').onclick = function () { ovActivate('golive'); showOverlay(); };
$('ov-fromstart').onclick = function () { ovActivate('fromstart'); showOverlay(); };
$('ov-play').onclick = function () { ovFocus = 'play'; ovActivate('play'); showOverlay(); };
document.addEventListener('mousemove', function () { if (mode === 'player' && !csOpen) showOverlay(); });

// ---------- quick zapping: name bar + side channel list ----------
var zbTimer = null;
function showZapbar() {
  var ch = channels[cur]; if (!ch) return;
  var zb = $('zapbar');
  setLogo(zb.querySelector('img'), ch.logo);
  zb.querySelector('.zb-name').textContent = (chNum(ch) ? chNum(ch) + '  ' : '') + ch.name;
  var nn = nowNext(ch);
  zb.querySelector('.zb-prog').textContent = nn.now ? nn.now.title + '  ·  ' + hhmm(nn.now.start) + ' – ' + hhmm(nn.now.end) : '';
  show('zapbar', true);
  clearTimeout(zbTimer);
  zbTimer = setTimeout(function () { show('zapbar', false); }, 3000);
}
var csOpen = false, csIdx = 0, csTimer = null;
function armSide() { clearTimeout(csTimer); csTimer = setTimeout(closeSide, 15000); }
function openSide() {
  hideOverlay(); show('zapbar', false);
  var v = zapView();
  csIdx = Math.max(0, v.indexOf(cur));
  csOpen = true;
  show('chside', true);
  renderSide();
  armSide();
}
function closeSide() { csOpen = false; clearTimeout(csTimer); if ($('chside')) show('chside', false); }
/** Builds the side list (on opening); moving in it only changes the focus, see focusSide(). */
function renderSide() {
  var v = zapView(), box = $('cs-items');
  box.innerHTML = '';
  v.forEach(function (idx, i) {
    var ch = channels[idx], nn = nowNext(ch);
    var r = document.createElement('div');
    r.className = 'cs-row' + (i === csIdx ? ' focus' : '') + (idx === cur ? ' playing' : '');
    var nu = document.createElement('span'); nu.className = 'num'; nu.textContent = chNum(ch); r.appendChild(nu);
    var img = document.createElement('img'); setLogo(img, ch.logo); r.appendChild(img);
    var t = document.createElement('div'); t.className = 'cs-txt';
    var n = document.createElement('div'); n.className = 'cs-name'; n.textContent = ch.name;
    var p = document.createElement('div'); p.className = 'cs-prog'; p.textContent = nn.now ? nn.now.title : '';
    t.appendChild(n); t.appendChild(p); r.appendChild(t);
    r.onclick = function () { csIdx = i; sidePick(); };
    r.onmouseenter = function () {
      if (!pointerMoved()) return;
      csIdx = i; armSide(); markSide();
    };
    box.appendChild(r);
  });
  focusSide();
}
function markSide() {
  Array.prototype.forEach.call($('cs-items').children, function (x, j) { x.classList.toggle('focus', j === csIdx); });
}
function focusSide() {
  markSide();
  var box = $('cs-items'), f = box.children[csIdx];
  if (f) box.scrollTop = f.offsetTop - box.clientHeight / 2 + f.offsetHeight / 2;
}
function sidePick() {
  var v = zapView(), idx = v[csIdx];
  closeSide();
  if (idx != null && idx !== cur) { zapTo(idx); showZapbar(); }
}
function sideKey(k, isBack) {
  var n = zapView().length;
  if (isBack || k === KEY.LEFT || k === KEY.RIGHT) { closeSide(); return; }
  if (k === KEY.UP) csIdx = (csIdx - 1 + n) % n;
  else if (k === KEY.DOWN) csIdx = (csIdx + 1) % n;
  else if (k === KEY.OK) { sidePick(); return; }
  else return;
  focusSide(); armSide();
}

// ---------- audio and subtitle tracks ----------
// In OneTV manifests: audio hu / mul (original) / en / na (narrated), subtitles stpp (TTML) hun / nar.
// ---------- video quality ----------
// Options: "auto" (adaptive) plus the channel's three highest resolutions, e.g. 1080p / 720p / 404p.
// The stored choice is a height; on another channel it resolves to the nearest available height at or below it.
// The channel's top height behaves as "always the best" (minHeight); a lower one is an upper limit (maxHeight).
// Pre-buffering is always on; the live delay is 15 s for Automatic / Best and 30 s for Good / Low.
var BUFFER_AHEAD = 45;   // seconds of video loaded ahead
var REBUFFER = 8;        // after a stall, wait for this many seconds before playing on
var START_BUFFER = 0.5;  // a new channel starts with this many: with 8 the first picture stood still for seconds
var START_PHASE = 10000; // ms after it first plays; only then does REBUFFER apply, so a short dip right after the start is no long stop
var starting = false, startBuffering = false;
// seconds behind the live edge (room for the buffer on live streams; OneTV keeps only 60 s behind live)
var LIVE_DELAY_TOP = 15, LIVE_DELAY_LOWER = 30;
// Settings: the same four levels for all channels. The gear menu shows the real resolutions of the channel instead;
// a choice there counts for that channel only, until another one is watched.
var QUALITIES = [{ id: 'auto', n: 'Automatikus' }, { id: 'best', n: 'Legjobb' }, { id: 'good', n: 'Jó' }, { id: 'poor', n: 'Gyenge' }];
var QUALITY_COUNT = 3;   // resolutions in the gear menu
var chPick = null;       // { drmId, h: height or 'auto' } chosen in the gear menu
var chHeights = {};      // drmId -> sorted distinct video heights (desc), remembered across sessions
try { chHeights = JSON.parse(localStorage.getItem('chHeights') || '{}') || {}; } catch (e) { chHeights = {}; }
function getQuality() {
  var q = null, old = null;
  try { q = localStorage.getItem('videoQuality'); old = localStorage.getItem('slowNet'); } catch (e) {}
  if (q === 'auto' || q === 'best' || q === 'good' || q === 'poor') return q;
  if (q === 'low' || q === 'medium' || q === 'weak' || q === 'saver' || (!q && old === '1')) return 'good';   // names of earlier versions (720p)
  var h = parseInt(q, 10);                                                         // 0.1.3 and before: a resolution
  return !(h > 0) ? 'auto' : h > 720 ? 'best' : h > 480 ? 'good' : 'poor';
}
/** Distinct heights of the loaded stream (desc), or null. After a stall Shaka leaves a resolution out for a while:
 *  the ones seen since the stream was loaded are kept, so the levels do not shift meanwhile. */
var seenHeights = [], seenUri = null;
function loadedHeights() {
  if (!player || !player.getVariantTracks) return null;
  var uri = player.getAssetUri();
  if (uri !== seenUri) { seenUri = uri; seenHeights = []; }
  player.getVariantTracks().forEach(function (t) { if (t.height && seenHeights.indexOf(t.height) < 0) seenHeights.push(t.height); });
  return seenHeights.length ? seenHeights.sort(function (a, b) { return b - a; }).slice() : null;
}
function rememberHeights() {
  var h = loadedHeights();
  if (!h || cur < 0 || !channels[cur]) return;
  chHeights[channels[cur].drmId] = h;
  try { localStorage.setItem('chHeights', JSON.stringify(chHeights)); } catch (e) {}
}
/** The gear menu's choice for the current channel, or null. */
function pickedHeight() { var ch = cur >= 0 ? channels[cur] : null; return ch && chPick && chPick.drmId === ch.drmId ? chPick.h : null; }
/** The resolution that is wanted on a channel with these heights (desc), or 'auto'. */
function wantedHeight(heights) {
  var p = pickedHeight(), q = getQuality(), n = heights.length;
  if (p) return p === 'auto' || heights.indexOf(p) >= 0 ? p : heights[0];
  if (q === 'auto') return 'auto';
  if (q === 'best') return heights[0];
  // good: the middle one, with only two (or one) the better; poor: the third, or the lowest there is
  return q === 'good' ? heights[n > 2 ? 1 : 0] : heights[Math.min(n, QUALITY_COUNT) - 1];
}
function qualityRestrictions(heights) {
  var r = { minHeight: 0, maxHeight: Infinity };
  var h = heights && heights.length ? wantedHeight(heights) : 'auto';
  if (h === 'auto') return r;
  if (h === heights[0] && (pickedHeight() || getQuality() === 'best')) r.minHeight = h;   // always the best
  else r.maxHeight = h;                                                                  // upper limit, may still step down
  return r;
}
function liveDelay() {
  var p = pickedHeight(), q = getQuality(), ch = cur >= 0 ? channels[cur] : null;
  var lower = p ? p !== 'auto' && p < ((ch && chHeights[ch.drmId]) || [p])[0] : q === 'good' || q === 'poor';
  return lower ? LIVE_DELAY_LOWER : LIVE_DELAY_TOP;
}
/** Before each load: buffer sizes, live delay and (if this channel's heights are known) quality limits. */
function configureVideo() {
  if (!player) return;
  var ch = cur >= 0 ? channels[cur] : null;
  var known = ch && chHeights[ch.drmId];
  player.configure({
    streaming: { bufferingGoal: BUFFER_AHEAD, rebufferingGoal: starting ? START_BUFFER : REBUFFER },
    manifest: { defaultPresentationDelay: liveDelay() },
    abr: { restrictions: known ? qualityRestrictions(known) : { minHeight: 0, maxHeight: Infinity } },
  });
}
/** After load (and on change): quality limits from the loaded tracks. */
function applyQuality() {
  if (!player) return;
  rememberHeights();
  try { player.configure({ abr: { restrictions: qualityRestrictions(loadedHeights()) } }); } catch (e) { console.log('quality error', e); }
}
/** From Settings: for all channels. */
function setQuality(id) {
  changeQuality(function () {
    chPick = null;
    try { localStorage.setItem('videoQuality', String(id)); localStorage.removeItem('slowNet'); } catch (e) {}
  });
}
/** From the gear menu: for the channel being watched. */
function pickHeight(h) { changeQuality(function () { chPick = { drmId: channels[cur].drmId, h: h }; }); }
function changeQuality(change) {
  var oldDelay = liveDelay();
  change();
  if (!player || !streamOn) return;
  configureVideo();
  // the live delay only takes effect on load: reload a running live stream when it changes
  if (oldDelay !== liveDelay() && !cu && cur >= 0 && mode === 'player') startStream(cur);
  else applyQuality();
}
var LANG_NAMES = { hu: 'Magyar', hun: 'Magyar', mul: 'Eredeti nyelv', en: 'Angol', eng: 'Angol', de: 'Német', ger: 'Német',
  fr: 'Francia', fre: 'Francia', uk: 'Ukrán', ukr: 'Ukrán', na: 'Narrált (hangos leírás)', nar: 'Narrált', und: 'Ismeretlen' };
function langName(l) { return T(LANG_NAMES[l] || LANG_NAMES[(l || '').slice(0, 2)] || (l ? l.toUpperCase() : 'Ismeretlen')); }
var trkOpen = false /* false | 'audio' | 'text' */, trkIdx = 0, trkItems = [];
function loadTrackPrefs() { try { return JSON.parse(localStorage.getItem('trackPrefs') || '{}'); } catch (e) { return {}; } }
function saveTrackPrefs(p) { try { localStorage.setItem('trackPrefs', JSON.stringify(p)); } catch (e) {} }
function audioTracks() {
  if (!player || !player.getAudioTracks) return [];
  var seen = {};
  return player.getAudioTracks().filter(function (t) {
    var key = t.language + '|' + (t.roles || []).join(',');
    if (seen[key]) return false;
    seen[key] = true; return true;
  });
}
function textTracks() {
  if (!player || !player.getTextTracks) return [];
  var seen = {};
  return player.getTextTracks().filter(function (t) { if (seen[t.language]) return false; seen[t.language] = true; return true; });
}
function isHu(l) { return /^(hu|hun)$/i.test(l || ''); }
function isNarr(l) { return /^(na|nar)$/i.test(l || ''); }
/** Selectable audio tracks: the narrated (audio description) track is not offered. */
function audioChoices() { return audioTracks().filter(function (t) { return !isNarr(t.language); }); }
/** Is the current programme Hungarian (based on the guide's country field)? */
function progIsHungarian() {
  var p = cu ? cu.prog : (cur >= 0 ? nowNext(channels[cur]).now : null);
  return !!(p && p.country && /(^|[\s,;])(hu|hun|magyar)/i.test(p.country));
}
/** Audio choice in the gear menu: only if there is more than one selectable track. */
function hasAudioChoice() { return streamOn && audioChoices().length > 1; }
function hunText() { return textTracks().filter(function (t) { return isHu(t.language); })[0] || null; }
/** Subtitles in the gear menu: Hungarian only (on / off). */
function hasTextChoice() { return streamOn && !!hunText(); }
function subOn() { return !!loadTrackPrefs().text && textTracks().some(function (t) { return t.active; }); }
function sameRole(a, b) { return ((a || [])[0] || '') === ((b || [])[0] || ''); }
/** After each load: restore the last chosen audio and subtitle if the channel has them. */
function applyTrackPrefs() {
  var pr = loadTrackPrefs();
  try {
    if (pr.audio) {
      var a = audioTracks().filter(function (t) { return t.language === pr.audio.lang && sameRole(t.roles, pr.audio.roles); })[0]
        || audioTracks().filter(function (t) { return t.language === pr.audio.lang; })[0];
      if (a && !a.active) player.selectAudioTrack(a);
    }
    var tt = textTracks();
    if (pr.text) {
      var t = hunText();
      if (t) player.selectTextTrack(t); else player.selectTextTrack(null);
    } else if (tt.length) player.selectTextTrack(null);
  } catch (e) { console.log('sávbeállítás hiba', e); }
}
function buildTrackItems() {
  var items = [];
  items.push({ head: T('Minőség') });
  var hs = loadedHeights() || (cur >= 0 && chHeights[channels[cur].drmId]) || [], want = hs.length ? wantedHeight(hs) : 'auto';
  ['auto'].concat(hs.slice(0, QUALITY_COUNT)).forEach(function (h) {
    items.push({ kind: 'quality', v: h, label: h === 'auto' ? T('Automatikus') : h + 'p', on: want === h });
  });
  if (hasTextChoice()) {
    var anyOn = subOn();
    items.push({ head: T('Felirat') });
    items.push({ kind: 'text', t: null, label: T('Kikapcsolva'), on: !anyOn });
    items.push({ kind: 'text', t: hunText(), label: T('Magyar'), on: anyOn });
  }
  if (hasAudioChoice()) {
    items.push({ head: T('Hang') });
    audioChoices().forEach(function (t) {
      var alt = (t.roles || []).indexOf('alternate') >= 0 ? ' (2)' : '';
      items.push({ kind: 'audio', t: t, label: langName(t.language) + alt, on: !!t.active });
    });
  }
  return items;
}
function renderTracks() {
  var el = $('trk');
  if (!trkOpen) { el.className = 'hidden'; return; }
  trkItems = buildTrackItems();
  el.className = 'gear';
  el.innerHTML = '';
  trkItems.forEach(function (it, i) {
    var d = document.createElement('div');
    if (it.head) { d.className = 'trk-head'; d.textContent = it.head; }
    else {
      d.className = 'trk-item' + (it.on ? ' on' : '') + (i === trkIdx ? ' focus' : '');
      d.innerHTML = '<span class="chk">' + (it.toggle ? '' : it.on ? '✓' : '') + '</span><span class="lbl"></span>' +
        (it.toggle ? '<span class="tgl' + (it.on ? ' on' : '') + '"></span>' : '');
      d.querySelector('.lbl').textContent = it.label;
      d.onclick = function () { trkIdx = i; selectTrackItem(); showOverlay(); };
      d.onmouseenter = function () { if (trkIdx !== i) { trkIdx = i; renderTracks(); } };
    }
    el.appendChild(d);
  });
}
function openTracks() {
  trkOpen = true;
  ovFocus = 'gear';
  trkItems = buildTrackItems();
  trkIdx = 1; // first item under the VIDEÓ heading
  for (var i = 0; i < trkItems.length; i++) if (trkItems[i].kind === 'quality' && trkItems[i].on) { trkIdx = i; break; }
  renderTracks();
  renderOverlay();
}
function closeTracks() { if (!trkOpen) return; trkOpen = false; renderTracks(); }
function selectTrackItem() {
  var it = trkItems[trkIdx];
  if (!it || it.head) return;
  if (it.kind === 'quality') pickHeight(it.v);
  else {
    var pr = loadTrackPrefs();
    if (it.kind === 'audio') { player.selectAudioTrack(it.t); pr.audio = { lang: it.t.language, roles: it.t.roles || [] }; }
    else if (it.t) { player.selectTextTrack(it.t); pr.text = it.t.language; }
    else { player.selectTextTrack(null); pr.text = null; }
    saveTrackPrefs(pr);
  }
  closeTracks();       // the list closes after a choice
  renderOverlay();
}
// mouse: a click outside the list closes it too
document.addEventListener('click', function (e) {
  if (!trkOpen) return;
  var t = e.target;
  if ($('trk').contains(t) || $('ov-gear').contains(t)) return;
  closeTracks();
  renderOverlay();
}, true);
function tracksKey(k) {
  var step = function (d) {
    var j = trkIdx + d;
    while (j >= 0 && j < trkItems.length && trkItems[j].head) j += d;
    if (j >= 0 && j < trkItems.length) trkIdx = j;
  };
  if (k === KEY.UP) step(-1);
  else if (k === KEY.DOWN) step(1);
  else if (k === KEY.OK) selectTrackItem();
  else if (k === KEY.LEFT || k === KEY.RIGHT || k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE) closeTracks();
  renderTracks();
}
$('ov-gear').onclick = function () { ovFocus = 'gear'; if (trkOpen) closeTracks(); else openTracks(); showOverlay(); };

function playerKey(k, isBack) {
  if (csOpen) { sideKey(k, isBack); return true; }
  if (isBack && trkOpen) { closeTracks(); showOverlay(); return true; }
  if (isBack || k === KEY.STOP) { backToList(); return true; }
  // ⏪ / ⏩ seek on the timeline (live too, where the channel allows it); CH+ / CH- change channel
  if ((k === KEY.FF || k === KEY.RW) && tlAvailable()) { ovFocus = 'bar'; showOverlay('bar'); tlScrub(k === KEY.FF ? 1 : -1); return true; }
  if (k === KEY.CH_UP || k === KEY.FF) { zap(1); showOverlay(); return true; }
  if (k === KEY.CH_DOWN || k === KEY.RW) { zap(-1); showOverlay(); return true; }
  if (k === KEY.PAUSE) { if (!video.paused) togglePause(); showOverlay('play'); return true; }
  if (k === KEY.PLAY) { if (video.paused) togglePause(); showOverlay('play'); return true; }
  if (k === KEY.PLAY_PAUSE || k === KEY.SPACE) { togglePause(); showOverlay('play'); return true; }
  if (!overlayVisible()) {
    // without overlay: Left opens the side channel list, any other key (Up/Down too) shows the overlay
    if (k === KEY.LEFT) { openSide(); return true; }
    showOverlay('play'); return true; // any other key: show the overlay
  }
  if (trkOpen) { tracksKey(k); showOverlay(); return true; }
  var row = hasNeighbours() ? ['prev', 'play', 'next'] : ['play'];
  if (goLiveShown()) row.unshift('golive');
  else if (fromStartShown()) row.unshift('fromstart');
  if (streamOn) row.push('gear');
  var hasBar = tlAvailable();
  var top = ovFocus === 'back';
  if (ovFocus === 'bar' && (k === KEY.LEFT || k === KEY.RIGHT)) tlScrub(k === KEY.LEFT ? -1 : 1);
  else if (ovFocus === 'bar' && tlTarget != null && k !== KEY.OK && (k === KEY.UP || k === KEY.DOWN)) { tlTarget = null; ovFocus = k === KEY.UP ? 'back' : 'play'; }
  else if (top && (k === KEY.LEFT || k === KEY.RIGHT)) { /* the back button is alone at the top */ }
  else if (k === KEY.LEFT) ovFocus = row[Math.max(0, row.indexOf(ovFocus) - 1)];
  else if (k === KEY.RIGHT) ovFocus = row[Math.min(row.length - 1, row.indexOf(ovFocus) + 1)];
  else if (k === KEY.UP) { if (!top) ovFocus = ovFocus === 'bar' || !hasBar ? 'back' : 'bar'; }
  else if (k === KEY.DOWN) { if (top) ovFocus = hasBar ? 'bar' : 'play'; else if (ovFocus === 'bar') ovFocus = 'play'; }
  else if (k === KEY.OK) { ovActivate(); if (mode !== 'player') return true; }
  else if (k === KEY.INFO || k === KEY.I) { /* just refresh */ }
  else return false;
  showOverlay();
  return true;
}

// ---------- channel list (main screen) ----------
var ROWS = 0;
var keepStart = false, listStart = null;
// ---------- Magic Remote (pointer + wheel) ----------
// React to hover only after a real mouse move (re-rendering the DOM must not change the selection).
var lastPointerMove = 0, lastPointerXY = '';
document.addEventListener('mousemove', function (e) {
  var xy = e.clientX + ',' + e.clientY;
  if (xy !== lastPointerXY) { lastPointerXY = xy; lastPointerMove = Date.now(); }
}, true);
function pointerMoved() { return Date.now() - lastPointerMove < 300; }
var wheelLast = 0;
function wheelStep(e, fn) {
  e.preventDefault();
  var now = Date.now();
  if (now - wheelLast < 120 || !e.deltaY) return;
  wheelLast = now;
  lastPointerMove = 0;   // after scrolling, the row that ends up under the pointer must not get selected
  fn(e.deltaY > 0 ? 1 : -1);
}
function rowsVisible() {
  var h = $('l-items').clientHeight || window.innerHeight * 0.85;
  var rowH = window.innerWidth * 0.052;
  return Math.max(3, Math.floor(h / rowH));
}

function renderHead() {
  $('tab-fav').className = 'tab' + (tab === 'fav' ? ' active' : '') + (sel === -1 && headIdx === 1 ? ' focus' : '');
  $('tab-all').className = 'tab' + (tab === 'all' ? ' active' : '') + (sel === -1 && headIdx === 0 ? ' focus' : '');
  $('tab-cat').className = 'tab hidden'; // the Categories tab is hidden (code kept in case it is needed later)
  $('tab-guide').className = 'tab' + (sel === -1 && headIdx === 5 ? ' focus' : '');
  // Settings is in the Profile menu
  renderDropdown();
  $('l-profile').className = 'tab profile-tab' + (sel === -1 && headIdx === 4 ? ' focus' : '');
  $('l-gear').className = 'hbtn' + (sel === -1 && headIdx === 6 ? ' focus' : '');
  $('l-exit').className = 'hbtn hbtn-exit' + (sel === -1 && headIdx === 7 ? ' focus' : '');
  var ap = activeProfile();
  $('tb-av').textContent = (ap.name || '?').charAt(0).toUpperCase();
  $('tb-av').style.background = ap.color;
  $('tb-name').textContent = ap.name;
}

function renderList() {
  if (mode !== 'browse') return;
  renderHead();
  renderChips();
  var v = view();
  ROWS = rowsVisible();
  var box = $('l-items');
  if (!v.length) {
    box.innerHTML = '<div class="empty"></div>';
    box.firstChild.textContent = T('Még nincs kedvenc csatornád.');
    renderDetail();
    return;
  }
  var labels = null; // categories work as a filter, without headers
  var p = Math.max(0, sel);
  var rowsHere = labels ? Math.max(3, ROWS - 2) : ROWS; // category headers take space too
  var start = Math.max(0, Math.min(p - Math.floor(rowsHere / 2), v.length - rowsHere));
  // when selected with the pointer (Magic Remote) do not scroll: the row stays under the pointer
  if (keepStart && listStart != null && p >= listStart && p < listStart + rowsHere) start = listStart;
  keepStart = false; listStart = start;
  // rows are kept and reused: only the ones entering / leaving the window touch the DOM, so logos do not reload (no flicker)
  var favs = getFavs(), want = [];
  for (var j = start; j < Math.min(v.length, start + rowsHere); j++) {
    var row = rowCache[v[j]] || (rowCache[v[j]] = makeRow(v[j]));
    updateRow(row, j, favs);
    want.push(row);
  }
  Array.prototype.slice.call(box.childNodes).forEach(function (el) { if (want.indexOf(el) < 0) box.removeChild(el); });
  want.forEach(function (el, n) { if (box.childNodes[n] !== el) box.insertBefore(el, box.childNodes[n] || null); });
  // the top of the right panel is aligned with the first list row
  var top = want[0].getBoundingClientRect().top + 'px';
  if (top !== listTop) { listTop = top; document.documentElement.style.setProperty('--list-top', top); }
  renderDetail();
}

var rowCache = {};    // channel index -> row element; emptied when the channel list is loaded
var listTop = null;
function makeRow(i) {
  var row = document.createElement('div');
  row.setAttribute('data-idx', i);
  row.innerHTML = '<span class="num"></span><img alt=""><div class="txt"><div class="nm"></div><div class="pg"></div><div class="bar"><div></div></div></div><span class="heart"></span>';
  row.querySelector('.num').textContent = chNum(channels[i]);
  row.querySelector('.nm').textContent = channels[i].name;
  // row._pos is the row's current position in the view (updated on every render)
  row.querySelector('.heart').onclick = function (ev) { ev.stopPropagation(); sel = row._pos; toggleFav(channels[i]); fixSel(); renderList(); };
  row.onclick = function () { sel = row._pos; openPlayer(i); };
  row.onmouseenter = function () {
    if (!pointerMoved() || (sel === row._pos && !heartFocus) || detailOpen) return;
    sel = row._pos; heartFocus = restartFocus = videoFocus = false; ddOpen = false;
    keepStart = true; renderList(); schedulePreview();
  };
  return row;
}
function setText(el, t) { if (el.textContent !== t) el.textContent = t; }
function updateRow(row, pos, favs) {
  var i = +row.getAttribute('data-idx'), ch = channels[i], nn = nowNext(ch), on = pos === sel;
  var fav = favs.indexOf(ch.drmId) >= 0, heart = row.querySelector('.heart'), img = row.querySelector('img');
  row._pos = pos;
  row.className = 'row' + (on ? ' sel' : '') + (on && heartFocus ? ' heartfocus' : '') + (on && restartFocus ? ' restartfocus' : '') + (on && detailOpen ? ' detailfocus' : '') + (i === cur ? ' playing' : '');
  // a logo that failed to load is tried again when its row comes back into view
  if (!row.parentNode && img.style.visibility === 'hidden') img.removeAttribute('src');
  setLogo(img, ch.logo);
  setText(row.querySelector('.pg'), nn.now ? hhmm(nn.now.start) + '  ' + nn.now.title : '');
  row.querySelector('.bar > div').style.width = progress(nn.now) + '%';
  setText(heart, fav ? '♥' : '♡');
  heart.className = 'heart' + (fav ? ' on' : '');
}

/** Timed refresh: only updates text and progress bars in the existing rows (no flicker). */
function tickList() {
  var rows = $('l-items').querySelectorAll('.row');
  for (var r = 0; r < rows.length; r++) {
    var ch = channels[+rows[r].getAttribute('data-idx')];
    if (!ch) continue;
    var nn = nowNext(ch);
    var txt = nn.now ? hhmm(nn.now.start) + '  ' + nn.now.title : '';
    var pg = rows[r].querySelector('.pg');
    if (pg.textContent !== txt) pg.textContent = txt;
    rows[r].querySelector('.bar > div').style.width = progress(nn.now) + '%';
  }
  renderDetail();
}

function fixSel() {
  var n = view().length;
  if (sel >= n) sel = n - 1;
  if (n === 0) sel = -1;
}

function renderDetail() {
  var v = view();
  // on the tab row the playing channel's details stay, like its mini video
  var ch = sel >= 0 ? channels[v[sel]] : (cur >= 0 && v.indexOf(cur) >= 0 ? channels[cur] : null);
  if (!ch) { show('detail', false); return; }
  document.querySelector('#detail .d-hint').style.visibility = sel < 0 ? 'hidden' : '';   // its keys work on a row only
  var nn = nowNext(ch);
  setLogo($('d-logo'), ch.logo);
  $('d-name').textContent = ch.name + (isFav(ch) ? '  ♥' : '');
  $('d-now').textContent = nn.now ? nn.now.title : T('Nincs műsoradat');
  $('d-now-time').textContent = nn.now ? hhmm(nn.now.start) + ' – ' + hhmm(nn.now.end) : '';
  var now = nn.now;
  $('d-desc').textContent = now ? ((detailOpen && now.syn) || now.desc || '') : '';
  var meta = $('d-meta');
  meta.innerHTML = '';
  if (now && now.rating) {
    var b = document.createElement('span');
    b.className = 'age';
    b.textContent = now.rating.age + '+';
    b.title = now.rating.title;
    meta.appendChild(b);
  }
  var bits = now ? [now.genre, now.year, now.country].filter(Boolean) : [];
  if (bits.length) meta.appendChild(document.createTextNode(bits.join(' · ')));
  meta.style.display = meta.childNodes.length ? '' : 'none';
  $('d-next').textContent = nn.next ? nn.next.title : '–';
  $('d-next-time').textContent = nn.next ? hhmm(nn.next.start) + ' – ' + hhmm(nn.next.end) : '';
  $('d-next-desc').textContent = nn.next ? (nn.next.syn || nn.next.desc || '') : '';
  var wasOpen = $('detail').className === 'open';
  if (!detailOpen) videoFocus = false;
  document.body.classList.toggle('vfocus', videoFocus && mode === 'browse');
  $('detail').className = detailOpen ? 'open' : '';
  if (detailOpen && !wasOpen) $('detail').scrollTop = 0;
  placePip();
}

/** In the list view the small video is placed below the right text panel. */
var pipSize = null; // size with the description closed; stays the same when it is opened
function placePip() {
  if (notice) setTimeout(renderNotice, 0);
  if (mode !== 'browse') setPreviewHidden(false);
  var vs = video.style, ss = $('spinner').style, det = $('detail');
  if (!/\bpip\b/.test(document.body.className)) {
    vs.left = vs.top = vs.width = vs.height = ss.left = ss.top = '';
    det.style.removeProperty('bottom'); det.style.removeProperty('overflow'); det.style.removeProperty('top'); det.style.removeProperty('max-height');
    $('d-next-block').style.display = '';
    return;
  }
  var vw = window.innerWidth / 100;
  var w, hgt, top, r;
  if (detailOpen && pipSize) {
    // the full description is shown (no scrolling), the video keeps its size and moves below it;
    // if it does not fit, the whole right side slides up when the video is focused
    w = pipSize.w; hgt = pipSize.h;
    det.style.setProperty('bottom', 'auto', 'important');
    det.style.setProperty('overflow', 'visible', 'important');
    det.style.removeProperty('max-height');
    det.style.removeProperty('top');
    $('d-next-block').style.display = '';
    r = det.getBoundingClientRect();
    top = r.bottom + 1.2 * vw;
    var over = top + hgt + 1.5 * vw - window.innerHeight;
    if (videoFocus && over > 0) {
      det.style.setProperty('top', (r.top - over) + 'px', 'important');
      r = det.getBoundingClientRect();
      top -= over;
    }
  } else {
    // fixed size (independent of the description length): 90% of the panel width, 16:9,
    // directly below the description; if it does not fit, it moves down at most to the screen bottom
    det.style.removeProperty('top'); det.style.removeProperty('max-height');
    det.style.setProperty('bottom', 'auto', 'important');
    det.style.setProperty('overflow', 'visible', 'important');
    $('d-next-block').style.display = '';
    r = det.getBoundingClientRect();
    w = Math.min(r.width * 0.9, 36 * vw); hgt = w * 9 / 16;   // same size as before the 45/55 layout
    var maxTop = window.innerHeight - 1.5 * vw - hgt;
    if (maxTop < r.top + 8 * vw) { maxTop = r.top + 8 * vw; hgt = window.innerHeight - 1.5 * vw - maxTop; w = hgt * 16 / 9; }
    if (r.bottom + 1.2 * vw > maxTop) {
      // if it does not fit, the "Next" block is hidden (no cut-off lines)
      $('d-next-block').style.display = 'none';
      r = det.getBoundingClientRect();
    }
    if (r.bottom + 1.2 * vw > maxTop) {
      det.style.setProperty('max-height', Math.max(0, maxTop - 1.2 * vw - r.top) + 'px');
      det.style.setProperty('overflow', 'hidden', 'important');
      r = det.getBoundingClientRect();
      top = maxTop;
    } else {
      top = r.bottom + 1.2 * vw;
    }
    if (!detailOpen) pipSize = { w: w, h: hgt };
  }
  vs.left = (r.left + (r.width - w) / 2) + 'px';
  vs.top = top + 'px';
  vs.width = w + 'px';
  vs.height = hgt + 'px';
  ss.left = (r.left + r.width / 2) + 'px';
  ss.top = (top + hgt / 2) + 'px';
}
window.addEventListener('resize', function () { if (mode === 'browse' && tab === 'cat') renderChips(); placePip(); });

function setTab(t) {
  tab = t;
  sel = -1;                              // the focus stays on the tab; Down goes into the list
  headIdx = headHome();
  detailOpen = false;
  heartFocus = false;
  restartFocus = false;
  renderList();
  schedulePreview();
}

function posOfCur() {
  var v = view();
  return v.indexOf(cur);
}
var TAB_IDX = { all: 0, fav: 1, cat: 2 };
/** Header position for the current tab; in the kids profile there are no tabs, only the logo (Profile). */
function headHome() { return kidsMode() ? 4 : (TAB_IDX[tab] || 0); }
function openBrowse(t) {
  mode = 'browse';
  document.body.className = 'browse' + (streamOn ? ' pip' : '') + (tab === 'cat' ? ' cattab' : '');
  if (t) tab = t;
  if (tab === 'cat') tab = 'all';
  heartFocus = false;
  restartFocus = false;
  detailOpen = false;
  var v = view();
  var pos = posOfCur();
  sel = v.length ? (pos >= 0 ? pos : 0) : -1;
  headIdx = headHome();
  hideOverlay();
  show('list', true);
  renderList();
}

function moveSel(delta) {
  ddOpen = false;
  var n = view().length;
  var chips = tab === 'cat';
  if (sel === -1) {
    if (delta > 0) sel = chips ? -2 : (n ? 0 : -1);
  } else if (sel === -2) {
    if (delta > 0 && n) sel = 0;
    else if (delta < 0) { sel = -1; headIdx = headHome(); }
  } else {
    sel += delta;
    if (sel < 0) { sel = delta === -1 ? (chips ? -2 : -1) : 0; if (sel === -1) headIdx = headHome(); }
    if (sel >= n) sel = n - 1;
  }
  if (sel < 0) heartFocus = false;
  restartFocus = false;
  videoFocus = false;
  detailOpen = false;
  renderList();
  schedulePreview();
}

function browseKey(k, isBack) {
  var v = view();
  if (k === KEY.YELLOW) {                 // all channels <-> favourites, from anywhere in the list
    if (!kidsMode()) { ddOpen = false; setTab(tab === 'fav' ? 'all' : 'fav'); moveSel(1); }
    return true;
  }
  if (sel === -2) {
    if (k === KEY.LEFT || k === KEY.RIGHT) { setCat(k === KEY.LEFT ? -1 : 1); renderList(); }
    else if (k === KEY.UP) moveSel(-1);
    else if (k === KEY.DOWN || k === KEY.OK) moveSel(1);
    else if (isBack) { sel = -1; headIdx = headHome(); renderList(); }
    else return false;
    return true;
  }
  if (sel === -1 && ddOpen) {
    if (k === KEY.UP) { ddIdx = Math.max(0, ddIdx - 1); renderDropdown(); }
    else if (k === KEY.DOWN) { ddIdx = Math.min(ddItems().length - 1, ddIdx + 1); renderDropdown(); }
    else if (k === KEY.OK) ddPick();
    else if (isBack || k === KEY.LEFT || k === KEY.RIGHT) closeDropdown();
    else return false;
    return true;
  }
  if (sel === -1) {
    if (k === KEY.LEFT || k === KEY.RIGHT) {
      var heads = kidsMode() ? [5, 4, 6, 7] : [0, 1, 5, 4, 6, 7];   // left to right; the kids profile has no tabs
      headIdx = heads[Math.max(0, Math.min(heads.length - 1, heads.indexOf(headIdx) + (k === KEY.LEFT ? -1 : 1)))];
      renderHead();
    }
    else if (k === KEY.DOWN) moveSel(1);
    else if (k === KEY.OK) {
      if (headIdx === 0) { if (tab === 'all') openDropdown(); else setTab('all'); }
      else if (headIdx === 1) setTab('fav');
      else if (headIdx === 2) setTab('cat');
      else if (headIdx === 3) openSettings();
      else if (headIdx === 5) openGuide();
      else if (headIdx === 6) openSettings();
      else if (headIdx === 7) exitApp(true);
      else openProfile();
    } else if (isBack && headIdx !== 7) { headIdx = 7; renderHead(); }   // Back: list -> category -> Exit button
    else if (isBack) exitApp(true);
    else return false;
    return true;
  }
  if (k === KEY.CH_UP) moveSel(-ROWS);
  else if (k === KEY.CH_DOWN) moveSel(ROWS);
  else if (videoFocus && (k === KEY.UP || k === KEY.LEFT || isBack)) { videoFocus = false; renderList(); }
  else if (videoFocus && k === KEY.OK) { videoFocus = false; openPlayer(cur); }
  else if (videoFocus) { /* other keys do nothing on the video */ }
  else if (detailOpen && (k === KEY.UP || k === KEY.DOWN)) {
    // the full description is visible: Down goes straight to the mini video
    if (k === KEY.DOWN && streamOn) { videoFocus = true; renderList(); }
    else if (k === KEY.UP) { detailOpen = false; heartFocus = false; sel = -1; headIdx = 4; renderList(); schedulePreview(); } // up: the Profile button
  }
  else if (k === KEY.UP) moveSel(-1);
  else if (k === KEY.DOWN) moveSel(1);
  else if (k === KEY.RIGHT) {
    // in the selected row the heart is on the left: Left = heart, Right = description
    if (heartFocus) heartFocus = false;
    else if (!detailOpen) detailOpen = true;
    renderList();
  }
  else if (k === KEY.LEFT) {
    if (detailOpen) { detailOpen = false; renderList(); }
    else if (!heartFocus && !kidsMode()) { heartFocus = true; renderList(); }   // kids profile: no favourites
  }
  else if (k === KEY.OK) {
    var idx = v[sel];
    if (heartFocus) { toggleFav(channels[idx]); fixSel(); renderList(); }
    else if (restartFocus) restartFromList(idx);
    else openPlayer(idx);
  }
  else if (isBack && detailOpen) { detailOpen = false; renderList(); }
  else if (isBack && (heartFocus || restartFocus)) { heartFocus = restartFocus = false; renderList(); }
  else if (isBack) { sel = -1; headIdx = headHome(); renderList(); schedulePreview(); }   // first up to the category / tab row; Back there asks to exit
  else return false;
  return true;
}


// ---------- kids profile ----------
// A "Kids" profile that exists only on this TV (or a OneTV profile marked as a child profile):
// only channels of OneTV's children's category, programmes rated KIDS_MAX_AGE+ are blocked,
// leaving the profile (profile switch, sign out) needs a 4-digit PIN stored on the TV.
var KIDS_CATEGORY = 'gyerekmusorok';   // OneTV category "Gyerekműsorok", compared without accents / case
var KIDS_MAX_AGE = 12;                 // programmes rated this age or above are blocked (no rating = allowed)
var KIDS_ID = '__kids';
function plain(s) {
  s = String(s || '').toLowerCase();
  try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
  return s.replace(/[^a-z0-9]/g, '');
}
function kidsLocal() { try { return localStorage.getItem('kidsMode') === '1'; } catch (e) { return false; } }
function setKidsLocal(on) { try { if (on) localStorage.setItem('kidsMode', '1'); else localStorage.removeItem('kidsMode'); } catch (e) {} }
function kidsMode() {
  if (kidsLocal()) return true;
  for (var i = 0; i < profileList.length; i++) if (profileList[i].id === profileId && profileList[i].child && !profileList[i].local) return true;
  return false;
}
function isKidsChannel(c) { return catsOf(c).some(function (g) { return plain(g) === KIDS_CATEGORY; }); }
function progAllowed(p) { return !kidsMode() || !(p && p.rating && p.rating.age >= KIDS_MAX_AGE); }
function kidsPin() { try { return localStorage.getItem('kidsPin') || ''; } catch (e) { return ''; } }
// a running programme that is not for children: stop and go back to the list
setInterval(function () {
  if (!streamOn || cur < 0 || !kidsMode()) return;
  var p = cu ? cu.prog : nowNext(channels[cur]).now;
  if (progAllowed(p)) return;
  stopStream(); cu = null;
  if (mode === 'player') backToList(); else if (mode === 'browse') renderList(); else if (mode === 'guide') renderGuide();
  toast(T('Ez a műsor nem gyerekeknek való.'), true, 4000);
}, 10000);

// ---------- PIN dialog ----------
var pin = null;   // { mode: 'set' | 'check', digits, first, cb }
function pinOpen() { return !!pin; }
function openPin(mode, cb) {
  pin = { mode: mode, digits: '', first: null, cb: cb };
  $('pin-pass').value = ''; $('pin-forgot').classList.add('hidden');
  renderPin(mode === 'set' ? T('Adj meg egy 4 jegyű PIN-kódot a gyerekprofilhoz') : T('PIN-kód a gyerekprofil elhagyásához'), '');
  show('pin', true);
}
function renderPin(title, msg) {
  if (title != null) $('pin-title').textContent = title;
  if (msg != null) $('pin-msg').textContent = msg;
  var d = '';
  for (var i = 0; i < 4; i++) d += i < pin.digits.length ? '●' : '○';
  $('pin-dots').textContent = d;
  $('pin-hint').textContent = pin.mode === 'check' ? T('Számgombok: PIN · ▲ elfelejtett PIN · Vissza: mégse') : T('Számgombok: PIN · Vissza: mégse');
}
function closePin(ok) {
  var cb = pin && pin.cb;
  pin = null;
  show('pin', false);
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  if (cb) cb(ok);
}
function pinDigit(d) {
  if (!pin || pin.digits.length >= 4) return;
  pin.digits += d;
  renderPin(null, '');
  if (pin.digits.length < 4) return;
  var v = pin.digits;
  setTimeout(function () {
    if (!pin) return;
    if (pin.mode === 'check') {
      if (v === kidsPin()) closePin(true);
      else { pin.digits = ''; renderPin(null, T('Hibás PIN-kód')); }
    } else if (pin.first == null) {
      pin.first = v; pin.digits = ''; renderPin(T('Add meg újra a PIN-kódot'), '');
    } else if (pin.first === v) {
      try { localStorage.setItem('kidsPin', v); } catch (e) {}
      closePin(true);
    } else {
      pin.first = null; pin.digits = ''; renderPin(T('Adj meg egy 4 jegyű PIN-kódot a gyerekprofilhoz'), T('A két PIN-kód nem egyezik'));
    }
  }, 150);
}
/** Forgotten PIN: the OneTV password of the signed-in account opens the profile and clears the PIN. */
function pinForgot() {
  $('pin-forgot').classList.remove('hidden');
  renderPin(T('Elfelejtett PIN: add meg a OneTV jelszavad'), '');
  $('pin-pass').focus();
}
function pinCheckPassword() {
  var pw = $('pin-pass').value;
  if (!pw) return;
  renderPin(null, T('Ellenőrzés…'));
  postJson('/api/login', { user: user, pass: pw }).then(function () {
    try { localStorage.removeItem('kidsPin'); } catch (e) {}
    closePin(true);
  }).catch(function () { $('pin-pass').value = ''; renderPin(null, T('Hibás jelszó')); });
}
function pinKey(e, k, isBack) {
  var typing = document.activeElement === $('pin-pass');
  if (typing) {
    if (k === KEY.OK) pinCheckPassword();
    else if (isBack && k !== KEY.BACKSPACE) closePin(false);
    else return false;
    return true;
  }
  if ((k >= 48 && k <= 57) || (k >= 96 && k <= 105)) pinDigit(String((k - 48) % 48 % 10));
  else if (k === KEY.LEFT || k === KEY.BACKSPACE) { if (pin.digits) { pin.digits = pin.digits.slice(0, -1); renderPin(null, ''); } }
  else if (k === KEY.UP && pin.mode === 'check') pinForgot();
  else if (isBack) closePin(false);
  return true;
}
/** Leaving the kids profile (or entering one without a PIN yet) goes through the PIN. */
function kidsGate(leaving, go) {
  if (leaving) { if (!kidsMode()) return go(); if (!kidsPin()) return go(); return openPin('check', function (ok) { if (ok) go(); }); }
  if (kidsPin()) return go();
  openPin('set', function (ok) { if (ok) go(); });
}

// ---------- channel numbers ----------
/** Sequential numbers (1, 2, 3…) in the order of the full channel list (OneTV sorts it by tvChannel),
 *  without gaps – deliberately not OneTV's own numbering. */
function normalizeNumbers() {
  channels.forEach(function (c, i) { c.num = i + 1; });
}
function chNum(ch) { return ch && ch.num != null ? String(ch.num) : ''; }

// ---------- number input ----------
function digit(d) {
  numBuf = (numBuf + d).slice(-3);
  $('numinput').textContent = numBuf;
  show('numinput', true);
  clearTimeout(numTimer);
  numTimer = setTimeout(function () {
    var n = parseInt(numBuf, 10);
    numBuf = '';
    show('numinput', false);
    if (mode !== 'browse' && mode !== 'player' && mode !== 'guide') return;   // another screen was opened meanwhile
    for (var i = 0; i < channels.length; i++) if (channels[i].num === n) {
      if (mode === 'player') {
        tlTarget = null; clearTimeout(tlTimer);
        cur = i; stopStream(); startStream(i); showOverlay('play');
      }
      else if (mode === 'guide') guideGo(i);
      else openPlayer(i);
      return;
    }
    toast(T('Nincs {0}. csatorna', n), true);
  }, 1500);
}

// ---------- login ----------
var focusIdx = 0;
function focusables(rootId) { return Array.prototype.slice.call(document.querySelectorAll('#' + rootId + ' .focusable')); }
function setFocus(rootId, i) {
  var els = focusables(rootId).filter(function (el) { return el.style.display !== 'none'; });
  focusIdx = Math.max(0, Math.min(els.length - 1, i));
  els.forEach(function (el, j) { el.classList.toggle('focused', j === focusIdx); });
  var el = els[focusIdx];
  if (el.tagName === 'BUTTON') { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); el.focus(); }
  else el.focus();
}
function visibleFocusables(rootId) { return focusables(rootId).filter(function (el) { return el.style.display !== 'none'; }); }

function hideAllScreens() {
  closeSide(); closeTracks();
  pin = null; ddOpen = false;
  ['list', 'detail', 'ov', 'login', 'profiles', 'settings', 'pin', 'zapbar', 'loading', 'spinner', 'guide', 'g-more'].forEach(function (id) { show(id, false); });
}

function showLogin(msg) {
  startFull = false;
  stopStream();
  mode = 'login';
  document.body.className = '';
  hideSplash();
  hideAllScreens();
  show('login', true);
  $('lg-err').textContent = msg || '';
  if (user && !$('lg-user').value) $('lg-user').value = user;
  $('lg-pass').value = '';
  renderLoginLang();
  setFocus('login', $('lg-user').value ? 1 : 0);
  // no saved device ID: signing in takes a new device slot of the account
  $('lg-newdev').style.display = 'none';
  api('/api/status').then(function (st) { $('lg-newdev').style.display = st.newDevice ? '' : 'none'; }).catch(function () {});
}

function submitLogin() {
  var u = $('lg-user').value.trim();
  var pw = $('lg-pass').value;
  if (!u || !pw) { $('lg-err').textContent = T('Add meg az e-mail címet és a jelszót.'); setFocus('login', u ? 1 : 0); return; }
  $('lg-btn').disabled = true;
  $('lg-btn').textContent = T('Bejelentkezés…');
  $('lg-err').textContent = '';
  postJson('/api/login', { user: u, pass: pw })
    .then(function (r) {
      user = r.user;
      if (!LANG_CHOSEN) setLang(LANG); // on the first login, save the chosen language
      $('lg-pass').value = '';
      show('login', false);
      profileId = null;
      profileName = null;
      afterLogin();
    })
    .catch(function (e) {
      $('lg-err').textContent = T(e.message);
      $('lg-pass').value = '';
      setFocus('login', 1);
    })
    .then(function () { $('lg-btn').disabled = false; $('lg-btn').textContent = T('Bejelentkezés'); });
}
$('lg-btn').onclick = submitLogin;

// ---------- profile button: the big "Who's watching?" screen ----------
var ppFromMenu = false;
function openProfile() {
  if (mode === 'player') backToList();
  ppFromMenu = mode === 'browse' || mode === 'guide';
  showProfiles();
}
/** Back from the profile picker opened with the profile button: to the channel list, nothing reloaded. */
function closeProfiles() {
  show('profiles', false);
  ppFromMenu = false;
  openBrowse();
  sel = -1; headIdx = 4;
  renderList();
}
// ---------- settings: language, subtitle size and background ----------
var SUB_SIZES = [{ n: 'Kicsi', v: 1.8 }, { n: 'Közepes', v: 2.4 }, { n: 'Nagy', v: 3.1 }, { n: 'Nagyon nagy', v: 3.9 }];
var subSizeIdx = 1;
var SUB_BGS = [{ n: 'Fekete', bg: 'rgba(0,0,0,.78)', sh: 'none' },
  { n: 'Átlátszó', bg: 'transparent', sh: '0 0 .12em #000, 0 0 .12em #000, .06em .06em .1em #000' }];
var subBgIdx = 0, setRow = 0; // setRow: -1 = back button, 0 = language, 1 = quality, 2 = size, 3 = background, 4 = full screen at start, 5 = kids PIN
function qualityIdx() { var q = getQuality(); for (var i = 0; i < QUALITIES.length; i++) if (QUALITIES[i].id === q) return i; return 0; }
try { var _sb = parseInt(localStorage.getItem('subBg'), 10); if (_sb >= 0 && _sb < SUB_BGS.length) subBgIdx = _sb; } catch (e) {}
try { var _ss = parseInt(localStorage.getItem('subSize'), 10); if (_ss >= 0 && _ss < SUB_SIZES.length) subSizeIdx = _ss; } catch (e) {}
function applySubSize() {
  var st = document.documentElement.style;
  st.setProperty('--cue-size', SUB_SIZES[subSizeIdx].v + 'vw');
  st.setProperty('--cue-bg', SUB_BGS[subBgIdx].bg);
  st.setProperty('--cue-shadow', SUB_BGS[subBgIdx].sh);
}
applySubSize();
function renderOpts(boxId, list, cur, row, onPick) {
  var box = $(boxId);
  box.innerHTML = '';
  list.forEach(function (o, i) {
    var b = document.createElement('span');
    b.className = 's-opt' + (i === cur ? ' on' : '') + (i === cur && row === setRow ? ' focus' : '');
    b.textContent = o.raw ? o.n : T(o.n);
    b.onclick = function () { setRow = row; onPick(i); };
    box.appendChild(b);
  });
}
var pinResetAsk = false;
function pinResetPress() {
  if (kidsMode() || !kidsPin()) return;
  if (!pinResetAsk) { pinResetAsk = true; renderSettings(); return; }
  pinResetAsk = false;
  try { localStorage.removeItem('kidsPin'); } catch (e) {}
  renderSettings();
  toast(T('A gyerekprofil PIN-kódja törölve. Következő megnyitáskor újat kell megadni.'), true, 4000);
}
function settingsMaxRow() { return kidsMode() ? 4 : 5; }
function fullAtStart() { try { return localStorage.getItem('fullAtStart') === '1'; } catch (e) { return false; } }
function toggleFullAtStart() {
  try { localStorage.setItem('fullAtStart', fullAtStart() ? '0' : '1'); } catch (e) {}
  renderSettings();
}
function langIdx() { for (var i = 0; i < LANGS.length; i++) if (LANGS[i].id === LANG) return i; return 0; }
function renderSettings() {
  renderOpts('s-lang', LANGS.map(function (l) { return { n: l.n, raw: true }; }), langIdx(), 0, function (i) { setLang(LANGS[i].id); });
  renderOpts('s-quality', QUALITIES, qualityIdx(), 1, function (i) { setQuality(QUALITIES[i].id); renderSettings(); });
  $('s-qnote').textContent = getQuality() === 'auto' ? T('A képminőség az internet sebességéhez igazodik.') : '';   // a note for Automatic only
  renderOpts('s-sizes', SUB_SIZES, subSizeIdx, 2, setSubSize);
  renderOpts('s-bgs', SUB_BGS, subBgIdx, 3, setSubBg);
  // reset the kids PIN: only outside a kids profile, confirmed with a second OK
  $('s-pinrow').style.display = kidsMode() ? 'none' : '';
  var pinLabel = !kidsPin() ? 'Nincs beállítva' : pinResetAsk ? 'Biztosan? OK: igen' : 'Visszaállítás';
  renderOpts('s-pin', [{ n: pinLabel }], 0, 5, function () { pinResetPress(); });
  $('s-full').className = 's-opt' + (fullAtStart() ? ' on' : '') + (setRow === 4 ? ' focus' : '');
  $('s-full').textContent = T(fullAtStart() ? 'Be' : 'Ki');
  $('s-back').className = 's-back' + (setRow === -1 ? ' focus' : '');
  // the sample is proportional to the real TV picture: subtitles scale with the screen width, here with the preview width
  var sm = $('s-sample');
  var pw = sm.parentNode.clientWidth || window.innerWidth * 0.5;
  sm.style.fontSize = (SUB_SIZES[subSizeIdx].v / 100 * pw) + 'px';
  sm.style.background = SUB_BGS[subBgIdx].bg;
  sm.style.textShadow = SUB_BGS[subBgIdx].sh;
}
function setSubBg(i) {
  subBgIdx = Math.max(0, Math.min(SUB_BGS.length - 1, i));
  try { localStorage.setItem('subBg', String(subBgIdx)); } catch (e) {}
  applySubSize();
  renderSettings();
}
function setSubSize(i) {
  subSizeIdx = Math.max(0, Math.min(SUB_SIZES.length - 1, i));
  try { localStorage.setItem('subSize', String(subSizeIdx)); } catch (e) {}
  applySubSize();
  renderSettings();
}
var settingsFromProfile = false;
function openSettings() {
  pinResetAsk = false;
  settingsFromProfile = false;
  mode = 'settings';
  setRow = 1;
  show('settings', true);
  renderSettings();
}
function closeSettings() {
  show('settings', false);
  mode = 'browse';
  sel = -1; headIdx = 6;          // back on the gear
  renderList();
}
$('l-settings').onclick = openSettings;
$('s-back').onclick = closeSettings;
$('s-full').onclick = function () { setRow = 4; toggleFullAtStart(); };
$('s-back').onmouseenter = function () { if (mode === 'settings') { setRow = -1; renderSettings(); } };

// ---------- language ----------
var FLAGS = {
  hu: '<svg viewBox="0 0 30 30"><rect width="30" height="10" fill="#ce2939"/><rect y="10" width="30" height="10" fill="#fff"/><rect y="20" width="30" height="10" fill="#477050"/></svg>',
  en: '<svg viewBox="0 0 60 60"><rect width="60" height="60" fill="#012169"/><path d="M0 0L60 60M60 0L0 60" stroke="#fff" stroke-width="12"/><path d="M0 0L60 60M60 0L0 60" stroke="#c8102e" stroke-width="4"/><path d="M30 0v60M0 30h60" stroke="#fff" stroke-width="18"/><path d="M30 0v60M0 30h60" stroke="#c8102e" stroke-width="10"/></svg>'
};
function renderLoginLang() {
  var box = $('lg-langs');
  box.innerHTML = '';
  LANGS.forEach(function (l) {
    var b = document.createElement('span');
    b.className = 'flag' + (l.id === LANG ? ' on' : '');
    b.title = l.n;
    b.innerHTML = FLAGS[l.id];
    b.onclick = function () { setLang(l.id); setFocus('login', 3); };
    box.appendChild(b);
  });
}
/** After a language change, re-render the visible dynamic texts. */
function onLangChange() {
  renderLoginLang();
  if (mode === 'settings') renderSettings();
  if (mode === 'profiles') showProfiles(true);
  if (channels && channels.length) { try { renderList(); renderGuide(); } catch (e) {} }
  if ($('ov').className.indexOf('hidden') < 0) { try { renderOverlay(); } catch (e) {} }
}

function logout() {
  kidsGate(true, doLogout);            // out of a kids profile: PIN
}
function doLogout() {
  setKidsLocal(false);
  stopStream();
  postJson('/api/logout').catch(function () {}).then(function () {
    channels = [];
    epg = {};
    cur = -1;
    profileId = null;
    profileName = null;
    profileList = [];
    showLogin(T('Kijelentkeztél.'));
  });
}
$('l-profile').onclick = openProfile;
$('l-gear').onclick = function () { if (mode === 'browse') openSettings(); };
$('l-exit').onclick = function () { exitApp(true); };
$('pp-logout').onclick = function () { ppIdx = -1; renderProfiles(); logout(); };

/** direct: the Exit button closes the app at once; otherwise webOS asks (Back key) */
function exitApp(direct) {
  stopStream();
  if (!IS_TV) return;
  if (direct) {
    try { window.close(); } catch (e) {}
    setTimeout(function () { if (window.PalmSystem && PalmSystem.platformBack) PalmSystem.platformBack(); }, 1500);   // if close() did nothing
    return;
  }
  if (window.PalmSystem && PalmSystem.platformBack) PalmSystem.platformBack();
}

// ---------- profile picker ----------
function loadProfiles() {
  return api('/api/profiles').then(function (l) { profileList = (l || []).concat([{ id: KIDS_ID, name: T('Gyerek'), child: true, local: true }]); return profileList; }, function (e) {
    if (e.needLogin) throw e;
    console.warn('Profilok nem elérhetők:', e.message);
    profileList = [{ id: KIDS_ID, name: T('Gyerek'), child: true, local: true }];
    return profileList;
  });
}

var PP_COLORS = ['#00a4b2', '#3b6fd8', '#d8873b', '#8a4fd8', '#2fa36b'];
/** The Kids profile's name follows the UI language. */
function profLabel(p) { return p.local ? T('Gyerek') : p.name; }
/** The active profile as shown in the header: initial + colour as in the picker, and the name. */
function activeProfile() {
  for (var i = 0; i < profileList.length; i++) {
    var p = profileList[i];
    if (kidsLocal() ? p.local : (p.id === profileId && !p.local)) return { name: profLabel(p), color: PP_COLORS[i % PP_COLORS.length] };
  }
  return { name: profileName || T('Profil'), color: PP_COLORS[0] };
}
function showProfiles(keep) {
  var keepIdx = ppIdx;
  stopStream();
  mode = 'profiles';
  document.body.className = '';
  hideSplash();
  hideAllScreens();
  $('pp-err').textContent = '';
  var box = $('pp-items');
  box.innerHTML = '';
  ppIdx = 0;
  profileList.forEach(function (p, i) {
    if (kidsLocal() ? p.local : p.id === profileId) ppIdx = i;
    var el = document.createElement('div');
    el.className = 'pp';
    el.innerHTML = '<div class="av"></div><div class="nm"></div><div class="tag2"></div>';
    el.querySelector('.av').textContent = (profLabel(p) || '?').charAt(0).toUpperCase();
    el.querySelector('.av').style.background = PP_COLORS[i % PP_COLORS.length];
    el.querySelector('.nm').textContent = profLabel(p);
    el.querySelector('.tag2').textContent = p.local ? T('Csak ezen a TV-n') : p.child ? T('Gyerek') : (p.pin ? T('PIN védett') : '');
    el.onclick = function () { ppIdx = i; chooseProfile(); };
    box.appendChild(el);
  });
  if (keep) ppIdx = keepIdx;
  $('pp-logout').style.display = profileId || kidsLocal() || user ? '' : 'none';
  var acct = $('pp-acct');
  acct.textContent = '';
  if (user) {
    acct.appendChild(document.createTextNode(T('Bejelentkezve: ')));
    var b = document.createElement('b');
    b.textContent = String(user);
    acct.appendChild(b);
  }
  show('profiles', true);
  renderProfiles();
}
function renderProfiles() {
  var els = $('pp-items').children;
  for (var i = 0; i < els.length; i++) els[i].className = 'pp' + (i === ppIdx ? ' focus' : '');
  $('pp-logout').className = 'secondary' + (ppIdx === -1 ? ' focus' : '');
  document.querySelector('#profiles .pp-hint').textContent = ppFromMenu
    ? T('◀ ▶ választás · OK kiválasztás · ▼ kijelentkezés · Vissza: mégse') : T('◀ ▶ választás · OK kiválasztás · ▼ kijelentkezés');
}
function ppActive() {
  for (var i = 0; i < profileList.length; i++) if (kidsLocal() ? profileList[i].local : (profileList[i].id === profileId && !profileList[i].local)) return i;
  return 0;
}
function chooseProfile() {
  var p = profileList[ppIdx];
  if (!p) return;
  if (ppFromMenu && ppIdx === ppActive() && channels.length) { closeProfiles(); return; }
  if (p.child) {                                     // into a kids profile: a PIN must exist first
    if (kidsMode() && (p.local ? kidsLocal() : p.id === profileId)) { show('profiles', false); ppFromMenu = false; startApp(); return; }
    return kidsGate(false, function () { kidsGate(true, function () { switchProfile(p); }); });
  }
  kidsGate(true, function () { switchProfile(p); });   // out of a kids profile: PIN
}
function switchProfile(p) {
  if (p.local) { setKidsLocal(true); show('profiles', false); ppFromMenu = false; startApp(); return; }
  $('pp-err').textContent = T('Profil betöltése…');
  postJson('/api/profile', { id: p.id, name: p.name }).then(function (r) {
    setKidsLocal(false);
    profileId = r.profileId;
    profileName = r.profileName;
    show('profiles', false);
    ppFromMenu = false;
    startApp();
  }).catch(function (e) {
    $('pp-err').textContent = T('Nem sikerült a profilváltás: ') + T(e.message);
  });
}

function afterLogin() {
  return loadProfiles().then(function (l) {
    if (kidsLocal()) startApp();                       // closed in the kids profile: start there
    else if (l.length > 1 && !profileId) { startFull = false; showProfiles(); }
    else {
      var own = l.filter(function (p) { return !p.local; });   // the TV-only Kids profile is always in the list
      if (own.length === 1 && !profileName) profileName = own[0].name;
      startApp();
    }
  });
}

// ---------- keys / remote control ----------
document.addEventListener('keydown', function (e) {
  var k = e.keyCode;
  var isBack = k === KEY.BACK || k === KEY.ESC || (k === KEY.BACKSPACE && mode !== 'login');
  if (pinOpen()) { if (pinKey(e, k, isBack)) { e.preventDefault(); e.stopPropagation(); } return; }

  if (mode === 'login') {
    var typing = document.activeElement && document.activeElement.tagName === 'INPUT';
    if (k === KEY.UP) setFocus('login', focusIdx - 1);
    else if (k === KEY.DOWN) setFocus('login', focusIdx + 1);
    else if (focusIdx === 3 && (k === KEY.LEFT || k === KEY.RIGHT)) {
      var li = langIdx() + (k === KEY.LEFT ? -1 : 1);
      if (li >= 0 && li < LANGS.length) setLang(LANGS[li].id);
    }
    else if (k === KEY.OK) {
      if (focusIdx === 3) { if (!LANG_CHOSEN) setLang(LANG); setFocus('login', $('lg-user').value ? 1 : 0); }
      else if (focusIdx === 2 || (focusIdx === 1 && $('lg-pass').value)) submitLogin();
      else setFocus('login', focusIdx + 1);
    } else if (isBack && !typing) exitApp();
    else return;
    e.preventDefault();
    return;
  }
  if (mode === 'profiles') {
    if (ppIdx === -1) {                                 // on Sign out
      if (k === KEY.UP) { ppIdx = ppActive(); renderProfiles(); }
      else if (k === KEY.OK) logout();
      else if (isBack) { ppIdx = ppActive(); renderProfiles(); }
      else if (k !== KEY.LEFT && k !== KEY.RIGHT && k !== KEY.DOWN) return;
      e.preventDefault();
      return;
    }
    if (k === KEY.LEFT) { ppIdx = Math.max(0, ppIdx - 1); renderProfiles(); }
    else if (k === KEY.RIGHT) { ppIdx = Math.min(profileList.length - 1, ppIdx + 1); renderProfiles(); }
    else if (k === KEY.DOWN) { ppIdx = -1; renderProfiles(); }
    else if (k === KEY.OK) chooseProfile();
    else if (isBack && ppFromMenu && channels.length) closeProfiles();
    else if (isBack) { if (profileId || kidsLocal()) { show('profiles', false); startApp(); } else exitApp(); }
    else return;
    e.preventDefault();
    return;
  }
  if (mode === 'settings') {
    if (k === KEY.UP || k === KEY.DOWN) {
      pinResetAsk = false;
      setRow = Math.max(-1, Math.min(settingsMaxRow(), setRow + (k === KEY.UP ? -1 : 1)));
      renderSettings();
    }
    else if ((setRow === -1 || setRow >= 4) && (k === KEY.LEFT || k === KEY.RIGHT)) { /* single button rows */ }
    else if (setRow === 4 && k === KEY.OK) toggleFullAtStart();
    else if (setRow === 5 && k === KEY.OK) pinResetPress();
    else if (k === KEY.LEFT || k === KEY.RIGHT) {
      var d = k === KEY.LEFT ? -1 : 1;
      if (setRow === 0) { var li = langIdx() + d; if (li >= 0 && li < LANGS.length) setLang(LANGS[li].id); }
      else if (setRow === 1) { var qi = qualityIdx() + d; if (qi >= 0 && qi < QUALITIES.length) { setQuality(QUALITIES[qi].id); renderSettings(); } }
      else if (setRow === 2) setSubSize(subSizeIdx + d); else setSubBg(subBgIdx + d);
    }
    else if (k === KEY.OK || isBack) closeSettings();
    else return;
    e.preventDefault();
    return;
  }
  if (mode !== 'browse' && mode !== 'player' && mode !== 'guide') return;
  if ((k >= 48 && k <= 57) || (k >= 96 && k <= 105)) { digit(String((k - 48) % 48 % 10)); e.preventDefault(); return; }
  if (k === KEY.RED || k === KEY.P) { gFrom = false; if (mode === 'guide') { g.ret = 'browse'; closeGuide(); } openProfile(); e.preventDefault(); return; }
  if (k === KEY.GUIDE && e.repeat) { e.preventDefault(); return; }   // held down: open or close only once
  if (mode !== 'guide' && (k === KEY.GUIDE || k === KEY.GREEN || k === KEY.G)) { openGuide(); e.preventDefault(); return; }
  var handled = mode === 'browse' ? browseKey(k, isBack) : mode === 'guide' ? guideKey(k, isBack) : playerKey(k, isBack);
  if (handled) e.preventDefault();
});

// Stop the stream when the app goes to the background (the provider limits concurrent DRM sessions)
document.addEventListener('visibilitychange', function () {
  if (mode !== 'player' && mode !== 'browse' && mode !== 'guide') return;
  if (document.hidden) {
    if (!streamOn) return;
    var cp = cuPos();
    resumePos = cp ? cp.pos : 0;
    stopStream();
    resumeOnShow = true;
  } else if (resumeOnShow) {
    resumeOnShow = false;
    startStream(cur, cu ? cuOpts(resumePos) : null);     // catch-up continues where it was
    if (mode === 'player') showOverlay('play');
  }
});
window.addEventListener('pagehide', beaconStop);

// ---------- startup ----------
function loadEpg() {
  return api('/api/epg').then(function (m) {
    epg = m || {};
    if (mode === 'browse') tickList();
    if (mode === 'player' && overlayVisible()) renderOverlay();
  }).catch(function (e) { console.warn('EPG hiba', e); });
}

/** Load the channels, then show the channel list. Does not start playback. */
// ---------- splash: logo in the centre, shrinks into the header after loading ----------
var splashStart = Date.now();
var splashDone = false;
function hideSplash() {
  if (splashDone) return;
  splashDone = true;
  var wait = Math.max(0, 900 - (Date.now() - splashStart)); // keep it visible for at least a moment
  setTimeout(function () {
    var sp = $('splash'), lg = $('sp-logo'), tb = $('tb-logo');
    var target = tb && tb.offsetParent ? tb.getBoundingClientRect() : null;
    if (target && target.width) {
      var r = lg.getBoundingClientRect();
      lg.style.transform = 'translate(' + (target.left - r.left) + 'px,' + (target.top - r.top) + 'px) scale(' + (target.width / r.width) + ')';
    } else {
      lg.style.opacity = '0';
    }
    sp.className = 'out';
    setTimeout(function () { if (tb) tb.style.visibility = ''; sp.style.display = 'none'; }, 1250);
  }, wait);
}
$('tb-logo').style.visibility = 'hidden'; // the big logo flies into the header logo's place

var startFull = false;   // open the last channel full screen (Settings); only for the first start, not after signing in or choosing a profile
function startApp() {
  mode = 'loading';
  show('loading', true);
  $('loading').textContent = T('Csatornák betöltése…');
  return api('/api/channels').then(function (list) {
    channels = kidsMode() ? list.filter(isKidsChannel) : list;
    normalizeNumbers();
    catCache = null; rowCache = {}; $('l-items').innerHTML = ''; guideReset(); gFrom = false;
    document.documentElement.classList.toggle('kids', kidsMode());   // on <html>: body.className is rewritten often
    if (kidsMode()) { catFilter = null; tab = 'all'; }
    show('loading', false);
    if (!channels.length) { hideSplash(); throw new Error(kidsMode() ? T('Nincs gyerekcsatorna az előfizetésedben') : T('Nincs elérhető csatorna az előfizetésedben')); }
    var last = null;
    try { last = localStorage.getItem('lastChannel'); } catch (e) {}
    cur = -1;
    for (var i = 0; i < channels.length; i++) if (channels[i].drmId === last) cur = i;
    // always start on the All channels tab
    openBrowse('all');
    hideSplash();
    // the last watched channel starts small in the list, or full screen if that is set in Settings
    if (cur >= 0 && startFull) openPlayer(cur);
    else if (cur >= 0 && !streamOn) startStream(cur);
    startFull = false;
    loadEpg();
    if (!timersStarted) {
      timersStarted = true;
      setInterval(function () { if (mode === 'browse' || mode === 'player' || mode === 'guide') loadEpg(); }, 5 * 60 * 1000);
      setInterval(function () { if (mode === 'browse') tickList(); }, 60 * 1000);
    }
  }).catch(function (e) {
    if (e.needLogin) return;
    hideSplash();
    show('loading', true);
    $('loading').textContent = T('Hiba: ') + T(e.message);
  });
}

startService()
  .then(initPlayer)
  .then(function () { return api('/api/status'); })
  .then(function (st) {
    user = st.user;
    profileId = st.profileId;
    profileName = st.profileName;
    if (st.loggedIn) { startFull = fullAtStart(); return afterLogin(); }
    showLogin();
  })
  .catch(function (e) {
    show('loading', true);
    $('loading').textContent = T('Hiba: ') + T(e.message);
  });

$('tab-fav').onclick = function () { setTab('fav'); };
$('tab-all').onclick = function () { if (tab === 'all') { sel = -1; headIdx = 0; if (ddOpen) closeDropdown(); else openDropdown(); } else setTab('all'); };
$('tab-cat').onclick = function () { setTab('cat'); };

// ---------- Magic Remote: hover and wheel ----------
[['tab-all', 0], ['tab-fav', 1], ['tab-guide', 5], ['l-profile', 4], ['l-gear', 6], ['l-exit', 7]].forEach(function (h) {
  $(h[0]).addEventListener('mouseenter', function () {
    if (!pointerMoved() || mode !== 'browse' || (sel === -1 && headIdx === h[1])) return;
    if (ddOpen && h[1] !== 0) closeDropdown();
    sel = -1; headIdx = h[1]; heartFocus = restartFocus = videoFocus = false; detailOpen = false;
    keepStart = true; renderList();
  });
});
$('l-items').addEventListener('wheel', function (e) {
  wheelStep(e, function (d) { if (mode === 'browse' && !detailOpen) { if (sel < 0 && d > 0) sel = -1; moveSel(d); } });
}, { passive: false });
$('cs-items').addEventListener('wheel', function (e) {
  wheelStep(e, function (d) { if (csOpen) sideKey(d > 0 ? KEY.DOWN : KEY.UP, false); });
}, { passive: false });
[['ov-back', 'back'], ['ov-prev', 'prev'], ['ov-next', 'next'], ['ov-nb-prev', 'prev'], ['ov-nb-next', 'next'],
 ['ov-play', 'play'], ['ov-golive', 'golive'], ['ov-fromstart', 'fromstart'], ['ov-gear', 'gear']].forEach(function (b) {
  $(b[0]).addEventListener('mouseenter', function () {
    if (!pointerMoved() || mode !== 'player' || ovFocus === b[1]) return;
    ovFocus = b[1]; showOverlay();
  });
});
// click on the timeline: seek there (where catch-up is available)
$('ov-tl').addEventListener('click', function (e) {
  if (mode !== 'player' || !tlAvailable()) return;
  var t = tlState(); if (!t) return;
  var r = $('ov-tl').getBoundingClientRect();
  var x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  tlTarget = Math.max(0, Math.min(t.live, x * t.dur));
  ovFocus = 'bar';
  clearTimeout(tlTimer); tlTimer = setTimeout(tlApply, 300);
  showOverlay();
});
$('ov-tl').addEventListener('mouseenter', function () {
  if (pointerMoved() && mode === 'player' && tlAvailable() && ovFocus !== 'bar') { ovFocus = 'bar'; showOverlay(); }
});
