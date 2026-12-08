/* RIFT service worker: makes the app installable and keeps the shell snappy.
 * It never caches API responses, auth or HTML pages, so balances, positions and
 * sessions always come from the network. Static build assets are immutable
 * (content-hashed), so they're served cache-first. */
const STATIC_CACHE = "rift-static-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== STATIC_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RIFT is offline</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#07080a;color:#f3f4f6;font:15px/1.5 system-ui,sans-serif;text-align:center}
p{color:#8b919c}button{margin-top:16px;border:0;border-radius:999px;background:#8f7bff;color:#fff;font-weight:600;padding:10px 20px;font-size:14px}</style></head>
<body><div><h1 style="font-size:20px;margin:0">You're offline</h1><p>RIFT needs a connection for live markets.<br>We'll be right here when you're back.</p>
<button onclick="location.reload()">Try again</button></div></body></html>`;

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/avatars/")) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => new Response(OFFLINE_HTML, { headers: { "content-type": "text/html; charset=utf-8" } })));
  }
});
