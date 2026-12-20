/* iMobile service worker.
 *
 * Two caches for two different jobs:
 *   shell — the app itself, so it opens with no signal
 *   data  — the last successful API read, so it shows balances with no signal
 *
 * Everything is network-first: a live response always wins and a cache is consulted
 * only when the network fails. That keeps deploys instant and makes offline support a
 * fallback rather than a machine for serving stale copies.
 */
const SHELL_CACHE = 'imobile-shell-v3';
const DATA_CACHE = 'imobile-data-v3';

/* The server stamps a per-deploy build tag onto asset URLs — including this script's
 * own registration, which arrives as register('./sw.js?v=<build>'). Reusing that tag
 * here means the precache keys match exactly what the app requests, so nothing is
 * stored twice and nothing misses. */
const BUILD = new URL(self.location.href).searchParams.get('v');
const tag = (path) => (BUILD ? `${path}?v=${BUILD}` : path);

/* Navigations carry no build tag, so the document is stored bare. */
const SHELL_DOC = './';
/* Requested from index.html or as a module import, and therefore rewritten to
 * <path>?v=<build> by the server — the cache key has to carry the same tag or the
 * precache is stored under a name nothing ever asks for. */
const SHELL_TAGGED = [
  './styles.css', './app.js', './core.js', './qr.js', './manifest.webmanifest',
  './screens/auth.js', './screens/home.js', './screens/payments.js', './screens/upi.js',
  './screens/accounts.js', './screens/wealth.js', './screens/products.js',
  './screens/extras.js', './screens/misc.js',
  './icons/apple-touch-icon.png', './icons/logo.png',
];
/* Referenced from the manifest (JSON) or from string literals inside JS — neither is
 * touched by the rewriter, so these are requested untagged. The logo is in both
 * lists on purpose: <img src> in the document is tagged, the mark built in JS is not. */
const SHELL_PLAIN = [
  './icons/logo.png', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png',
  // App name, brand mark and banner. The app asks for these once, at boot, which is
  // the moment the worker is least likely to be in place — so they are pulled in with
  // the shell rather than waiting for a first controlled fetch. Identical for every
  // user, and a live response still wins once there is a network.
  '/api/public/settings',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Added one at a time rather than with addAll (which is atomic): a single 404 or
    // flaky request must not fail the whole install and leave the app with no worker.
    const wanted = [SHELL_DOC, ...SHELL_TAGGED.map(tag), ...SHELL_PLAIN];
    await Promise.all(wanted.map((p) => cache.add(p).catch(() => { /* keep the rest */ })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, DATA_CACHE]);
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

/**
 * Cache key for an API read, scoped to the signed-in user. Two people signing in on
 * the same phone must never be shown each other's balances, and the URL alone cannot
 * tell them apart — the bearer token can.
 */
function dataKey(req) {
  const url = new URL(req.url);
  // Public reads (app name, brand logo, banner) are identical for every signed-in
  // person, and the app asks for them at boot both before and after sign-in. Scoping
  // those to a bearer token made the very first offline launch miss them, which is how
  // the brand mark and the app title quietly disappeared with no signal.
  if (url.pathname.startsWith('/api/public/')) return new Request(url.origin + url.pathname + url.search);
  const auth = req.headers.get('Authorization') || '';
  let h = 5381;
  for (let i = 0; i < auth.length; i++) h = ((h * 33) ^ auth.charCodeAt(i)) >>> 0;
  return new Request(
    url.origin + url.pathname + (url.search ? url.search + '&' : '?') + 'u=' + h.toString(36),
  );
}

/** API reads: live first, last saved copy when the network is gone. */
async function apiRead(req) {
  const key = dataKey(req);
  try {
    const res = await fetch(req);
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(DATA_CACHE).then((c) => c.put(key, copy)).catch(() => { /* disk full */ });
    }
    return res;
  } catch (err) {
    const hit = await caches.match(key);
    if (!hit) throw err;
    // Re-serve the saved copy flagged, so the app can tell the user it is showing
    // saved data rather than silently passing stale numbers off as live ones.
    const body = await hit.blob();
    return new Response(body, {
      status: 200,
      statusText: 'OK',
      headers: { 'Content-Type': 'application/json', 'X-IMobile-Offline': '1' },
    });
  }
}

/** Everything else same-origin: live first, cached copy, then the app shell. */
async function shellFetch(req) {
  try {
    const res = await fetch(req);
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => { /* ignore */ });
    }
    return res;
  } catch (err) {
    // Exact match first. An ignoreSearch match would pair a cached script from an
    // older build with a newer document — the ?v= tag is what keeps them in step.
    const hit = await caches.match(req);
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const shell = await caches.match(SHELL_DOC);
      if (shell) return shell;
    }
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;                // never intercept writes
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // cross-origin untouched
  if (url.pathname === '/health') return;          // always live

  if (url.pathname.startsWith('/api/')) {
    e.respondWith(apiRead(req));
    return;
  }
  e.respondWith(shellFetch(req));
});
