/* TV guide: channels on the left, time across the top, days in a strip above.
 * The focus is a channel row and a moment (g.t); the focused programme is the one running at that moment,
 * so it stays right while data is still loading. Data is loaded per day and per block of channels, only for what is on screen. */
'use strict';

var G_SPAN = 2.5 * 3600;      // visible time
var G_STEP = 1800;
var G_ROWS = 7;
var G_BLOCK = 24;             // channels per request (OneTV is asked for at most 30 at once)
var G_BACK = 7, G_AHEAD = 10; // days; OneTV has about 8 days back (catch-up: 7) and 11 ahead
var G_KEEP = 40;              // day blocks kept in memory (about 0.4 MB each)
var G_TTL = 30 * 60;

var g = null;                 // state of the open guide
var gData = {};               // 'day|block' -> { map, at, busy, failed, used }
var gRows = {};               // channel index -> row element
var gFrom = false;            // the player was opened from the guide: Back returns there
var gLoadTimer = null, gUse = 0;

function dayStart(t) { var d = new Date(t * 1000); d.setHours(0, 0, 0, 0); return Math.floor(d.getTime() / 1000); }
function addDays(day, n) { var d = new Date(day * 1000); d.setDate(d.getDate() + n); return Math.floor(d.getTime() / 1000); }
function gFloor(t) { return Math.floor(t / G_STEP) * G_STEP; }
function gMin() { return addDays(dayStart(nowSec()), -G_BACK); }
function gMax() { return addDays(dayStart(nowSec()), G_AHEAD + 1); }

// ---------- data ----------
function guideReset() { gData = {}; gRows = {}; $('g-rows').innerHTML = ''; }
function guideEntry(i, t) { return gData[dayStart(t) + '|' + Math.floor(i / G_BLOCK)]; }
/** The programme of channel i at t. Without one: a filler up to the neighbouring programmes, or the whole day while it loads. */
function progAt(i, t) {
  var day = dayStart(t), e = guideEntry(i, t);
  var gap = { start: day, end: addDays(day, 1), title: '', filler: true };
  var ready = !!(e && e.map);
  // until the day arrives, the now / next data of the channel list already covers the next hours
  var list = (ready ? e.map : epg)[channels[i].channelId] || [];
  for (var n = 0; n < list.length; n++) {
    var p = list[n];
    if (p.start <= t && t < p.end) return p;
    if (p.end <= t) gap.start = Math.max(gap.start, p.end);
    else if (p.start > t) { gap.end = Math.min(gap.end, p.start); break; }
  }
  gap.loaded = ready;
  gap.title = T(ready ? 'Nincs műsoradat' : e && e.failed && !e.busy ? 'Nem sikerült betölteni' : 'Betöltés…');
  return gap;
}
function guideLoad() {
  if (mode !== 'guide') return;
  var want = {}, end = g.win + G_SPAN - 1;
  for (var r = g.top; r < Math.min(g.list.length, g.top + G_ROWS); r++) {
    var b = Math.floor(g.list[r] / G_BLOCK);
    want[dayStart(g.win) + '|' + b] = [dayStart(g.win), b];
    want[dayStart(end) + '|' + b] = [dayStart(end), b];
  }
  Object.keys(want).forEach(function (k) { guideFetch(k, want[k][0], want[k][1]); });
}
function guideFetch(key, day, block) {
  var e = gData[key] || (gData[key] = {}), store = gData, now = nowSec();
  e.used = ++gUse;
  if (e.busy || (e.map && now - e.at < G_TTL) || (e.failed && now - e.failed < 20)) return;
  e.busy = true;
  var ids = channels.slice(block * G_BLOCK, (block + 1) * G_BLOCK).map(function (c) { return c.channelId; }).filter(Boolean);
  api('/api/guide?from=' + day + '&to=' + addDays(day, 1) + '&ids=' + ids.map(encodeURIComponent).join(',')).then(function (m) {
    e.map = m || {}; e.at = nowSec(); e.failed = 0;
  }, function (err) { e.failed = nowSec(); console.warn('guide', err); }).then(function () {
    e.busy = false;
    if (store !== gData) return;          // another profile was opened meanwhile
    var keys = Object.keys(gData).filter(function (k) { return !gData[k].busy; });
    if (keys.length > G_KEEP) {
      keys.sort(function (a, b) { return gData[a].used - gData[b].used; });
      keys.slice(0, keys.length - G_KEEP).forEach(function (k) { delete gData[k]; });
    }
    if (mode === 'guide') renderGuide();
  });
}

// ---------- open / close ----------
function guideList(favs) {
  if (!favs) return view('all');
  var f = getFavs(), out = [];
  channels.forEach(function (c, i) { if (f.indexOf(c.drmId) >= 0) out.push(i); });
  return out;
}
/** keep: return to where the guide was (after watching something from it). */
function openGuide(keep) {
  if (!channels.length || (mode !== 'browse' && mode !== 'player')) return;
  var fromPlayer = mode === 'player', at = cur;
  if (!fromPlayer && sel >= 0 && view()[sel] != null) at = view()[sel];
  closeSide(); show('zapbar', false); hideOverlay(); show('spinner', false);
  ddOpen = detailOpen = videoFocus = false;
  mode = 'guide';
  guidePip();
  placePip();
  show('list', false); show('detail', false);
  if (keep && g) { g.zone = 'grid'; g.more = false; }
  else {
    var favs = !kidsMode() && tab === 'fav' && guideList(true).length > 0, list = guideList(favs);
    if (at >= 0 && list.indexOf(at) < 0) { favs = false; list = channels.map(function (_, i) { return i; }); }
    g = { list: list, favs: favs, row: Math.max(0, list.indexOf(at)), top: 0, zone: 'grid', si: 0, more: false, ret: fromPlayer ? 'player' : 'browse' };
    guideNow();
  }
  gFrom = false;
  show('guide', true);
  renderGuide();
}
function closeGuide() {
  var toPlayer = g.ret === 'player' && streamOn;
  g.choose = null;
  show('guide', false); show('g-more', false); show('g-choose', false);
  if (!toPlayer) { openBrowse(tab); return; }
  mode = 'player';
  document.body.className = '';
  placePip();
  showOverlay('play');
}
/** The running stream stays visible in the corner (same stream, no new session). */
function guidePip() { document.body.className = 'guide' + (streamOn ? ' gpip' : ''); }
function guideNow() { g.t = nowSec(); g.win = gFloor(g.t) - G_STEP; }
function guideDay(day) {
  var today = dayStart(nowSec());
  if (day === today) { guideNow(); return; }
  g.t = Math.min(addDays(day, 1) - 60, day + (g.t - dayStart(g.t)));
  g.win = gFloor(g.t) - G_STEP;
}
function guideFavs() {
  var i = g.list[g.row], list = guideList(!g.favs);
  if (!list.length) { toast(T('Még nincs kedvenc csatornád.'), true); return; }
  g.favs = !g.favs; g.list = list;
  g.row = Math.max(0, list.indexOf(i));
}
/** Number keys: go to that channel's row. */
function guideGo(i) {
  if (g.list.indexOf(i) < 0) { g.favs = false; g.list = channels.map(function (_, n) { return n; }); }
  g.row = g.list.indexOf(i); g.zone = 'grid'; g.more = false; g.choose = null;
  renderGuide();
}

// ---------- actions ----------
function canReplay(p) { return !p.filler && !!p.cu && p.end <= nowSec() && p.start > nowSec() - 7 * 86400; }
function isLive(p) { var n = nowSec(); return p.start <= n && n < p.end; }
function guideOk() {
  var i = g.list[g.row], p = progAt(i, g.t);
  if (p.filler && !isLive(p)) return;
  if (!isLive(p) && !canReplay(p)) {
    if (p.end <= nowSec()) toast(T('Ez a műsor nem nézhető vissza (a szolgáltató nem engedi).'), true, 4000);
    else { g.more = true; renderGuide(); }
    return;
  }
  if (!progAllowed(p) || (isLive(p) && !progAllowed(nowNext(channels[i]).now))) { toast(T('Ez a műsor nem gyerekeknek való.'), true, 4000); return; }
  // a running programme that can be watched from its start: ask live or from the start
  if (isLive(p) && fromStartOk(p)) { g.choose = { i: i, p: p, idx: 0 }; renderGuide(); return; }
  guidePlay(i, p, false);
}
function guidePlay(i, p, fromStart) {
  g.choose = null; show('g-choose', false);
  if (view().indexOf(i) < 0) { tab = 'all'; catFilter = null; }   // CH+ / CH- step through a list that has this channel
  show('guide', false); show('g-more', false);
  gFrom = true; g.ret = 'browse';
  var same = i === cur && streamOn;
  var live = isLive(p) && !fromStart;
  if (live && !(same && cu)) { openPlayer(i); return; }
  mode = 'player';
  document.body.className = '';
  placePip();
  if (!live && !fromStart && same && cu && cu.prog.start === p.start) { showOverlay('play'); return; }   // already playing
  cur = i;
  if (live) backToLive(); else playCatchup(i, p);
}
function renderChoose() {
  var c = g.choose;
  show('g-choose', !!c);
  if (!c) return;
  setText($('gc-sub'), channels[c.i].name + ' · ' + hhmm(c.p.start) + ' – ' + hhmm(c.p.end));
  setText($('gc-title'), c.p.title);
  $('gc-live').className = 'gc-btn' + (c.idx === 0 ? ' focus' : '');
  $('gc-start').className = 'gc-btn' + (c.idx === 1 ? ' focus' : '');
}
function guideMove(dir) {
  var i = g.list[g.row], p = progAt(i, g.t), t = dir > 0 ? p.end : p.start - 1;
  if (t < gMin() || t >= gMax()) return;
  var n = progAt(i, t);
  if (dir > 0 && n.start > g.win + G_SPAN - G_STEP) g.win = gFloor(n.start) - G_STEP * 2;
  if (dir > 0 && n.end > g.win + G_SPAN && n.start <= g.win) g.win = gFloor(t);
  if (dir < 0 && n.start < g.win) g.win = Math.max(gFloor(n.start), gFloor(n.end) - G_SPAN + G_STEP);
  // the moment that up / down keeps: now, or a little inside the visible part, so the neighbour beside it gets the focus
  var a = Math.max(n.start, g.win), b = Math.min(n.end, g.win + G_SPAN);
  g.t = n.filler && !n.loaded ? t : isLive(n) ? nowSec() : a + Math.min(1200, Math.max(0, (b - a) / 2));
}
function guideRow(d) { g.row = Math.max(0, Math.min(g.list.length - 1, g.row + d)); }
function guideShift(dir) {        // the arrows beside the times, wheel with Shift
  g.win += dir * G_STEP * 3;
  g.t = Math.max(g.win, Math.min(g.win + G_SPAN - 60, g.t));
}

/** Strip items: now, favourites, then the days. */
function stripItems() {
  var out = [{ id: 'now' }], today = dayStart(nowSec());
  if (!kidsMode()) out.push({ id: 'fav' });
  for (var d = -G_BACK; d <= G_AHEAD; d++) out.push({ day: addDays(today, d) });
  return out;
}
function stripDay() {
  var items = stripItems(), day = dayStart(g.t);
  for (var n = 0; n < items.length; n++) if (items[n].day === day) return n;
  return 0;
}
function stripOk() {
  var it = stripItems()[g.si];
  if (it.id === 'fav') { guideFavs(); return; }
  if (it.id === 'now') guideNow(); else guideDay(it.day);
  g.zone = 'grid';
}

function guideKey(k, isBack) {
  if (k === KEY.GUIDE) { closeGuide(); return true; }   // the same button opens and closes it
  if (g.choose) {
    if (k === KEY.LEFT || k === KEY.RIGHT) g.choose.idx = k === KEY.LEFT ? 0 : 1;
    else if (k === KEY.OK) { var c = g.choose; guidePlay(c.i, c.p, c.idx === 1); return true; }
    else if (isBack) g.choose = null;
    renderGuide();
    return true;
  }
  if (g.more) {
    if (isBack || k === KEY.OK || k === KEY.INFO || k === KEY.I) g.more = false; else return true;
  }
  else if (k === KEY.GREEN || k === KEY.G) { guideNow(); g.zone = 'grid'; }
  else if (k === KEY.YELLOW) { if (!kidsMode()) guideFavs(); }
  else if (k === KEY.RW || k === KEY.FF) {
    var day = addDays(dayStart(g.t), k === KEY.FF ? 1 : -1);
    if (day < gMin() || day >= gMax()) return true;
    guideDay(day); g.si = stripDay();
  }
  else if (g.zone === 'strip') {
    var items = stripItems();
    if (isBack) { closeGuide(); return true; }
    if (k === KEY.LEFT || k === KEY.RIGHT) {
      g.si = Math.max(0, Math.min(items.length - 1, g.si + (k === KEY.LEFT ? -1 : 1)));
      if (items[g.si].day) guideDay(items[g.si].day);
    }
    else if (k === KEY.DOWN) g.zone = 'grid';
    else if (k === KEY.OK) stripOk();
    else return false;
  }
  else if (isBack || (k === KEY.UP && g.row === 0)) { g.zone = 'strip'; g.si = stripDay(); }
  else if (k === KEY.UP) guideRow(-1);
  else if (k === KEY.DOWN) guideRow(1);
  else if (k === KEY.CH_UP) guideRow(-G_ROWS);
  else if (k === KEY.CH_DOWN) guideRow(G_ROWS);
  else if (k === KEY.LEFT) guideMove(-1);
  else if (k === KEY.RIGHT) guideMove(1);
  else if (k === KEY.OK) { guideOk(); return true; }
  else if (k === KEY.INFO || k === KEY.I) { if (!progAt(g.list[g.row], g.t).filler) g.more = true; }
  else return false;
  renderGuide();
  return true;
}

// ---------- drawing ----------
function gLocale(t, o) { return new Date(t * 1000).toLocaleDateString(LANG === 'hu' ? 'hu-HU' : 'en-GB', o); }
function dayName(day, long) {
  var today = dayStart(nowSec());
  if (day === today) return T('Ma');
  if (day === addDays(today, -1)) return T('Tegnap');
  if (day === addDays(today, 1)) return T('Holnap');
  return long ? gLocale(day, { weekday: 'long', month: 'short', day: 'numeric' })
    : gLocale(day, { weekday: 'short' }).replace('.', '') + ' ' + new Date(day * 1000).getDate() + (LANG === 'hu' ? '.' : '');
}
function gPct(t) { return (t - g.win) / G_SPAN * 100; }
function setStyle(el, k, v) { if (el['_' + k] !== v) { el['_' + k] = v; el.style[k] = v; } }
function setClass(el, c) { if (el.className !== c) el.className = c; }

function renderGuide() {
  if (mode !== 'guide' || !g) return;
  g.win = Math.max(gMin(), Math.min(gMax() - G_SPAN, g.win));
  // one row of context stays visible above and below the focus
  var last = Math.max(0, g.list.length - G_ROWS);
  if (!g.hold) {
    if (g.row < g.top + 1) g.top = g.row - 1;
    if (g.row > g.top + G_ROWS - 2) g.top = g.row - G_ROWS + 2;
  }
  g.hold = false;
  g.top = Math.max(0, Math.min(last, g.top));
  renderStrip();
  renderTimes();
  var box = $('g-rows'), want = [];
  for (var r = g.top; r < Math.min(g.list.length, g.top + G_ROWS); r++) {
    var i = g.list[r], row = gRows[i] || (gRows[i] = makeGuideRow(i));
    updateGuideRow(row, i, r);
    want.push(row);
  }
  Array.prototype.slice.call(box.childNodes).forEach(function (el) { if (want.indexOf(el) < 0) box.removeChild(el); });
  want.forEach(function (el, n) { if (box.childNodes[n] !== el) box.insertBefore(el, box.childNodes[n] || null); });
  renderInfo();
  clearTimeout(gLoadTimer);
  gLoadTimer = setTimeout(guideLoad, 200);     // running through days or channels loads only where it stops
}
function renderStrip() {
  var items = stripItems(), on = stripDay(), fixed = $('g-fixed'), days = $('g-days');
  var sig = LANG + items.length + items[items.length - 1].day;
  if (fixed._sig !== sig) {
    fixed._sig = sig; fixed.innerHTML = days.innerHTML = '';
    items.forEach(function (it, n) {
      var el = document.createElement('span');
      el.textContent = it.day ? dayName(it.day) : T(it.id === 'now' ? 'Most' : '♥ Kedvencek');
      el.onclick = function () { g.si = n; stripOk(); renderGuide(); };
      el.onmousemove = function () { if (pointerMoved() && !g.more && !(g.zone === 'strip' && g.si === n)) { g.zone = 'strip'; g.si = n; renderGuide(); } };
      (it.day ? days : fixed).appendChild(el);
    });
  }
  var els = Array.prototype.slice.call(fixed.children).concat(Array.prototype.slice.call(days.children));
  els.forEach(function (el, n) {
    var it = items[n], active = it.day ? n === on : it.id === 'fav' && g.favs;
    setClass(el, 'g-chip' + (active ? ' on' : '') + (g.zone === 'strip' && g.si === n ? ' focus' : ''));
  });
  var see = els[g.zone === 'strip' && items[g.si].day ? g.si : on];
  if (!pointerMoved()) days.scrollLeft = see.offsetLeft - (days.clientWidth - see.offsetWidth) / 2;
}
function renderTimes() {
  var box = $('g-times');
  while (box.children.length < G_SPAN / G_STEP) box.appendChild(document.createElement('span'));
  for (var n = 0; n < box.children.length; n++) setText(box.children[n], hhmm(g.win + n * G_STEP));
  var now = nowSec(), x = gPct(now), line = $('g-now');
  setText($('g-clock'), hhmm(now));
  line.style.display = x >= 0 && x <= 100 ? '' : 'none';
  line.style.left = x + '%';
}
function makeGuideRow(i) {
  var row = document.createElement('div'), ch = channels[i];
  row.innerHTML = '<div class="g-ch"><span class="num"></span><img alt=""><span class="nm"></span></div><div class="g-cells"></div>';
  row.querySelector('.num').textContent = chNum(ch);
  row.querySelector('.nm').textContent = ch.name;
  row.querySelector('.g-ch').onclick = function () { g.row = g.list.indexOf(i); g.t = nowSec(); g.zone = 'grid'; guideOk(); };
  row._cells = {};
  return row;
}
function updateGuideRow(row, i, r) {
  var ch = channels[i], box = row.lastChild, now = nowSec(), end = g.win + G_SPAN, keep = {}, t = g.win, guard = 0;
  var focus = g.row === r;
  setClass(row, 'g-row' + (focus ? ' focus' : '') + (i === cur && streamOn ? ' playing' : ''));
  setLogo(row.querySelector('img'), ch.logo);
  while (t < end && guard++ < 200) {
    var p = progAt(i, t), a = Math.max(p.start, t), b = Math.min(p.end, end), key = p.start + '|' + p.title;
    var c = row._cells[key];
    if (!c) {
      c = row._cells[key] = document.createElement('div');
      c.innerHTML = '<div class="g-t"></div><div class="g-h"></div>';
      box.appendChild(c);
      guideCellEvents(c, i);
    }
    keep[key] = true;
    c._p = p; c._a = a;
    var w = (b - a) / G_SPAN * 100, on = focus && g.t >= p.start && g.t < p.end;
    setStyle(c, 'left', gPct(a) + '%');
    setStyle(c, 'width', w + '%');
    var replay = canReplay(p);
    setClass(c, 'g-cell' + (p.filler ? ' filler' : p.end <= now ? (replay ? ' past' : ' past no') : isLive(p) ? ' live' : '') +
      (on ? (g.zone === 'grid' ? ' on' : ' at') : '') + (p.start < g.win ? ' cutl' : '') + (p.end > end ? ' cutr' : '') +
      (w < 4 ? ' tiny' : w < 10 ? ' small' : '') + (progAllowed(p) ? '' : ' blocked'));
    var title = c.firstChild;
    if (title._x !== p.title + replay) {
      title._x = p.title + replay;
      title.innerHTML = replay ? ICON_RESTART : '';
      title.appendChild(document.createTextNode(p.title));
    }
    setText(c.lastChild, p.filler ? '' : hhmm(p.start) + ' – ' + hhmm(p.end));
    t = Math.max(p.end, t + 60);
  }
  Object.keys(row._cells).forEach(function (k) { if (!keep[k]) { box.removeChild(row._cells[k]); delete row._cells[k]; } });
}
function guideCellEvents(c, i) {
  function pick() {
    g.row = g.list.indexOf(i); g.zone = 'grid'; g.hold = true;
    g.t = isLive(c._p) ? nowSec() : c._a;
  }
  c.onclick = function () { pick(); guideOk(); };
  c.onmousemove = function () { if (pointerMoved() && !g.more && !/ on\b/.test(c.className)) { pick(); renderGuide(); } };
}

function renderInfo() {
  var i = g.list[g.row], ch = channels[i], p = progAt(i, g.t), now = nowSec(), live = isLive(p), replay = canReplay(p);
  setLogo($('g-logo'), ch.logo);
  setText($('g-name'), ch.name);
  setText($('g-title'), p.title);
  var meta = $('g-meta'), badge = live ? 'ÉLŐ' : replay ? 'VISSZANÉZHETŐ' : '';
  meta.innerHTML = '';
  function add(cls, text) { if (!text) return; var s = document.createElement('span'); s.className = cls; s.textContent = text; meta.appendChild(s); }
  if (!p.filler) {
    add('g-badge' + (live ? ' live' : ''), badge && T(badge));
    add('g-when', dayName(dayStart(p.start), true) + ' ' + hhmm(p.start) + ' – ' + hhmm(p.end));
    add('', T(live ? 'még {0} perc' : '{0} perc', Math.max(1, Math.round((p.end - (live ? now : p.start)) / 60))));
    if (p.rating) add('age', p.rating.age + '+');
    add('g-bits', [p.genre, p.year, p.country].filter(Boolean).join(' · '));
  }
  setText($('g-desc'), p.filler ? '' : p.desc || p.syn || '');
  var ok = p.filler && !live ? '' : live ? (fromStartOk(p) ? 'élőben vagy az elejétől' : 'nézés élőben') : replay ? 'visszanézés az elejétől' : p.end <= now ? '' : 'részletek';
  if (g.zone === 'strip') setText($('g-hint'), T('◀ ▶ nap · OK / ▼: műsorok · Vissza: kilépés a műsorújságból'));
  else setText($('g-hint'), (ok ? 'OK: ' + T(ok) + ' · ' : '') + T('◀ ▶ ▲ ▼ mozgás · Vissza: napok'));
  show('g-more', g.more);
  renderChoose();
  if (g.more) {
    setText($('gm-title'), p.title);
    $('gm-meta').innerHTML = meta.innerHTML;
    setText($('gm-ch'), ch.name);
    setText($('gm-desc'), (p.syn || p.desc || T('Ehhez a műsorhoz nincs leírás.')));
  }
}

// ---------- pointer ----------
$('g-rows').addEventListener('wheel', function (e) {
  wheelStep(e, function (d) {
    if (mode !== 'guide' || g.more) return;
    g.top = Math.max(0, Math.min(Math.max(0, g.list.length - G_ROWS), g.top + d * 2));
    g.row = Math.max(g.top, Math.min(g.top + G_ROWS - 1, g.list.length - 1, g.row));
    g.zone = 'grid'; g.hold = true;
    renderGuide();
  });
}, { passive: false });
$('g-prev').onclick = function () { guideShift(-1); renderGuide(); };
$('g-next').onclick = function () { guideShift(1); renderGuide(); };
$('g-close').onclick = closeGuide;
$('g-pip').onclick = function () { if (streamOn) { g.ret = 'player'; closeGuide(); } };
$('g-more').onclick = function () { g.more = false; renderGuide(); };
$('gc-live').onclick = function () { if (g.choose) guidePlay(g.choose.i, g.choose.p, false); };
$('gc-start').onclick = function () { if (g.choose) guidePlay(g.choose.i, g.choose.p, true); };
$('gc-live').onmouseenter = function () { if (pointerMoved() && g.choose && g.choose.idx !== 0) { g.choose.idx = 0; renderChoose(); } };
$('gc-start').onmouseenter = function () { if (pointerMoved() && g.choose && g.choose.idx !== 1) { g.choose.idx = 1; renderChoose(); } };
$('g-choose').onclick = function (e) { if (e.target === this) { g.choose = null; renderGuide(); } };
// webOS opens its own guide for the Guide button, unless the app's window asks for the key
(function () {
  var name = '_WEBOS_ACCESS_POLICY_KEYS_GUIDE', w = window.webOSSystem && webOSSystem.window;   // the call differs between versions
  try { if (window.PalmSystem && PalmSystem.setWindowProperty) PalmSystem.setWindowProperty(name, 'true'); } catch (e) {}
  try { if (w && w.setProperty) w.setProperty(name, 'true'); } catch (e) {}
})();
$('tab-guide').onclick = function () { openGuide(); };
setInterval(function () { if (mode === 'guide') renderGuide(); }, 20000);
