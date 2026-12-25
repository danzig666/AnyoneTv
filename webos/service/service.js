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

// The state (credentials, tokens, device ID) must survive restarts and app updates. As in ytnative:
// first a folder of its own next to the apps (rooted TVs), then the service folder (Developer Mode,
// where the jail does not let us write next to the apps), /tmp only as the last resort (cleared on reboot).
var STATE_PATHS = ['/media/developer/com.anyonetv.player-data/state.json', path.join(__dirname, 'state.json'), '/tmp/com.anyonetv.player.state.json'];
// private (0600), except as root: a file saved as root must stay readable if the service later runs as its jail user
var FILE_MODE = process.getuid && process.getuid() !== 0 ? 384 : 420;
function readState(p) {
  try {
    var s = JSON.parse(fs.readFileSync(p, 'utf8'));
    return s && typeof s === 'object' ? { path: p, time: fs.statSync(p).mtimeMs, state: s } : null;
  } catch (e) { return null; }
}
function loadState() {
  // the newest one counts: a save may have ended up in a later place
  var found = STATE_PATHS.map(readState).filter(Boolean).sort(function (a, b) { return b.time - a.time; })[0];
  if (found) {
    if (found.path !== STATE_PATHS[0]) saveState(found.state);   // move it to the best place
    return found.state;
  }
  // first start: device ID from config.json (--my build), so no new device slot is used
  return { deviceId: (config.session && config.session.deviceId) || '' };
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
  var text = JSON.stringify(s);
  for (var i = 0; i < STATE_PATHS.length; i++) {
    try { writeState(STATE_PATHS[i], text); } catch (e) { continue; }
    if (i === 2) log('warning: state can only be saved to /tmp');
    // no old copies of the login elsewhere
    STATE_PATHS.forEach(function (p, j) { if (j !== i) try { fs.unlinkSync(p); } catch (e) {} });
    return;
  }
  log('state cannot be saved');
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
