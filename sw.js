// 离线缓存（Service Worker）
// 策略：代码和数据（html/js/css）先走网络、断网用缓存；图片“先用缓存、同时后台更新”(stale-while-revalidate)。
//   - 推送后打开就是新版；断网也能玩（游戏本身是纯前端，存档在浏览器里）；图片走缓存，所以再次打开依然很快；
//   - 代码和数据总是一起从网络拿，不会出现“图片是新的、数据是旧的”。
// 想强制所有人立刻换新：改一下下面的 VERSION（game.js 里的 ASSET_V 也一起改，图片地址会带上它）。
const VERSION = "v0.30";
const CACHE = "chi-" + VERSION;
const CORE = ["./", "index.html", "style.css", "i18n.js", "data/game.js", "data/ja.js", "data/en.js", "worldmap.js", "game.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u =>
    fetch(u, { cache: "reload" }).then(r => r.ok && c.put(u, r)).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("chi-") && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  // 代码和数据（页面、js、css）：先从网上拿最新的（不走浏览器的 HTTP 缓存），断网时才用缓存。
  // 这样推送后打开就是新版，不会出现“图片是新的、数据是旧的”。
  const isCode = req.mode === "navigate" || /\.(js|css|html)$/.test(url.pathname) || url.pathname.endsWith("/");
  if (isCode) {
    e.respondWith(caches.open(CACHE).then(cache => fetch(req, { cache: "no-cache" })
      .then(r => { if (r && r.ok) cache.put(req, r.clone()); return r; })
      .catch(async () => (await cache.match(req, { ignoreSearch: true })) || new Response("", { status: 504 }))));
    return;
  }
  // 图片等：先用缓存、同时后台更新
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const fresh = fetch(req).then(r => { if (r && r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
    if (hit) { e.waitUntil(fresh); return hit; }
    return (await fresh) || new Response("", { status: 504 });
  }));
});
