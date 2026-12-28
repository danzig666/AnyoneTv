'use strict';
// webOS JS service: starts the background engine (core.cjs) on a local HTTP server (127.0.0.1:47800).
// The app subscribes to the "start" method; the service keeps running while the subscription is alive.
var Service = require('webos-service');
var fs = require('fs');
var path = require('path');
var core = require('./core.cjs');

var PORT = 47800;
var service = new Service('com.anyonetv.player.service');
var config = {};
try { config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch (e) {}

function log(m) { console.log('[onetv] ' + m); }

// The state (credentials, tokens, device ID) must never get lost: a new sign-in without the device ID takes
// another of the few device slots of the OneTV account. So a copy is kept in every place that can be written,
// and the newest readable one counts. The service runs in a jail that sees only its own folder and
// /media/internal (also on rooted TVs); the folder next to the apps is for a service started outside the jail.
// /tmp is cleared on reboot: only if nothing else works.
var STATE_PATHS = ['/media/internal/.com.anyonetv.player/state.json', path.join(__dirname, 'state.json'), '/media/developer/com.anyonetv.player-data/state.json'];
var STATE_TMP = '/tmp/com.anyonetv.player.state.json';
// private (0600), except as root: a file saved as root must stay readable if the service later runs as its jail user
var FILE_MODE = process.getuid && process.getuid() !== 0 ? 384 : 420;
var knownDeviceId = '';
function readState(p) {
  try {
    var s = JSON.parse(fs.readFileSync(p, 'utf8'));
    return s && typeof s === 'object' ? { time: fs.statSync(p).mtime.getTime(), state: s } : null;
  } catch (e) {
    if (e.code !== 'ENOENT') log('state not readable: ' + p + ' (' + (e.code || 'damaged') + ')');
    return null;
  }
}
function loadState() {
  var found = STATE_PATHS.concat(STATE_TMP).map(readState).filter(Boolean).sort(function (a, b) { return b.time - a.time; });
  found.forEach(function (f) { if (!knownDeviceId && f.state.deviceId) knownDeviceId = f.state.deviceId; });
  // first start: device ID from config.json (--my build), so no new device slot is used
  if (!knownDeviceId) knownDeviceId = (config.session && config.session.deviceId) || '';
  if (!found.length) return { deviceId: knownDeviceId };
  var state = found[0].state;
  saveState(state);   // brings all copies up to date, also with the device ID
  return state;
}
function writeState(p, text) {
  try { fs.mkdirSync(path.dirname(p)); } catch (e) {}
  var tmp = p + '.tmp';
  try {   // a new file renamed over the old one: a power cut cannot leave half a file
    fs.writeFileSync(tmp, text, { mode: FILE_MODE });
    fs.renameSync(tmp, p);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (e2) {}
    fs.writeFileSync(p, text, { mode: FILE_MODE });     // no new files allowed here: overwrite the existing one
  }
}
function saveState(s) {
  if (s.deviceId) knownDeviceId = s.deviceId;
  else s.deviceId = knownDeviceId;                      // never save a state that forgets the device
  var text = JSON.stringify(s);
  var saved = STATE_PATHS.filter(function (p) {
    try { writeState(p, text); return true; } catch (e) { return false; }
  });
  if (saved.length) { try { fs.unlinkSync(STATE_TMP); } catch (e) {} return; }
  try { writeState(STATE_TMP, text); log('warning: state can only be saved to /tmp'); } catch (e) { log('state cannot be saved'); }
}

var proxy = null;
var listening = false;
var waiting = null;   // callbacks while the server is starting (listen() must not be called twice)
function started(err) {
  var cbs = waiting || [];
  waiting = null;
  if (!err) listening = true;
  cbs.forEach(function (cb) { cb(err); });
}
function ensureServer(cb) {
  if (listening) return cb(null);
  if (waiting) { waiting.push(cb); return; }
  waiting = [cb];
  if (!proxy) {
    proxy = core.createProxy({
      profile: config.profile || 'android',
      loadState: loadState,
      saveState: saveState,
      extraCAs: config.extraCAs || [],
      logoDir: path.join(__dirname, 'logos'),   // apart from the sign-in
      log: log,
    });
    proxy.server.on('error', function (e) {
      started(e.code === 'EADDRINUSE' ? null : e); // in use: already running
    });
  }
  proxy.server.listen(PORT, '127.0.0.1', function () { log('szerver fut: ' + PORT); started(null); });
}

var keepAlive = null;
var subscribers = 0;

service.register('start', function (msg) {
  ensureServer(function (err) {
    if (err) return msg.respond({ returnValue: false, errorText: err.message });
    if (!keepAlive) {
      service.activityManager.create('keepAlive', function (activity) { keepAlive = activity; });
    }
    msg.respond({ returnValue: true, port: PORT, subscribed: !!msg.isSubscription });
  });
}, function cancel() {
  // the app was closed: tear down the DRM session, the service may stop
  subscribers = Math.max(0, subscribers - 1);
  if (proxy) proxy.teardown();
  if (keepAlive) {
    service.activityManager.complete(keepAlive, function () {});
    keepAlive = null;
  }
});

service.register('ping', function (msg) { msg.respond({ returnValue: true, listening: listening }); });
