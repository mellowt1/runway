// The app kept on the phone (sw.js): what is kept, what is never touched, and the one
// release number the page and the service worker share.
// Run with `npm test`. sw.js runs here against a stand-in cache and network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stamp } from '../web/stamp.mjs';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const SW = read('sw.js');
const HTML = read('index.html');            // what the site serves, made by `npm run build`
const ENGINE = read('web/src/engine.js');
const SCOPE = 'https://site.test/runway/';
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=VT323&family=Share+Tech+Mono&display=swap';
const swVersion = (src = SW) => src.match(/^const VERSION = '([^']+)';$/m)[1];
const pageOf = (v) => `<html><head><meta name="runway-version" content="${v}"></head></html>`;

/* One service worker with its own cache storage. `net(url)` answers the network:
   a Response, or a throw for "no signal". */
function boot(src, net, stores = new Map()) {
  const handlers = {}, asked = [];
  const cacheOf = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      async match(u) { const r = m.get(String(u)); return r ? r.clone() : undefined; },
      // Like the real one, keeping a response uses it up: it cannot also be shown.
      async put(u, res) { m.set(String(u), new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers })); },
    };
  };
  const self = {
    registration: { scope: SCOPE, showNotification: async () => {} },
    clients: { claim: async () => { self.claimed = true; }, matchAll: async () => [] },
    skipWaiting: async () => { self.skipped = true; },
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  const ctx = vm.createContext({
    self, Response, Request, URL, Promise, Set, Error, console, setTimeout, clearTimeout,
    caches: { open: async (n) => cacheOf(n), keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n) },
    fetch: async (input) => { const u = typeof input === 'string' ? input : input.url; asked.push(u); return net(u); },
  });
  vm.runInContext(src, ctx);
  const life = async (type) => { let p; handlers[type]({ waitUntil: (x) => { p = x; } }); await p; };
  /* What the worker does with one request: undefined when it leaves it alone. */
  const ask = (url, { method = 'GET', mode = 'cors' } = {}) => {
    let answer;
    handlers.fetch({ request: { url, method, mode }, respondWith: (p) => { answer = Promise.resolve(p); }, waitUntil: () => {} });
    return answer;
  };
  return { self, handlers, stores, asked, life, ask };
}

const site = (v, down = {}) => async (u) => {
  if (down.all) throw new TypeError('no signal');
  if (u === SCOPE || u.startsWith(SCOPE + '?')) return new Response(pageOf(v), { status: 200, headers: { 'Content-Type': 'text/html' } });
  if (u === FONT_CSS) return new Response("@font-face{src:url(https://fonts.gstatic.com/s/vt323/a.woff2)}", { status: 200 });
  if (u.startsWith('https://fonts.gstatic.com/') || u.startsWith(SCOPE)) return new Response('file ' + u, { status: 200 });
  throw new TypeError('not in this test: ' + u);
};
// A Response made by hand has type "default"; the worker only keeps a same-origin
// ("basic") page, as a browser reports it.
const basic = (net) => async (u) => { const r = await net(u); Object.defineProperty(r, 'type', { value: 'basic' }); return r; };

test('one release number: sw.js and index.html carry the same one', () => {
  const v = swVersion();
  assert.match(v, /^\d+$/);
  const meta = HTML.match(/<meta name="runway-version" content="([^"]*)">/);
  assert.ok(meta, 'index.html has the runway-version meta tag');
  assert.equal(meta[1], v, 'raise VERSION in sw.js and runway-version in web/index.html together, then build');
  assert.equal((HTML.match(/<meta name="runway-version"/g) || []).length, 1);
});

test('the page is one file, built from the source as it is now', () => {
  assert.equal(HTML.match(/<meta name="runway-source" content="([^"]*)">/)?.[1], stamp(), 'the source changed: run `npm run build`');
  // The service worker keeps this page and nothing beside it, so nothing may be loaded from beside it.
  const out = [...HTML.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, '').matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(out.filter((u) => !/^https:\/\/fonts\./.test(u)).sort(), ['icon-180.png', 'icon-192.png', 'manifest.webmanifest']);
  assert.ok(!/<script[^>]+src=/.test(HTML));
});

test('the screens only use what the engine has', () => {
  const dir = new URL('../web/src/', import.meta.url);
  const files = fs.readdirSync(dir, { recursive: true }).filter((f) => /\.tsx?$/.test(f));
  const used = new Set(files.flatMap((f) => [...fs.readFileSync(new URL(f.replaceAll('\\', '/'), dir), 'utf8').matchAll(/\bE\.([A-Za-z_]+)/g)].map((m) => m[1])));
  const has = new Set(ENGINE.slice(ENGINE.lastIndexOf('\nexport {')).match(/[A-Za-z_]+/g));
  assert.ok(used.size > 50);
  assert.deepEqual([...used].filter((n) => !has.has(n)), []);
});

test('every file the service worker keeps is in the repo, and the sprite is asked for by version', () => {
  const files = SW.match(/const FILES = \[([^\]]+)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  assert.deepEqual(files, ['manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png']);
  for (const f of files.concat(['sounds/mother.wav'])) assert.ok(fs.existsSync(new URL('../' + f, import.meta.url)), f);
  assert.ok(ENGINE.includes("'sounds/mother.wav?v=' + VERSION"), 'the page asks for the sprite of its own version');
  // 884 KB of sound is no part of opening the app: asked for after load, when idle, never as the script runs.
  assert.ok(!/^\s*fetchSprite\(\);\s*$/m.test(ENGINE), 'the sprite is not fetched as the script runs');
  assert.ok(ENGINE.includes("window.addEventListener('load', spriteLater, { once:true })"), 'it is asked for once the page has loaded');
  assert.ok(HTML.includes(`href="${FONT_CSS}"`), 'the font stylesheet the worker keeps is the one the page links');
});

test('install keeps the page, its files and the fonts; activate drops older copies', async () => {
  const v = swVersion();
  const stores = new Map([['runway-shell-v0', new Map([[SCOPE, new Response('old')]])], ['someone-elses', new Map()]]);
  const w = boot(SW, basic(site(v)), stores);
  await w.life('install');
  assert.ok(w.self.skipped);
  const kept = [...stores.get('runway-shell-v' + v).keys()].sort();
  assert.deepEqual(kept, [SCOPE, SCOPE + 'icon-180.png', SCOPE + 'icon-192.png', SCOPE + 'icon-512.png', SCOPE + 'manifest.webmanifest',
    FONT_CSS, 'https://fonts.gstatic.com/s/vt323/a.woff2'].sort());
  assert.ok(!kept.some((u) => u.includes('mother.wav')), 'the sounds are not fetched by the install');
  await w.life('activate');
  assert.deepEqual([...stores.keys()].sort(), ['runway-shell-v' + v, 'someone-elses']);
  assert.ok(w.self.claimed);
});

test('install fails whole when the site still serves another version, or a file is missing', async () => {
  const v = swVersion();
  await assert.rejects(boot(SW, basic(site('not-' + v))).life('install'), /not version/);
  const noIcon = basic(async (u) => (u.endsWith('icon-512.png') ? new Response('', { status: 404 }) : site(v)(u)));
  await assert.rejects(boot(SW, noIcon).life('install'), /icon-512/);
  // The fonts are someone else's server: without them the app is still kept.
  const noFonts = basic(async (u) => { if (u.includes('fonts.g')) throw new TypeError('no'); return site(v)(u); });
  const w = boot(SW, noFonts);
  await w.life('install');
  assert.ok(w.stores.get('runway-shell-v' + v).has(SCOPE));
});

test('the API and everything not named are left alone', async () => {
  const w = boot(SW, basic(site(swVersion())));
  await w.life('install');
  const leftAlone = [
    ['https://runway.paul-o-a04.workers.dev/api/plan/abcdef', {}],
    ['https://runway.paul-o-a04.workers.dev/api/bank/abcdef/sync', { method: 'POST' }],
    [SCOPE + 'api/plan/abcdef', {}],                       // even an API on the page's own host
    [SCOPE + 'api/bank/callback?code=x', { mode: 'navigate' }],
    [SCOPE + 'manifest.webmanifest', { method: 'POST' }],
    [SCOPE + 'sw.js', {}],
    [SCOPE + 'seed.json', {}],
    [SCOPE + 'sounds/mother.wav', {}],                     // not this version's sprite
    [SCOPE + 'sounds/mother.wav?v=other', {}],
    [SCOPE + 'other/page', { mode: 'navigate' }],
    ['https://elsewhere.test/', { mode: 'navigate' }],
  ];
  for (const [url, o] of leftAlone) assert.equal(w.ask(url, o), undefined, url);
  assert.ok(w.ask(SCOPE + '?c=abcdef&me=Sam#bank', { mode: 'navigate' }));
  assert.ok(w.ask(SCOPE + 'index.html?c=abcdef', { mode: 'navigate' }));
  assert.ok(w.ask(SCOPE + 'icon-192.png'));
  assert.ok(w.ask(SCOPE + 'sounds/mother.wav?v=' + swVersion()));
  assert.ok(w.ask(FONT_CSS, { mode: 'no-cors' }));
});

test('the page: the network first, the kept copy with no signal, on a site error, or when the network hangs', async () => {
  const v = swVersion();
  const state = { mode: 'ok', body: pageOf(v) + '<!-- newer text, same version -->' };
  const net = basic(async (u) => {
    if (u.startsWith(SCOPE + '?')) {
      if (state.mode === 'down') throw new TypeError('no signal');
      if (state.mode === '503') return new Response('bad gateway', { status: 503 });
      if (state.mode === 'hang') return new Promise(() => {});
      if (state.mode === 'portal') return new Response('<html>Hotel wifi: log in</html>', { status: 200 });
      return new Response(state.body, { status: 200 });
    }
    return site(v)(u);
  });
  const w = boot(SW.replace('const PAGE_WAIT = 4000;', 'const PAGE_WAIT = 30;'), net);
  await w.life('install');
  const nav = async () => (await w.ask(SCOPE + '?c=abcdef', { mode: 'navigate' })).text();
  // Online: the network's page is shown, and replaces the kept copy.
  assert.equal(await nav(), state.body);
  assert.equal(await (await w.stores.get('runway-shell-v' + v).get(SCOPE)).clone().text(), state.body);
  for (const mode of ['down', '503', 'hang']) {
    state.mode = mode;
    assert.equal(await nav(), state.body, mode + ': the kept copy');
  }
  // A page that is not Runway's is shown as the network gave it, and never kept.
  state.mode = 'portal';
  assert.match(await nav(), /Hotel wifi/);
  state.mode = 'down';
  assert.equal(await nav(), state.body);
  // A newer release under this older worker: shown, not kept (its own worker keeps it).
  state.mode = 'ok';
  const newer = pageOf('next');
  const kept = state.body;
  state.body = newer;
  assert.equal(await nav(), newer);
  state.mode = 'down';
  assert.equal(await nav(), kept);
});

test('the page with nothing kept: the network decides, and no signal is an error', async () => {
  const w = boot(SW, basic(async () => { throw new TypeError('no signal'); }));
  await assert.rejects(w.ask(SCOPE + '?c=abcdef', { mode: 'navigate' }));
});

test('files: the kept copy without the network; the sprite and the fonts are kept as they arrive', async () => {
  const v = swVersion();
  const down = {};
  const w = boot(SW, basic(site(v, down)));
  await w.life('install');
  const sprite = SCOPE + 'sounds/mother.wav?v=' + v, woff = 'https://fonts.gstatic.com/s/sharetechmono/b.woff2';
  w.asked.length = 0;
  assert.equal(await (await w.ask(SCOPE + 'icon-192.png')).text(), 'file ' + SCOPE + 'icon-192.png');
  assert.deepEqual(w.asked, [], 'a kept file does not go to the network');
  assert.equal(await (await w.ask(sprite)).text(), 'file ' + sprite);
  assert.equal(await (await w.ask(woff)).text(), 'file ' + woff);
  assert.deepEqual(w.asked, [sprite, woff], 'fetched once');
  await new Promise((r) => setTimeout(r, 5));
  down.all = true;
  w.asked.length = 0;
  assert.equal(await (await w.ask(sprite)).text(), 'file ' + sprite);
  assert.equal(await (await w.ask(woff)).text(), 'file ' + woff);
  assert.equal(await (await w.ask(FONT_CSS, { mode: 'no-cors' })).text().then((t) => t.includes('@font-face')), true);
  assert.deepEqual(w.asked, [], 'with no signal they come from the phone');
});

test('the worker says which version it is when the page asks', () => {
  const w = boot(SW, basic(site(swVersion())));
  let said = null;
  w.handlers.message({ data: { ask: 'version' }, ports: [{ postMessage: (m) => { said = m; } }] });
  assert.equal(said.version, swVersion());
  w.handlers.message({ data: { go: 'bank' }, ports: [] });   // someone else's message: ignored
});

test('alerts are as they were: push and notificationclick are still handled', () => {
  const w = boot(SW, basic(site(swVersion())));
  assert.equal(typeof w.handlers.push, 'function');
  assert.equal(typeof w.handlers.notificationclick, 'function');
});
