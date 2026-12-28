'use strict';
// Runs the app in an old Chromium (webOS 5: 68) with made-up channels and a stream generated on the spot (VP9,
// not encrypted). Nothing goes to OneTV. Usage: node scripts/check-old-app.js <chrome> <folder for screenshots>
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const [CHROME, OUT] = [process.argv[2], path.resolve(process.argv[3])];
const ROOT = path.join(__dirname, '../webos/app'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'oldtv-')), MEDIA = path.join(TMP, 'media');
// as a webOS 5 TV: Shaka goes by this name when it checks what the browser can play
const UA = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/68.0.3440.106 Safari/537.36 WebAppManager';
const wait = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(MEDIA);

const now = Math.floor(Date.now() / 1000), day = [];
for (let i = -6; i < 12; i++) day.push({ title: 'Műsor ' + (i + 7), start: now - 600 + i * 1800, end: now + 1200 + i * 1800, desc: 'Leírás. '.repeat(30), so: 1, cu: 1 });
const channels = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => ({ number: i, name: 'Csatorna ' + i, channelId: 'c' + i, drmId: 'd' + i, manifestUrl: 'http://media.test/live.mpd', logo: null, genres: ['Film'] }));
const epg = Object.fromEntries(channels.map(c => [c.channelId, day]));
let loggedIn = true;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.mpd': 'application/dash+xml' };
const server = http.createServer((q, r) => {
  const u = q.url.split('?')[0], json = o => r.end(JSON.stringify(o));
  if (u === '/api/status') return json({ loggedIn, user: 'x', profileId: 'p', profileName: 'Teszt' });
  if (u === '/api/channels') return json(channels);
  if (u === '/api/profiles') return json([{ id: 'p', name: 'Teszt' }, { id: 'q', name: 'Másik' }]);
  if (u === '/api/epg' || u === '/api/guide') return json(epg);
  if (u.startsWith('/api/')) return json({ ok: true });
  const f = u.startsWith('/p/') ? path.join(MEDIA, path.basename(u)) : path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', TYPES[path.extname(f)] || 'application/octet-stream');
  r.end(fs.readFileSync(f));
});
const kids = [];
const run = (cmd, args) => { const p = spawn(cmd, args, { stdio: 'ignore' }); p.on('error', e => { console.error(cmd, e.message); finish(1); }); kids.push(p); };
function finish(code) { kids.forEach(k => k.kill()); process.exit(code); }
setTimeout(() => { console.error('timeout'); finish(1); }, 90000);

server.listen(0, '127.0.0.1', async () => {
  const url = 'http://127.0.0.1:' + server.address().port + '/', dbg = 9333;
  run('ffmpeg', ['-re', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-map', '0:v', '-map', '1:a', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '800k', '-g', '50', '-keyint_min', '50', '-c:a', 'libopus',
    '-f', 'dash', '-dash_segment_type', 'webm', '-seg_duration', '2', '-window_size', '30', '-extra_window_size', '10', '-use_template', '1', '-use_timeline', '1',
    '-adaptation_sets', 'id=0,streams=v id=1,streams=a', path.join(MEDIA, 'live.mpd').replace(/\\/g, '/')]);
  await wait(12000);
  run(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,720',
    '--user-agent=' + UA, '--user-data-dir=' + path.join(TMP, 'profile'), '--remote-debugging-port=' + dbg, 'about:blank']);
  let page;
  for (let i = 0; i < 60 && !page; i++) { await wait(250); try { page = (await (await fetch('http://127.0.0.1:' + dbg + '/json')).json()).find(p => p.type === 'page'); } catch (e) {} }
  const ws = new WebSocket(page.webSocketDebuggerUrl), waiting = {};
  let id = 0, bad = 0;
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (waiting[d.id]) waiting[d.id](d.result || {});
    if (d.method === 'Runtime.exceptionThrown') { bad++; console.log('EXCEPTION', JSON.stringify(d.params.exceptionDetails).slice(0, 600)); }
    if (d.method === 'Runtime.consoleAPICalled' && /error|warning/.test(d.params.type)) console.log('console', d.params.args.map(a => a.value || a.description).join(' ').slice(0, 300));
  };
  const send = (method, params) => new Promise(r => { waiting[++id] = r; ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true }); if (r.exceptionDetails) { bad++; console.log('ERROR in', x, JSON.stringify(r.exceptionDetails).slice(0, 400)); } return r.result && r.result.value; };
  const key = async (...codes) => { for (const c of codes) { await ev(`(function(){var e=new Event('keydown',{bubbles:true,cancelable:true});Object.defineProperty(e,'keyCode',{value:${c}});document.dispatchEvent(e)})()`); await wait(150); } };
  const shot = async n => { await wait(400); const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, n + '.png'), Buffer.from(s.data, 'base64')); };
  const check = async (name, x) => { const v = await ev(x); if (v !== true) bad++; console.log((v === true ? 'ok    ' : 'FAIL  ') + name + (v === true ? '' : ' ' + JSON.stringify(v))); };
  const OK = 13, UP = 38, DOWN = 40, LEFT = 37, BACK = 461, GUIDE = 458;

  await send('Runtime.enable'); await send('Page.enable'); 
  // this Chromium has no Widevine, which Shaka asks for even with an open stream: its own ClearKey answers instead
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(function () {
    var ask = navigator.requestMediaKeySystemAccess;
    navigator.requestMediaKeySystemAccess = function (name, configs) {
      if (name !== 'com.widevine.alpha') return ask.call(navigator, name, configs);
      return ask.call(navigator, 'org.w3.clearkey', configs.map(function (c) {
        function plain(l) { return (l || []).map(function (x) { return { contentType: x.contentType }; }); }
        return { initDataTypes: c.initDataTypes, audioCapabilities: plain(c.audioCapabilities), videoCapabilities: plain(c.videoCapabilities) };
      })).then(function (a) {
        return { keySystem: name, getConfiguration: function () { return a.getConfiguration(); }, createMediaKeys: function () { return a.createMediaKeys(); } };
      });
    };
  })()` });
  await send('Page.navigate', { url });
  await wait(4000);
  console.log(await ev('navigator.userAgent'), '| nogap:', await ev("document.documentElement.classList.contains('nogap')"));
  await check('channels loaded', 'channels.length === 10');
  await check('Shaka supports this browser', 'shaka.Player.isBrowserSupported()');
  if (await ev("mode === 'player'")) await key(BACK);
  await check('list', "mode === 'browse'"); await shot('1-list');
  await key(DOWN, UP, OK); await wait(5000);
  await check('player', "mode === 'player'");
  const at = await ev("document.querySelector('video').currentTime"); await wait(3000);
  await check('picture runs', `(function(){var v=document.querySelector('video');return v.videoWidth === 640 && v.currentTime > ${at} + 2 || [v.videoWidth, ${at}, v.currentTime, v.readyState]})()`);
  await key(DOWN); await shot('2-player');
  await key(BACK);
  await check('list with small picture', "mode === 'browse'"); await shot('3-list-small-picture');
  await key(GUIDE); await wait(800); await check('guide opens', "mode === 'guide'"); await shot('4-guide');
  await key(DOWN, LEFT, OK); await shot('5-guide-details'); await key(BACK); await ev("if (mode === 'guide') closeGuide(); else if (mode === 'player') backToList()");
  await ev('openProfile()'); await shot('6-profile-menu'); await ev('closeProfile(); openSettings()'); await shot('7-settings'); await ev('closeSettings()');
  await ev('showProfiles()'); await wait(500); await check('profile picker', "mode === 'profiles'"); await shot('8-profiles');
  await key(OK); await wait(2500); await check('profile chosen, app goes on', "mode !== 'profiles'");
  await ev("showLogin('')"); await check('sign-in', "mode === 'login'"); await shot('9-sign-in');
  console.log(bad ? bad + ' problem(s)' : 'OK'); finish(bad ? 1 : 0);
});
