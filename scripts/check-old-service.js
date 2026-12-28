'use strict';
// Starts the background service's engine on an old Node (webOS 5: 8.12) without signing in and without any
// request to OneTV: only the local server and the TLS settings are tried.
var http = require('http'), assert = require('assert'), os = require('os'), path = require('path');
var core = require('../webos/service/core.cjs');
var saved = null;
var proxy = core.createProxy({ profile: 'android', loadState: function () { return { deviceId: 'test' }; }, saveState: function (s) { saved = s; },
  extraCAs: [], logoDir: path.join(os.tmpdir(), 'anyonetv-logos'), log: console.log });
function get(p) {
  return new Promise(function (resolve, reject) {
    http.get({ host: '127.0.0.1', port: proxy.server.address().port, path: p }, function (r) {
      var t = ''; r.on('data', function (d) { t += d; }); r.on('end', function () { resolve({ status: r.statusCode, body: t }); });
    }).on('error', reject);
  });
}
// a server of our own instead of OneTV's: the media proxy must pass its answer on
var media = http.createServer(function (q, r) { r.setHeader('content-type', 'application/dash+xml'); r.end('media ' + q.url); });
media.listen(0, '127.0.0.1', function () {
  proxy.server.listen(0, '127.0.0.1', function () {
    get('/api/status').then(function (r) {
      console.log('status', r.status, r.body);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(JSON.parse(r.body).loggedIn, false);
      return get('/p/http/127.0.0.1:' + media.address().port + '/a.mpd?x=1&y=2');
    }).then(function (r) {
      console.log('proxy', r.status, r.body);
      assert.strictEqual(r.body, 'media /a.mpd?x=1&y=2');
      console.log('OK on Node ' + process.version); process.exit(0);
    }).catch(function (e) { console.error(e); process.exit(1); });
  });
});
