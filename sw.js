"use strict";

// アプリの静的ファイルを変更したらキャッシュの版を更新する。
const cachePrefix = "my-study-ocr-shell-" + self.registration.scope + "-";
const cacheName = cachePrefix + "2";
const shell = new URL("index.html", self.registration.scope).href;
const assets = new Set([
  "index.html", "style.css", "storage.js", "app.js", "manifest.webmanifest",
  "icon-192.png", "icon-512.png",
].map((path) => new URL(path, self.registration.scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => {
    return cache.addAll([...assets].map((url) => new Request(url, { cache: "reload" })));
  }));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const navigation = request.mode === "navigate" &&
    [self.registration.scope, shell].includes(request.url);
  if (!navigation && !assets.has(request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(navigation ? shell : request) || fetch(request);
  })());
});
