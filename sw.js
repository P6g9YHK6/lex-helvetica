// Offline reading: keeps what the reader opened, nothing more. Pages and data
// come from the network when there is one (they change every day) and from
// the cache otherwise; law texts are addressed by commit and never change, so
// they come from the cache first. Entries not used for a year are dropped.

const CACHE = "lex-helvetica";
const MAX_AGE = 365 * 24 * 3600 * 1000;
const STAMP = "x-lex-cached-at";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const cache = await caches.open(CACHE);
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (!res || Date.now() - Number(res.headers.get(STAMP) || 0) > MAX_AGE) await cache.delete(req);
    }
  })());
});

async function keep(req, res) {
  if (!res.ok) return;
  const headers = new Headers(res.headers);
  headers.set(STAMP, String(Date.now()));
  const copy = new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers });
  await (await caches.open(CACHE)).put(req, copy);
}

async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  keep(req, res.clone()).catch(() => {});
  return res;
}

async function networkFirst(req) {
  try {
    const res = await fetch(req);
    keep(req, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    const hit = await caches.match(req);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const fixed = url.hostname === "raw.githubusercontent.com"
    || (url.origin === location.origin && (url.pathname.includes("/raw/") || url.pathname.includes("/assets/fonts/")));
  const ours = url.origin === location.origin;
  if (fixed) event.respondWith(cacheFirst(req));
  else if (ours) event.respondWith(networkFirst(req));
});
