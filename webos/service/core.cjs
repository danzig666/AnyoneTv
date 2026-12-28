'use strict';
// OneTV background engine: API client + Widevine license proxy + media proxy + programme guide, in one HTTP server.
// CommonJS and plain ES5: webOS 4 runs Node 0.12, webOS 5 Node 8.12, webOS 22 Node 12. What Node 0.12 lacks is in old-node.js.
// Used by the webOS JS service on the TV (webos/service/service.js) and by dev/server.mjs on a PC.
var http = require('http');
var https = require('https');
var tls = require('tls');
var crypto = require('crypto');
var fs = require('fs');
var nodePath = require('path');
var oldNode = require('./old-node.js');
var URL = oldNode.URL;

var API_BASE = 'https://api.production4ig.opentv.com';
var IMAGE_BASE = 'https://imageservice.production4ig.opentv.com';
var LICENSE_BASE = 'https://figp0hs7.anycast.nagra.com/FIGP0HS7';
var LICENSE_URL = LICENSE_BASE + '/wvls/contentlicenseservice/v1/licenses';
var RENEWAL_URL = LICENSE_BASE + '/ssm/v1/renewal-license-wv';
var TEARDOWN_URL = LICENSE_BASE + '/ssm/v1/sessions/teardown';
var NV_TENANT_ID = 'nagra';
var NV_TENANT_ID_2 = 'FIGP0HS7';
var SSO_SERVICE_ID = '4iGSSO';

var LOGIN_PUBKEY = [
  '-----BEGIN PUBLIC KEY-----',
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA2S2mwjXMhRrdy5CwbEu9',
  'ge3D/V/4W+R55x7LTyti6ZetuNMxa3Z0YjnHBmE5PazD8EBdW7nanxKCjVVY4Bvk',
  'J4cmKXsY5dW33P3xvepGg5aK6Q/Db2NhAJKMi7F+bziLS8k+/QeNeZs5gVwLQ+UV',
  '94FsE/rQlA3KmYLvihyt/gTqF9njOgzH+wrl+RiJHEdGtoouXypgZfve0EdBog2M',
  'dvobUaWq7IPv9ew6taKDug8SpDnOds7XjgEOwjMNxboPFPtGa2bRRwlXw9872Vtn',
  'FtcRSrylHiW1NjguQXngJXdj3fH34BRaOVlsLkejjNMupuTubYBBiPrmL5wIVyYn',
  'DQIDAQAB',
  '-----END PUBLIC KEY-----',
].join('\n');

// The web player was discontinued and Cloudflare blocks the "browser" profile; the Android profile works.
var PROFILES = {
  android: {
    hardware_model: 'Pixel 7', hardware_manufacturer: 'Google', hardware_type: 'Mobile',
    os_type: 'Android', os_version: '15', nagra_device_type: 'Android', nagra_target: 'mobile',
    screen_width: 1080, screen_height: 2400, playout_device_class: 'mobileDevice',
    user_agent: 'okhttp/5.0.0-SNAPSHOT', drm_user_agent: 'Android-SDK-5.34.0',
  },
  browser: {
    hardware_model: 'Chrome', hardware_manufacturer: 'Windows', hardware_type: 'Browser',
    os_type: 'Windows', os_version: '10', nagra_device_type: 'Browser', nagra_target: 'tv',
    screen_width: 1920, screen_height: 1080, playout_device_class: 'browser',
    user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    drm_user_agent: null,
  },
};

var LOGIN_ERRORS = {
  20001: 'ACCOUNT_CANCELED', 20002: 'ACCOUNT_SUSPENDED', 20003: 'DEVICE_DELETED',
  20004: 'DEVICE_DISABLED', 20006: 'DEVICE_ID_USED_FOR_ANOTHER_ACCOUNT', 20007: 'DEVICE_LIMIT_REACHED',
};

function ApiError(status, body, path) {
  var code = body ? (body.code != null ? body.code : body.errorCode) : null;
  var name = code && LOGIN_ERRORS[code] ? ' ' + LOGIN_ERRORS[code] : '';
  var msg = body && body.message ? ' – ' + body.message : '';
  var e = new Error('HTTP ' + status + name + ' – ' + path + msg);
  e.status = status;
  e.body = body;
  e.code = code;
  e.isApiError = true;
  return e;
}

/**
 * HTTP(S) request. Result: { status, headers, body: Buffer }.
 * Uses the built-in fetch when available (Node 18+; among TVs only webOS 26, which has Node 20).
 * webOS 4-25 (Node 0.12 / 8 / 12 / 16) use the https module below.
 */
function rawRequest(method, url, opts) {
  opts = opts || {};
  if (typeof fetch === 'function' && !opts.agent) {
    var init = { method: method, headers: opts.headers || {} };
    if (opts.body != null) init.body = opts.body;
    if (typeof AbortController === 'function') {
      var ac = new AbortController();
      setTimeout(function () { ac.abort(); }, opts.timeout || 20000);
      init.signal = ac.signal;
    }
    return fetch(url, init).then(function (res) {
      return res.arrayBuffer().then(function (ab) {
        var headers = {};
        res.headers.forEach(function (v, k) { headers[k] = v; });
        return { status: res.status, headers: headers, body: Buffer.from(ab) };
      });
    });
  }
  return rawRequestNode(method, url, opts);
}

// TLS settings for API calls made with the https module. With Node's default ClientHello
// (old cipher list, no ALPN) Cloudflare answers 403; with a browser-like cipher list,
// curves and ALPN it lets the request through (tested on Node 12.22 and 21.6).
var API_CIPHERS = [
  'TLS_AES_128_GCM_SHA256', 'TLS_AES_256_GCM_SHA384', 'TLS_CHACHA20_POLY1305_SHA256',
  'ECDHE-ECDSA-AES128-GCM-SHA256', 'ECDHE-RSA-AES128-GCM-SHA256', 'ECDHE-ECDSA-AES256-GCM-SHA384',
  'ECDHE-RSA-AES256-GCM-SHA384', 'ECDHE-ECDSA-CHACHA20-POLY1305', 'ECDHE-RSA-CHACHA20-POLY1305',
  'ECDHE-RSA-AES128-SHA', 'ECDHE-RSA-AES256-SHA', 'AES128-GCM-SHA256', 'AES256-GCM-SHA384', 'AES128-SHA', 'AES256-SHA',
].join(':');
var API_CURVES = 'X25519:P-256:P-384';
// Node 8 (webOS 5, OpenSSL 1.0.2) knows neither X25519 nor the TLS 1.3 ciphers, and refuses the whole list;
// Node 0.12 (webOS 4) takes no list of curves at all: it offers all it knows
function tlsAccepts(curves) {
  try { tls.createSecureContext({ ciphers: API_CIPHERS, ecdhCurve: curves }); return true; } catch (e) { return false; }
}
if (!tlsAccepts(API_CURVES)) {
  API_CIPHERS = API_CIPHERS.split(':').filter(function (c) { return c.indexOf('TLS_') !== 0; }).join(':');
  API_CURVES = tlsAccepts('P-256:P-384') ? 'P-256:P-384' : undefined;
}
var apiAgent = new https.Agent({ keepAlive: true, maxSockets: 6, ALPNProtocols: ['http/1.1'],
  ciphers: API_CIPHERS, ecdhCurve: API_CURVES });

/** Request options from a URL object: Node 8 has no request(url, options, callback). */
function urlOptions(u, o) {
  return Object.assign({ protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search }, o);
}

function rawRequestNode(method, url, opts) {
  return new Promise(function (resolve, reject) {
    var u = new URL(url);
    var lib = u.protocol === 'https:' ? https : http;
    var headers = Object.assign({}, opts.headers || {});
    var body = opts.body != null ? (Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(String(opts.body), 'utf8')) : null;
    // Without Content-Length Node would send a "chunked" body, which the Cloudflare firewall blocks.
    if (body) headers['Content-Length'] = body.length;
    else if (method === 'POST' || method === 'PUT') headers['Content-Length'] = 0;
    var agent = opts.agent || (lib === https ? apiAgent : undefined);
    var req = lib.request(urlOptions(u, { method: method, headers: headers, agent: agent }), function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () { resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }); });
      res.on('error', reject);
      res.on('aborted', function () { reject(new Error('Megszakadt a kapcsolat: ' + u.host)); }); // Node 12: no 'error' or 'end' here
    });
    req.setTimeout(opts.timeout || 20000, function () { req.destroy(new Error('Időtúllépés: ' + u.host)); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/** OneTV has no square logo for some channels (HTTP 500), only a 16:9 one. */
function channelLogoUrl(id, wide) {
  return IMAGE_BASE + '/images/v1/image/channel/' + encodeURIComponent(id) + '/logo?aspect=' + (wide ? '16x9&height=144' : '1x1&height=256') + '&imageFormat=webp&width=256';
}

/**
 * Channel logos on the TV's storage: the image server forbids the browser to keep them (no-store), so every start
 * downloaded all of them again. A missing logo is answered with a redirect to the image server and saved in the
 * background: the browser opens only 6 connections to this server, and logos must not hold up the video on them.
 */
var LOGO_MAX_AGE = 7 * 86400e3;     // older ones are still shown, and downloaded again in the background
var LOGO_RETRY = 3600e3;            // after a failed download
function createLogos(dir, log) {
  var busy = {}, failed = {}, queue = [], running = 0;
  function file(id) { return nodePath.join(dir, id.replace(/[^\w.-]/g, '_') + '.webp'); }
  function isWebp(b) { return b.length > 12 && b.length < 300000 && b.toString('binary', 0, 4) === 'RIFF' && b.toString('binary', 8, 12) === 'WEBP'; }
  function download(id, wide) {
    return rawRequest('GET', channelLogoUrl(id, wide), { timeout: 10000 }).then(function (r) {
      if (r.status === 200 && isWebp(r.body)) return r.body;
      if (!wide) return download(id, true);
      throw new Error('HTTP ' + r.status);
    });
  }
  function next() {
    if (running >= 2 || !queue.length) return;
    var id = queue.shift();
    running++;
    download(id).then(function (body) {
      var f = file(id), tmp = f + '.tmp';
      try { fs.mkdirSync(dir); } catch (e) {}
      fs.writeFileSync(tmp, body);       // renamed when complete: a power cut cannot leave half a picture
      fs.renameSync(tmp, f);
    }).catch(function (e) { failed[id] = Date.now(); log('logo not saved: ' + id + ' ' + e.message); })
      .then(function () { running--; delete busy[id]; next(); });
  }
  function save(id) {
    if (busy[id] || Date.now() - (failed[id] || 0) < LOGO_RETRY) return;
    busy[id] = true;
    queue.push(id);
    next();
  }
  return function (id, wide, res) {
    if (!/^[\w.:-]{1,80}$/.test(id)) { res.writeHead(404); return res.end(); }
    var f = file(id);
    fs.stat(f, function (e, st) {
      fs.readFile(f, function (e2, body) {
        if (e || e2 || !isWebp(body)) {
          if (dir) save(id);
          res.writeHead(302, { Location: channelLogoUrl(id, wide), 'Cache-Control': 'no-store' });
          return res.end();
        }
        if (Math.abs(Date.now() - st.mtime.getTime()) > LOGO_MAX_AGE) save(id);
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': body.length, 'Cache-Control': 'max-age=86400' });
        res.end(body);
      });
    });
  };
}

function createApi(profileName) {
  var DEVICE = PROFILES[(profileName || 'android').toLowerCase()] || PROFILES.android;

  function deviceHeaders() {
    return { 'Nagra-Device-Type': DEVICE.nagra_device_type, 'Nagra-Target': DEVICE.nagra_target };
  }

  function request(method, url, o) {
    o = o || {};
    var u = new URL(url);
    if (o.params) Object.keys(o.params).forEach(function (k) { u.searchParams.set(k, String(o.params[k])); });
    var headers = Object.assign({ 'User-Agent': DEVICE.user_agent, Accept: 'application/json, text/plain, */*' }, o.headers || {});
    var body = null;
    if (o.json !== undefined) {
      body = JSON.stringify(o.json);
      if (!Object.keys(headers).some(function (h) { return h.toLowerCase() === 'content-type'; }))
        headers['Content-Type'] = 'application/json';
    }
    return rawRequest(method, u.toString(), { headers: headers, body: body }).then(function (r) {
      var text = r.body.toString('utf8');
      var parsed = null;
      try { parsed = text ? JSON.parse(text) : null; } catch (e) {
        if (/<html/i.test(text)) {
          var title = (text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
          parsed = { message: 'HTML hibaoldal: ' + title.trim(), html: text };
        } else parsed = { message: text.slice(0, 300) };
      }
      if (r.status < 200 || r.status >= 300) throw ApiError(r.status, parsed, u.pathname);
      return parsed;
    });
  }

  function encryptPassword(password) {
    return crypto.publicEncrypt({ key: LOGIN_PUBKEY, padding: (crypto.constants || require('constants')).RSA_PKCS1_PADDING }, Buffer.from(password, 'utf8')).toString('base64');
  }

  function signIn(username, password, deviceId) {
    var data = { parameters: [{ name: 'username', value: username }, { name: 'password', value: encryptPassword(password) }] };
    if (deviceId) data.clientId = deviceId;
    else data.deviceInformation = {
      playoutDeviceClass: DEVICE.playout_device_class,
      device: {
        screen: { height: DEVICE.screen_height, width: DEVICE.screen_width },
        hardware: { model: DEVICE.hardware_model, manufacturer: DEVICE.hardware_manufacturer, type: DEVICE.hardware_type },
        OS: { type: DEVICE.os_type, version: DEVICE.os_version },
      },
    };
    return request('POST', API_BASE + '/ags/signOn', {
      json: data,
      headers: Object.assign({ 'x-auth-service-id': SSO_SERVICE_ID, 'nv-tenant-id': NV_TENANT_ID }, deviceHeaders()),
    });
  }

  function refreshAccessToken(refreshToken) {
    return request('POST', API_BASE + '/ias/v3/token/actions/refresh', {
      headers: Object.assign({ Authorization: 'Bearer ' + refreshToken, 'nv-tenant-id': NV_TENANT_ID }, deviceHeaders()),
    });
  }

  function toSession(resp, prev) {
    prev = prev || {};
    var now = Math.floor(Date.now() / 1000);
    if (!resp || !resp.access_token || !resp.refresh_token) throw new Error('Missing token in the login response');
    return {
      accessToken: resp.access_token,
      accessExpiry: now + (resp.expires_in || 0),
      refreshToken: resp.refresh_token,
      refreshExpiry: now + (resp.refresh_expires_in || 0),
      deviceId: resp.client_id || prev.deviceId || '',
    };
  }

  /** Valid session: refreshes or signs in again when needed (the deviceId is kept). */
  function ensureSession(session, username, password) {
    session = session || {};
    var now = Math.floor(Date.now() / 1000);
    if (session.accessToken && session.accessExpiry - 60 > now) return Promise.resolve(session);
    var login = function () {
      if (!username || !password) return Promise.reject(new Error('Missing OneTV username or password'));
      return signIn(username, password, session.deviceId || '').then(function (r) { return toSession(r, session); }, function (e) {
        if (e.isApiError && e.code === 20003 && session.deviceId)
          return signIn(username, password, '').then(function (r) { return toSession(r, {}); });
        throw e;
      });
    };
    if (session.refreshToken && session.refreshExpiry - 60 > now)
      return refreshAccessToken(session.refreshToken).then(function (r) { return toSession(r, session); }, login);
    return login();
  }

  function authHeaders(at) { return Object.assign({ Authorization: 'Bearer ' + at }, deviceHeaders()); }


  function getChannelList(at) {
    return Promise.all([
      request('GET', API_BASE + '/metadata/delivery/GLOBAL/btv/services', {
        headers: authHeaders(at),
        params: {
          sort: '[["editorial.tvChannel",1]]',
          filter: JSON.stringify({ 'technical.deviceType': { $in: [DEVICE.nagra_device_type] } }),
          limit: 10000,
        },
      }),
      request('GET', API_BASE + '/rmg/v1/user/entitlements', { headers: authHeaders(at) }),
    ]).then(function (rs) {
      var owned = {};
      ((rs[1] && rs[1].resourceSet) || []).forEach(function (e) { if (e.productId && e.status === 'SUBSCRIBED') owned[e.productId] = true; });
      var out = [];
      ((rs[0] && rs[0].services) || []).forEach(function (s) {
        var ed = s.editorial || {};
        var tech = s.technical || {};
        if (!tech.drmId || !tech.NetworkLocation) return;
        if (!(tech.productRefs || []).some(function (p) { return owned[p]; })) return;
        var id = ed.id || ed._id;
        out.push({
          number: ed.tvChannel != null ? ed.tvChannel : null,
          name: ed.longName || ed.name || 'Ismeretlen csatorna',
          channelId: id,
          drmId: tech.drmId,
          manifestUrl: tech.NetworkLocation,
          logo: id ? '/logo/' + encodeURIComponent(id) : null,   // see createLogos()
          genres: ed.Categories || [],
        });
      });
      return out;
    });
  }

  /** Programme guide: { channelId: [{ title, start, end, desc }] } (unix seconds) */
  function getEpg(at, channelIds, fromSec, toSec) {
    // /metadata/v1/epg returns an empty list on OneTV, so the Nagra "delivery" programmes endpoint is used.
    var chunks = [];
    for (var i = 0; i < channelIds.length; i += 30) chunks.push(channelIds.slice(i, i + 30));
    var PAGE = 1000;
    function fetchChunk(ids, offset, acc) {
      return request('GET', API_BASE + '/metadata/delivery/GLOBAL/btv/programmes', {
        headers: authHeaders(at),
        params: {
          filter: JSON.stringify({ serviceRef: { $in: ids }, 'period.end': { $gte: fromSec }, 'period.start': { $lte: toSec } }),
          fields: JSON.stringify(['id', 'title', 'Title', 'Description', 'Synopsis', 'period', 'serviceRef', 'Year', 'Genre', 'Ratings', 'Countries', 'isStartOver', 'isCatchUp']),
          sort: '[["period.start",1]]',
          limit: PAGE,
          offset: offset,
        },
      }).then(function (r) {
        var list = (r && r.programmes) || [];
        acc = acc.concat(list);
        var total = (r && r.total_records) || 0;
        if (list.length === PAGE && offset + PAGE < total && offset < 10 * PAGE) return fetchChunk(ids, offset + PAGE, acc);
        return acc;
      });
    }
    return Promise.all(chunks.map(function (ids) { return fetchChunk(ids, 0, []); })).then(function (rs) {
      var map = {};
      var raw = [];
      rs.forEach(function (list) {
        raw.push(list.slice(0, 2));
        list.forEach(function (p) {
          var per = p.period || {};
          if (!p.serviceRef || !per.start || !per.end) return;
          var desc = p.Description || '';
          var syn = p.Synopsis && p.Synopsis.length > desc.length ? p.Synopsis : '';
          var rating = null;
          (p.Ratings || []).forEach(function (r) { if (r && r.precedence > 0 && (!rating || r.precedence > rating.age)) rating = { age: r.precedence, title: r.Title || '' }; });
          var item = { title: p.title || p.Title || '', start: per.start, end: per.end, desc: desc };
          if (syn) item.syn = syn;
          if (p.Year) item.year = p.Year;
          if (p.Genre && p.Genre.length) item.genre = [].concat(p.Genre).join(', ');
          if (p.Countries) item.country = String(p.Countries).replace(/;/g, ', ');
          if (rating) item.rating = rating;
          if (p.isStartOver) item.so = 1;
          if (p.isCatchUp) item.cu = 1;
          (map[p.serviceRef] = map[p.serviceRef] || []).push(item);
        });
      });
      Object.keys(map).forEach(function (k) { map[k].sort(function (a, b) { return a.start - b.start; }); });
      Object.defineProperty(map, '_raw', { value: raw, enumerable: false });
      return map;
    });
  }

  function getContentToken(at, drmId) {
    return request('POST', API_BASE + '/ias/v2/content_token', {
      headers: { Authorization: 'Bearer ' + at },
      params: { content_id: drmId, type: 'device', 'nv-tenant-id': NV_TENANT_ID_2 },
    });
  }

  function setupDrmSession(contentToken) {
    var h = { 'nv-authorizations': contentToken, 'content-type': 'application/json; charset=utf-8' };
    if (DEVICE.drm_user_agent) h['User-Agent'] = DEVICE.drm_user_agent;
    return request('POST', LICENSE_BASE + '/ssm/v1/sessions/setup', { headers: h, json: {} });
  }

  /** Profiles (Nagra UPS; under /ups/v1 on OneTV). Result: [{ id, name, isDefault, child, pin, icon }] */
  function getProfiles(at) {
    return request('GET', API_BASE + '/ups/v1/user/userprofiles', {
      headers: Object.assign({ token: at }, authHeaders(at)),
      params: { limit: 50 },
    }).then(function (r) {
      return ((r && r.resourceSet) || []).map(function (p) {
        return {
          id: p._id, name: p.name || 'default', isDefault: !!p.default, child: !!p.childProfile,
          pin: !!p.pinPromptRequired, icon: p.iconName || null,
        };
      });
    });
  }

  /** Profile switch: returns a new token bound to the profile. */
  function changeUserProfile(at, profileId) {
    return request('POST', API_BASE + '/ias/v3/token/actions/changeUserProfile', {
      headers: Object.assign({ 'nv-tenant-id': NV_TENANT_ID }, authHeaders(at)),
      params: { newUserProfileId: profileId },
      json: { newUserProfileId: profileId },
    });
  }

  return {
    DEVICE: DEVICE, ensureSession: ensureSession, getProfiles: getProfiles, changeUserProfile: changeUserProfile, signIn: signIn, getChannelList: getChannelList, getEpg: getEpg,
    getContentToken: getContentToken, setupDrmSession: setupDrmSession, channelLogoUrl: channelLogoUrl,
    request: request, authHeaders: authHeaders, API_BASE: API_BASE,
  };
}

/**
 * HTTP server for the player.
 * o: { profile, loadState(): Promise<obj>|obj, saveState(obj): Promise|void,
 *      extraCAs: [pem], log(msg), extraRoutes(req,res,path): Promise<bool>, onManifest(buf) }
 * State: { user, pass, accessToken, accessExpiry, refreshToken, refreshExpiry, deviceId }.
 * The deviceId is kept on logout, so signing in again does not take a new device slot.
 */
function createProxy(o) {
  var api = createApi(o.profile);
  var DEVICE = api.DEVICE;
  var log = o.log || function (m) { console.log('[' + new Date().toLocaleTimeString() + '] ' + m); };

  var state = null;
  function getState() {
    if (state) return Promise.resolve(state);
    return Promise.resolve(o.loadState()).then(function (st) { state = st || {}; return state; });
  }
  function persist() {
    return Promise.resolve(o.saveState(state)).catch(function (e) { log('state save error: ' + e.message); });
  }
  function needLogin() {
    var e = new Error('Bejelentkezés szükséges');
    e.status = 401;
    e.needLogin = true;
    return e;
  }
  function mergeSession(sess) {
    state.accessToken = sess.accessToken;
    state.accessExpiry = sess.accessExpiry;
    state.refreshToken = sess.refreshToken;
    state.refreshExpiry = sess.refreshExpiry;
    state.deviceId = sess.deviceId || state.deviceId;
  }
  function token() {
    return getState().then(function (st) {
      if (!st.user || !st.pass) throw needLogin();
      return api.ensureSession(st, st.user, st.pass).then(function (sess) {
        if (sess !== st) { mergeSession(sess); persist(); }
        return state.accessToken;
      }, function (e) {
        if (e.isApiError && (e.status === 401 || e.status === 403) && e.code !== 20007 && !(e.body && e.body.html)) {
          // the stored password no longer works (e.g. it was changed): sign out
          // (an HTML page is the firewall blocking the request, not an answer about the password: keep the login)
          log('login failed, signing out: ' + e.message);
          clearLogin();
          throw needLogin();
        }
        throw e;
      });
    });
  }
  function clearLogin() {
    var deviceId = state && state.deviceId;
    state = { deviceId: deviceId };
    channelCache = null;
    epgCache = null;
    return persist();
  }
  function loginErrorText(e) {
    if (!e.isApiError) return 'Nem sikerült kapcsolódni: ' + e.message;
    if (e.code === 20007) return 'Elérted az eszközkorlátot. Törölj egy régi eszközt a OneTV fiókodban.';
    if (e.code === 20001 || e.code === 20002) return 'A OneTV fiók megszűnt vagy fel van függesztve.';
    if (e.code === 20004) return 'Ez az eszköz le van tiltva a OneTV fiókodban.';
    if ((e.status === 401 || e.status === 403 || e.status === 400) && !(e.body && e.body.html)) return 'Hibás e-mail cím vagy jelszó.';
    return 'Bejelentkezési hiba (' + e.message + ')';
  }
  /** Sign in with new credentials: they are saved only on success. */
  function login(user, pass) {
    user = String(user || '').trim();
    pass = String(pass || '');
    if (!user || !pass) return Promise.reject(Object.assign(new Error('Add meg az e-mail címet és a jelszót.'), { status: 400 }));
    return getState().then(function (st) {
      var deviceId = st.deviceId || '';
      var attempt = function (dev) {
        return api.signIn(user, pass, dev).catch(function (e) {
          if (e.isApiError && e.code === 20003 && dev) return api.signIn(user, pass, '');
          throw e;
        });
      };
      return attempt(deviceId).then(function (resp) {
        if (!resp || !resp.access_token) throw new Error('Missing token in the response');
        var now = Math.floor(Date.now() / 1000);
        teardown();
        state = {
          user: user, pass: pass,
          accessToken: resp.access_token, accessExpiry: now + (resp.expires_in || 0),
          refreshToken: resp.refresh_token, refreshExpiry: now + (resp.refresh_expires_in || 0),
          deviceId: resp.client_id || deviceId,
        };
        channelCache = null;
        epgCache = null;
        log('bejelentkezve: ' + user);
        return persist();
      }, function (e) {
        log('login failed: ' + e.message);
        var err = new Error(loginErrorText(e));
        err.status = 401;
        throw err;
      });
    });
  }

  // --- Profilok ---
  function tokenString(t) { return t && typeof t === 'object' ? (t.token || t.value || t.jwt || '') : t; }
  function listProfiles() {
    return token().then(api.getProfiles);
  }
  function currentProfileInToken(at) {
    try {
      var c = JSON.parse(Buffer.from(String(at).split('.')[1], 'base64').toString('utf8'));
      return (c.currentUserProfile && c.currentUserProfile._id) || null;
    } catch (e) { return null; }
  }
  function selectProfile(id, name) {
    function done() {
      state.profileId = id;
      state.profileName = name || null;
      channelCache = null;
      epgCache = null;
      log('profile selected: ' + (name || id));
      return persist();
    }
    return token().then(function (at) {
      if (currentProfileInToken(at) === id) return done();
      return api.changeUserProfile(at, id).then(function (r) {
        var now = Math.floor(Date.now() / 1000);
        var acc = tokenString(r && r.access_token);
        if (!acc) throw new Error('no new token in the response');
        state.accessToken = acc;
        state.accessExpiry = now + ((r && r.expires_in) || 3600);
        var ref = tokenString(r && r.refresh_token);
        if (ref) { state.refreshToken = ref; state.refreshExpiry = now + ((r && r.refresh_expires_in) || 30 * 86400); }
        return done();
      }, function (e) {
        // The profile also separates favourites, so it is remembered even if the server-side switch fails.
        log('server-side profile switch failed (' + e.message + '), switching locally only');
        return done();
      });
    });
  }


  // --- DRM ---
  var drm = null;
  function drmHeaders(extra) { return Object.assign({ 'User-Agent': DEVICE.drm_user_agent || DEVICE.user_agent }, extra || {}); }

  function teardown() {
    if (!drm) return Promise.resolve();
    var s = drm;
    drm = null;
    return rawRequest('POST', TEARDOWN_URL, {
      headers: drmHeaders({ 'Nv-Authorizations': s.sessionToken, 'Content-Type': 'application/json' }),
      body: '{}',
    }).then(function (r) { log('teardown ' + s.drmId + ': HTTP ' + r.status); }, function (e) { log('teardown hiba: ' + e.message); });
  }

  /** Marks an answer in which OneTV refuses the stream, so that the app can explain it: { limit, code }. */
  function asRefusal(e) {
    if (e.isApiError && e.status >= 400 && e.status < 500) {
      var b = e.body || {};
      e.refused = { limit: b.errorCode === 1007 || b.code === 1007 || e.status === 429, code: e.code != null ? String(e.code) : 'HTTP ' + e.status };
    }
    throw e;
  }
  var playId = null;   // id of the stream the app asked for last
  function startPlayback(drmId, id) {
    playId = id || null;
    return teardown().then(token).then(function (at) { return api.getContentToken(at, drmId).catch(asRefusal); }).then(function (ct) {
      if (!ct || !ct.content_token) throw new Error('No content_token in the response');
      return api.setupDrmSession(ct.content_token).then(function (setup) {
        if (!setup || !setup.sessionToken) throw new Error('No sessionToken in the session setup response');
        drm = { contentToken: ct.content_token, sessionToken: setup.sessionToken, renewing: false, drmId: drmId };
        log('DRM session ready: ' + drmId);
      }, asRefusal);
    });
  }

  var isAndroid = DEVICE.nagra_device_type === 'Android';
  function license(challenge) {
    if (!drm) return Promise.reject(new Error('No active DRM session'));
    var cur = drm;
    var isCert = challenge.length === 2 && challenge[0] === 0x08 && challenge[1] === 0x04;
    var b64 = Buffer.from(challenge).toString('base64');
    var p = !cur.renewing
      ? rawRequest('POST', LICENSE_URL, {
          headers: drmHeaders({
            'nv-authorizations': cur.contentToken + ',' + cur.sessionToken,
            'Content-Type': isAndroid ? 'application/octet-stream' : 'application/json',
          }),
          body: isAndroid ? challenge : JSON.stringify({ challenge: b64 }),
        })
      : rawRequest('POST', RENEWAL_URL, {
          headers: drmHeaders({ 'Nv-Authorizations': cur.sessionToken, 'Content-Type': 'application/json' }),
          body: JSON.stringify({ challenge: b64 }),
        });
    return p.then(function (r) {
      if (r.status < 200 || r.status >= 300) throw new Error('Licenc HTTP ' + r.status + ': ' + r.body.toString('utf8').slice(0, 300));
      var out = r.body;
      if (String(r.headers['content-type'] || '').indexOf('json') >= 0) {
        var j = JSON.parse(r.body.toString('utf8'));
        if (j.sessionToken) cur.sessionToken = j.sessionToken;
        var lic = Array.isArray(j.license) ? j.license[0] : j.license;
        if (!lic) throw new Error('No license in the response: ' + r.body.toString('utf8').slice(0, 300));
        out = Buffer.from(lic, 'base64');
      }
      log('license ' + (cur.renewing ? 'renewal' : isCert ? 'certificate' : 'first') + ': OK (' + out.length + ' bytes)');
      if (!cur.renewing && !isCert) cur.renewing = true;
      return out;
    });
  }

  // --- Programme guide (5-minute cache) ---
  var channelCache = null;
  var epgCache = null;
  function channels() {
    if (channelCache && Date.now() - channelCache.at < 10 * 60 * 1000) return Promise.resolve(channelCache.list);
    return token().then(api.getChannelList).then(function (list) { channelCache = { at: Date.now(), list: list }; return list; });
  }
  function epg() {
    if (epgCache && Date.now() - epgCache.at < 5 * 60 * 1000) return Promise.resolve(epgCache.map);
    return channels().then(function (list) {
      var now = Math.floor(Date.now() / 1000);
      var ids = list.map(function (c) { return c.channelId; }).filter(Boolean);
      return token().then(function (at) { return api.getEpg(at, ids, now - 3 * 3600, now + 6 * 3600); });
    }).then(function (map) {
      var keys = Object.keys(map);
      var progs = keys.reduce(function (n, k) { return n + map[k].length; }, 0);
      log('EPG: ' + progs + ' programmes for ' + keys.length + ' channels');
      if (!progs) log('EPG raw response (start): ' + JSON.stringify(map._raw || null).slice(0, 600));
      epgCache = { at: Date.now(), map: map };
      return map;
    });
  }

  // --- Media proxy (certificate verification on; missing intermediate CAs: extraCAs) ---
  var extraCAs = o.extraCAs || [];
  if (extraCAs.length) log(extraCAs.length + ' extra intermediate certificate(s) loaded');
  var agentOpts = { keepAlive: true, maxSockets: 16 };
  if (extraCAs.length && tls.rootCertificates) agentOpts.ca = tls.rootCertificates.concat(extraCAs);
  else if (!tls.rootCertificates) {    // Node 0.12 and 8 have no list of their root certificates: add ours to the default ones
    agentOpts.secureContext = tls.createSecureContext();
    // Node 0.12 has one store for all connections, so the licence server's root gets in there as well
    oldNode.ROOTS.concat(extraCAs).forEach(function (pem) { agentOpts.secureContext.context.addCACert(pem); });
  }
  var mediaAgent = new https.Agent(agentOpts);
  var httpAgent = new http.Agent({ keepAlive: true, maxSockets: 16 });

  function mediaProxy(req, res, path) {
    var m = path.match(/^\/p\/(https?)\/([^/]+)(\/.*)?$/);
    if (!m) return send(res, 400, 'Invalid proxy path');
    var target = new URL(m[1] + '://' + m[2] + (m[3] || '/') + new URL(req.url, 'http://x').search);
    var lib = m[1] === 'https' ? https : http;
    var clientGone = false;
    var up = null;
    req.on('close', function () { if (!res.writableEnded && !res.finished) {   /* Node 0.12 and 8 have only .finished */ clientGone = true; if (up) up.destroy(); } });

    function attempt(n) {
      up = lib.get(urlOptions(target, { headers: { 'User-Agent': DEVICE.user_agent }, agent: m[1] === 'https' ? mediaAgent : httpAgent }), function (r) {
        if (r.statusCode >= 400) log('media HTTP ' + r.statusCode + ': ' + target.pathname);
        var headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Location' };
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
          var loc = new URL(r.headers.location, target);
          headers.Location = '/p/' + loc.protocol.replace(':', '') + '/' + loc.host + loc.pathname + loc.search;
          r.resume();
          res.writeHead(r.statusCode, headers);
          return res.end();
        }
        if (r.headers['content-type']) headers['Content-Type'] = r.headers['content-type'];
        if (r.headers['content-length']) headers['Content-Length'] = r.headers['content-length'];
        res.writeHead(r.statusCode || 502, headers);
        if (o.onManifest && /\.mpd$/i.test(target.pathname)) {
          var chunks = [];
          r.on('data', function (c) { chunks.push(c); });
          r.on('end', function () { o.onManifest(Buffer.concat(chunks)); });
        }
        r.on('error', function () { res.destroy(); });
        r.on('aborted', function () { res.destroy(); }); // Node 12: a cut download would hang the player's request
        r.pipe(res);
      });
      up.on('error', function (e) {
        // The player aborts running downloads when zapping – this is not an error.
        if (clientGone) return;
        // The CDN sometimes has already closed a reused (keep-alive) connection: retry once.
        if (!res.headersSent && n === 0 && (e.code === 'ECONNRESET' || e.code === 'EPIPE')) return attempt(1);
        log('media proxy error ' + target.hostname + ': ' + (e.code || '') + ' ' + e.message);
        if (e.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE')
          log('  -> Missing intermediate certificate. Run: bash scripts/fetch-intermediate.sh ' + target.hostname);
        if (!res.headersSent) json(res, 502, { error: (e.code || '') + ' ' + e.message });
        else res.destroy();
      });
    }
    attempt(0);
  }


  // --- HTTP ---
  function send(res, status, body, type) {
    res.writeHead(status, { 'Content-Type': type || 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(body);
  }
  function json(res, status, obj) { send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8'); }
  function readBody(req) {
    return new Promise(function (ok, fail) {
      var chunks = [];
      req.on('data', function (c) { chunks.push(c); });
      req.on('end', function () { ok(Buffer.concat(chunks)); });
      req.on('error', fail);
    });
  }

  var logos = createLogos(o.logoDir || '', log);
  function handle(req, res) {
    var path = new URL(req.url, 'http://x').pathname;
    var fail = function (e) {
      if (!e.needLogin && path !== '/api/login') log('HIBA ' + path + ': ' + e.message);
      if (!res.headersSent) json(res, e.status === 401 || e.status === 400 ? e.status : 500, { error: e.message, needLogin: !!e.needLogin, refused: e.refused });
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
      return res.end();
    }
    var pre = o.extraRoutes ? Promise.resolve(o.extraRoutes(req, res, path)) : Promise.resolve(false);
    pre.then(function (done) {
      if (done) return;
      if (req.method === 'GET' && path === '/api/ping') return json(res, 200, { ok: true, device: DEVICE.nagra_device_type });
      if (req.method === 'GET' && path === '/api/status')
        return getState().then(function (st) {
          json(res, 200, { loggedIn: !!(st.user && st.pass), user: st.user || null, profileId: st.profileId || null, profileName: st.profileName || null, newDevice: !st.deviceId });
        });
      if (req.method === 'GET' && path === '/api/profiles')
        return listProfiles().then(function (l) { json(res, 200, l); });
      if (req.method === 'POST' && path === '/api/profile')
        return readBody(req).then(function (b) {
          var p = JSON.parse(b.toString('utf8') || '{}');
          return selectProfile(p.id, p.name);
        }).then(function () { json(res, 200, { ok: true, profileId: state.profileId, profileName: state.profileName }); });
      if (req.method === 'POST' && path === '/api/login')
        return readBody(req).then(function (b) {
          var p = JSON.parse(b.toString('utf8') || '{}');
          return login(p.user, p.pass);
        }).then(function () { json(res, 200, { ok: true, user: state.user }); });
      if (req.method === 'POST' && path === '/api/logout')
        return teardown().then(clearLogin).then(function () { log('kijelentkezve'); json(res, 200, { ok: true }); });
      if (req.method === 'GET' && path === '/api/channels') return channels().then(function (l) { json(res, 200, l); });
      if (req.method === 'GET' && path === '/api/epg') return epg().then(function (m) { json(res, 200, m); });
      if (req.method === 'GET' && path === '/api/guide') {   // one day of some channels, for the TV guide screen
        var q = new URL(req.url, 'http://x').searchParams, from = Number(q.get('from')), to = Number(q.get('to'));
        var ids = String(q.get('ids') || '').split(',').filter(function (id) { return /^[\w.:-]{1,80}$/.test(id); });
        if (!(from > 0 && to > from && to - from <= 26 * 3600) || !ids.length || ids.length > 30) throw Object.assign(new Error('Invalid guide request'), { status: 400 });
        return token().then(function (at) { return api.getEpg(at, ids, from, to - 1); }).then(function (m) { json(res, 200, m); });
      }
      if (req.method === 'POST' && path === '/api/play')
        return readBody(req).then(function (b) {
          var p = JSON.parse(b.toString('utf8') || '{}');
          return startPlayback(p.drmId, p.id);
        }).then(function () { json(res, 200, { ok: true }); });
      if (req.method === 'POST' && path === '/api/license')
        return readBody(req).then(license).then(function (out) { send(res, 200, out, 'application/octet-stream'); });
      if (req.method === 'POST' && path === '/api/stop') {
        // a stop that arrives after the next stream was started (its session is closed already) must not close the new one
        var stopId = new URL(req.url, 'http://x').searchParams.get('id');
        if (stopId && playId && stopId !== playId) { log('late stop ignored'); return json(res, 200, { ok: true }); }
        return teardown().then(function () { json(res, 200, { ok: true }); });
      }
      if (req.method === 'GET' && path.indexOf('/logo/') === 0)
        return logos(decodeURIComponent(path.slice(6)), /[?&]wide=1/.test(req.url), res);
      if (req.method === 'GET' && path.indexOf('/p/') === 0) return mediaProxy(req, res, path);
      send(res, 404, 'Nincs ilyen');
    }).catch(fail);
  }

  return { server: http.createServer(handle), teardown: teardown, log: log, api: api };
}

module.exports = { createApi: createApi, createProxy: createProxy, PROFILES: PROFILES };
