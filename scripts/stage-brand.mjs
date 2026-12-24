// Copies the app and the service into build/ with the "Anyone TV" logos, ready for packaging.
//   node scripts/stage-brand.mjs
import { cp, rm, readdir } from 'node:fs/promises';

const ROOT = new URL('../', import.meta.url);
const ASSETS = 'webos/brand/anyone/';

const BUILD = new URL('build/', ROOT);
await rm(BUILD, { recursive: true, force: true });
await cp(new URL('webos/app/', ROOT), new URL('app/', BUILD), { recursive: true });
await cp(new URL('webos/service/', ROOT), new URL('service/', BUILD), { recursive: true });
for (const f of await readdir(new URL(ASSETS, ROOT)))
  await cp(new URL(ASSETS + f, ROOT), new URL('app/' + f, BUILD));

console.log('Anyone TV -> build/');
