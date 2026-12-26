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

// The sign-in (credentials, tokens) stays in the service's own folder, which is removed with the app.
// The device ID alone is also kept outside it, because an update or reinstall empties that folder and signing in
// without the device ID takes another of the few device slots of the OneTV account. The service's jail sees only its
// own folder and /media/internal; the folder next to the apps is for a service started outside the jail.
// /tmp is cleared on reboot: only if the service folder cannot be written.
var STATE_FILE = path.join(__dirname, 'state.json');
var STATE_TMP = '/tmp/com.anyonetv.player.state.json';
var DEVICE_FILES = ['/media/internal/.com.anyonetv.player/state.json', '/media/developer/com.anyonetv.player-data/state.json'];
// private (0600), except as root: a file saved as root must stay readable if the service later runs as its jail user
var STATE_MODE = process.getuid && process.getuid() !== 0 ? 384 : 420;
var knownDeviceId = '';
function readState(p) {
  try {
    var s = JSON.parse(fs.readFileSync(p, 'utf8'));
    return s && typeof s === 'object' ? { time: fs.statSync(p).mtimeMs, state: s } : null;
  } catch (e) {
    if (e.code !== 'ENOENT') log('state not readable: ' + p + ' (' + (e.code || 'damaged') + ')');
    return null;
  }
}
function loadState() {
  var found = [STATE_FILE, STATE_TMP].map(readState).filter(Boolean).sort(function (a, b) { return b.time - a.time; });
  found.concat(DEVICE_FILES.map(readState).filter(Boolean)).forEach(function (f) {
    if (!knownDeviceId && f.state.deviceId) knownDeviceId = f.state.deviceId;
  });
  // first start: device ID from config.json (--my build), so no new device slot is used
  if (!knownDeviceId) knownDeviceId = (config.session && config.session.deviceId) || '';
  var state = found.length ? found[0].state : {};
  if (!state.deviceId) state.deviceId = knownDeviceId;
  saveDevice();
  return state;
}
function writeFile(p, text, mode) {
  try { fs.mkdirSync(path.dirname(p)); } catch (e) {}
  var tmp = p + '.tmp';
  try {   // a new file renamed over the old one: a power cut cannot leave half a file
    fs.writeFileSync(tmp, text, { mode: mode });
    fs.renameSync(tmp, p);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (e2) {}
    fs.writeFileSync(p, text, { mode: mode });     // no new files allowed here: overwrite the existing one
  }
}
/** Copies of the device ID, and nothing else: other apps may be able to read these places. */
function saveDevice() {
  if (!knownDeviceId) return;
  DEVICE_FILES.forEach(function (p) {
    try { writeFile(p, JSON.stringify({ deviceId: knownDeviceId }), 420); } catch (e) {}   // 0644
  });
}
function saveState(s) {
  if (s.deviceId) knownDeviceId = s.deviceId;
  else s.deviceId = knownDeviceId;                 // never save a state that forgets the device
  saveDevice();
  var text = JSON.stringify(s);
  try { writeFile(STATE_FILE, text, STATE_MODE); try { fs.unlinkSync(STATE_TMP); } catch (e) {} return; } catch (e) {}
  try { writeFile(STATE_TMP, text, 384); log('warning: state can only be saved to /tmp'); } catch (e) { log('state cannot be saved'); }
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
