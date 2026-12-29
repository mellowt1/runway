// Runway's service worker: alerts, and a copy of the app itself so it opens with no
// signal. The figures are not kept here: the page keeps its own copy of the plan, and
// nothing sent to or from the Worker (the API) is ever touched by this file.
//
// VERSION is the release number of the page. The same number is in web/index.html
// (<meta name="runway-version">), and from there in index.html, which `npm run build` makes. Every release that changes index.html, this file,
// the manifest, an icon or the sound sprite raises both by one; `npm test` fails when
// they differ. A new number is how a phone with the app open learns there is a new one.
const VERSION = '10';
const CACHE = 'runway-shell-v' + VERSION;
const MARK = '<meta name="runway-version" content="' + VERSION + '">';
const SCOPE = self.registration.scope;
const PAGE = SCOPE;                                   // the one page, whatever its ?c= and #screen
const FILES = ['manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'].map((f) => SCOPE + f);
// The sounds, fetched by the page after it has drawn; kept the first time they arrive.
const SPRITE = SCOPE + 'sounds/mother.wav?v=' + VERSION;
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=VT323&family=Share+Tech+Mono&display=swap';
const FONT_FILES = 'https://fonts.gstatic.com/';
// With a weak signal a request can hang instead of failing. Past this the copy on the
// phone opens; the page that was asked for still replaces that copy when it arrives.
const PAGE_WAIT = 4000;

// A copy that can answer a navigation: never one that came through a redirect.
async function plain(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

// Past the browser's own cache, so a release is read from the site and not from the
// ten minutes GitHub Pages lets a browser keep a file.
const fresh = (url) => fetch(url, { cache: 'no-cache' });

// The page is only kept when it is this version's page. A newer page under this older
// worker is shown, not kept: its own worker keeps it. Anything else (a hotel's login
// page) is never kept.
async function keepPage(cache, res) {
  if (!res.ok || res.type !== 'basic') return false;
  const text = await res.clone().text();
  if (text.indexOf(MARK) === -1) return false;
  await cache.put(PAGE, await plain(res.clone()));   // a copy: `res` itself is still to be shown
  return true;
}

async function keepFonts(cache) {
  const css = await fetch(FONT_CSS);
  if (!css.ok) return;
  const text = await css.clone().text();
  await cache.put(FONT_CSS, css);
  const urls = [...new Set((text.match(/https:\/\/fonts\.gstatic\.com\/[^)'"\s]+/g) || []))].slice(0, 12);
  await Promise.all(urls.map(async (u) => {
    const r = await fetch(u);
    if (r.ok) await cache.put(u, r);
  }));
}

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // The page and its files, all or nothing: a half-kept app is not installed, and the
  // browser tries again on the next visit.
  const page = await fresh(PAGE);
  if (!(await keepPage(cache, page))) throw new Error('the page is not version ' + VERSION);
  await Promise.all(FILES.map(async (u) => {
    const r = await fresh(u);
    if (!r.ok) throw new Error(u + ' ' + r.status);
    await cache.put(u, await plain(r));
  }));
  // The fonts come from Google: kept when they can be, never a reason to fail.
  await keepFonts(cache).catch(() => {});
  await self.skipWaiting();
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith('runway-shell-') && name !== CACHE) await caches.delete(name);
  }
  await self.clients.claim();
})()));

// The page: the network first, so a release is never held back while there is a
// signal; the copy on the phone when the network fails, errors or hangs.
async function servePage(e) {
  const cache = await caches.open(CACHE);
  const net = fresh(e.request.url).then(async (res) => {
    if (res.status >= 500) throw new Error('site ' + res.status);
    await keepPage(cache, res).catch(() => {});
    return plain(res);
  });
  net.catch(() => {});
  const kept = await cache.match(PAGE);
  if (!kept) return net;
  let timer;
  const late = new Promise((ok) => { timer = setTimeout(() => ok(null), PAGE_WAIT); });
  const first = await Promise.race([net.catch(() => null), late]);
  clearTimeout(timer);
  if (first) return first;
  e.waitUntil(net.catch(() => {}));
  return kept;
}

// A file of the app: the kept copy, else the network. The sprite and the fonts are
// kept as they arrive.
async function serveFile(e, keep) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(e.request.url);
  if (hit) return hit;
  if (!keep) return fetch(e.request);
  // Fonts are asked for by the page's stylesheet without CORS; fetched here by URL,
  // the answer is one that can be read and kept. If that is refused, the request
  // goes out as the page made it.
  let res;
  try { res = await fetch(e.request.url); } catch (err) { return fetch(e.request); }
  if (res.ok) e.waitUntil(cache.put(e.request.url, res.clone()).catch(() => {}));
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = req.url.split('#')[0];
  // Only what is named here is answered by this file. Everything else, the API
  // first of all, goes straight to the network as if this file were not there.
  if (url.indexOf('/api/') !== -1) return;
  if (req.mode === 'navigate') {
    const bare = url.split('?')[0];
    if (bare === PAGE || bare === PAGE + 'index.html') e.respondWith(servePage(e));
    return;
  }
  if (FILES.indexOf(url) !== -1) return e.respondWith(serveFile(e, false));
  if (url === SPRITE || url === FONT_CSS || url.startsWith(FONT_FILES)) return e.respondWith(serveFile(e, true));
});

// The page asks which version is in charge, to know whether it is the old one.
self.addEventListener('message', (e) => {
  if (e.data && e.data.ask === 'version' && e.ports && e.ports[0]) e.ports[0].postMessage({ version: VERSION });
});

self.addEventListener('push', (e) => {
  let n = {};
  try { n = e.data ? e.data.json() : {}; } catch (err) {}
  e.waitUntil(self.registration.showNotification(n.title || 'Runway', {
    body: n.body || '',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: 'runway',
    renotify: true,
    data: { url: n.url || null },
  }));
});

// Opens the app that is already running, or a new one at the scope (the page
// remembers its code), or at the link the alert carries. A link with a #screen
// takes a running app there too.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  const go = new URL(url).hash.slice(1);
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
    const open = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (!open) return self.clients.openWindow(url);
    if (go) open.postMessage({ go });
    return open.focus();
  }));
});
