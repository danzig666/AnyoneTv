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

// The state (credentials, tokens, device ID) is kept in a persistent, writable place: the service folder first.
// (/tmp is cleared on reboot, it is only the last resort.)
var STATE_PATHS = [path.join(__dirname, 'state.json'), '/tmp/com.anyonetv.player.state.json'];
function loadState() {
  for (var i = 0; i < STATE_PATHS.length; i++) {
    try { return JSON.parse(fs.readFileSync(STATE_PATHS[i], 'utf8')); } catch (e) {}
  }
  // first start: device ID from config.json (--my build), so no new device slot is used
  return { deviceId: (config.session && config.session.deviceId) || '' };
}
function saveState(s) {
  for (var i = 0; i < STATE_PATHS.length; i++) {
    try { fs.writeFileSync(STATE_PATHS[i], JSON.stringify(s)); if (i > 0) log('warning: state can only be saved to /tmp'); return; } catch (e) {}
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
  if (msg.isSubscription) subscribers++;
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
  if (subscribers) return; // the app was restarted: its new instance is still using the service
  if (proxy) proxy.teardown();
  if (keepAlive) {
    service.activityManager.complete(keepAlive, function () {});
    keepAlive = null;
  }
});

service.register('ping', function (msg) { msg.respond({ returnValue: true, listening: listening }); });
