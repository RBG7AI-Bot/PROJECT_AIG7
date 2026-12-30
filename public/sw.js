/* PROJECT AIG7 서비스 워커: 앱 껍데기만 캐시하고, API/채팅 응답은 절대 캐시하지 않는다. */
const CACHE = "aig7-shell-v3";
const SHELL = [
  "/",
  "/offline.html",
  "/manifest.webmanifest?v=3",
  "/icons/192?v=3",
  "/icons/512?v=3",
  "/icon.svg?v=3",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // API(채팅·모델·통계 등)는 항상 네트워크로만 간다.
  if (url.pathname.startsWith("/api/")) return;

  // 페이지 이동: 네트워크 우선, 오프라인이면 캐시된 껍데기 → 오프라인 안내
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put("/", copy));
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          return (
            (await cache.match(request)) ||
            (await cache.match("/")) ||
            (await cache.match("/offline.html"))
          );
        }),
    );
    return;
  }

  // 정적 자산(빌드 파일·아이콘·매니페스트): 캐시 우선 + 백그라운드 갱신
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest?v=3" ||
    url.pathname === "/icon.svg?v=3" ||
    url.pathname === "/apple-icon"
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached);
        return cached || network;
      }),
    );
  }
});
