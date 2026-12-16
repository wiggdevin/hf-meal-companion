/**
 * Service worker for JADOS.
 *
 * Offline-capable app shell (PRD acceptance criterion 4). All of JADOS's data
 * lives in localStorage, which this worker never touches — only network
 * responses (HTML, JS/CSS chunks, icons, manifest) are cached here.
 *
 * Strategy:
 *   - Navigations and HTML: NETWORK FIRST, cache as the offline fallback. A
 *     deploy is visible on the next open with signal; with no signal she gets
 *     the last shell she saw.
 *   - Hashed build assets under /_next/static/: cache first. Their URLs change
 *     on every build, so a cached one is never stale.
 *   - Same-origin /api/ requests: network only, never cached, never served
 *     stale. The app layer relies on these failing when the network is down.
 *   - Everything else same-origin: network first, cache fallback.
 *
 * Bump CACHE_VERSION on any strategy change; activate() clears every cache
 * that doesn't match the current version.
 */

// v6: pre-cache /train document, dynamic JS chunks, and cache-first local /training-art/ + /jados/ assets.
const CACHE_VERSION = "v6";
const CACHE_NAME = `hf-shell-${CACHE_VERSION}`;

const SHELL_URLS = ["/", "/train", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"];

// Reload review r1 #7 / r2 #4: an install succeeds only with a usable offline shell: "/" itself
// (not a redirect to /sign-in, which a signed-out visit gets) and every build chunk its HTML loads.
// Otherwise install fails and the old worker keeps its cache. Activation deletes the old cache, and
// every account change ends in a reload that may be offline. The icons stay best effort.
// A match stops at a backslash too: Next 16 repeats each chunk URL inside the inline RSC flight
// strings (`self.__next_f.push(...)`) as `\"/_next/static/chunks/<id>.js\"`. Read through the
// backslash, that URL ends in `\`, which the browser fetches as `<id>.js/`; the server answers 308,
// requireOk rejects it and the whole install fails. Stopping there still caches the chunk itself.
const ASSET_PATTERN = /\/_next\/static\/[^"'\s)\\]+/g;
// Matches dynamically imported chunk paths embedded in Next.js/Turbopack JS bundles (e.g.
// TrainingArea's lazy imports of AccountTraining and sessions-client).
const DYNAMIC_CHUNK_PATTERN = /(?:"|')(?:\/_next\/)?(static\/chunks\/[A-Za-z0-9_./-]+\.js)(?:"|')/g;

function requireOk(response) {
  if (!response || !response.ok || response.redirected) throw new Error("shell_not_cached");
  return response;
}

function collectDynamicChunks(jsText) {
  const found = [];
  DYNAMIC_CHUNK_PATTERN.lastIndex = 0;
  let match = DYNAMIC_CHUNK_PATTERN.exec(jsText);
  while (match !== null) {
    found.push(`/_next/${match[1]}`);
    match = DYNAMIC_CHUNK_PATTERN.exec(jsText);
  }
  return found;
}

function cacheDocumentWithAssets(cache, pathname, required, followDynamicChunks) {
  const work = fetch(pathname)
    .then(requireOk)
    .then((response) =>
      response
        .clone()
        .text()
        .then((html) => {
          const assets = Array.from(new Set(html.match(ASSET_PATTERN) || []));
          const seen = new Set(assets);
          const dynamicUrls = new Set();
          return Promise.all(
            assets.map((url) =>
              fetch(url)
                .then(requireOk)
                .then((asset) => {
                  const putAsset = cache.put(url, asset.clone());
                  if (!followDynamicChunks || !url.endsWith(".js")) return putAsset;
                  return asset
                    .text()
                    .then((js) => {
                      for (const nextUrl of collectDynamicChunks(js)) {
                        if (!seen.has(nextUrl)) dynamicUrls.add(nextUrl);
                      }
                    })
                    .catch(() => undefined)
                    .then(() => putAsset);
                }),
            ),
          ).then(() => {
            if (!followDynamicChunks || dynamicUrls.size === 0) return undefined;
            return Promise.all(
              Array.from(dynamicUrls).map((url) =>
                fetch(url)
                  .then((asset) => (asset && asset.ok && !asset.redirected ? cache.put(url, asset) : undefined))
                  .catch(() => undefined),
              ),
            );
          });
        })
        .then(() => cache.put(pathname, response)),
    );
  return required ? work : work.catch(() => undefined);
}

function cacheShell(cache) {
  return cacheDocumentWithAssets(cache, "/", true, false);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all([
          cacheShell(cache),
          cacheDocumentWithAssets(cache, "/train", false, true),
          ...SHELL_URLS.filter((url) => url !== "/" && url !== "/train").map((url) =>
            fetch(url)
              .then((response) => (response && response.ok ? cache.put(url, response) : undefined))
              .catch(() => undefined),
          ),
        ]),
      ),
  );
});

// Reload reviews r4 #1, r5 #1/#5/#6 (decision 2026-09-23): this worker never drives open tabs. It
// does not skip waiting on its own (only on a page's explicit SKIP_WAITING, below) or claim, and it
// never navigates, reloads or messages a window, because a forced navigation can lose a tab's
// unsaved in-memory edit. It activates once the old build's
// tabs are closed; an old tab keeps the old build until its next natural load or launch, as
// production behaves today. Only then are the older shell caches deleted.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))),
  );
});

// FluidVoice update availability (2026-09-28): the one exception to "never drives open tabs" is a
// page's own explicit Reload. That page posts SKIP_WAITING to this waiting worker, which activates;
// the page that asked reloads itself once on its controller change (components/ServiceWorkerRegistrar
// .tsx). This worker still never claims, navigates, reloads or messages a window, and ignores any
// other message.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

function putInCache(request, response) {
  // A redirect (a signed-out visit sent to /sign-in) is never kept as the page it was asked for.
  if (response && response.ok && !response.redirected) {
    const copy = response.clone();
    caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
  }
  return response;
}

function networkFirst(request, fallbackToRoot) {
  return fetch(request)
    .then((response) => putInCache(request, response))
    .catch(() =>
      caches.match(request).then((cached) => {
        if (cached) return cached;
        if (fallbackToRoot) return caches.match("/");
        return new Response("", { status: 504, statusText: "Offline" });
      }),
    );
}

// The `/log` deep link (home-screen shortcuts) is a server redirect to Today. Offline there is no
// server, so the worker sends it on itself: to `/?log=…`, which the cached shell answers and Today
// reads (lib/log/log-intent.ts). Only known values travel; Today validates them again.
const LOG_MODES = ["voice", "photo", "label", "barcode", "text"];
const SLOT_PATTERN = /^[a-z0-9-]{1,32}$/;

function logTarget(url) {
  const mode = url.searchParams.get("mode");
  const slot = url.searchParams.get("slot");
  const query = new URLSearchParams({ log: LOG_MODES.includes(mode) ? mode : "open" });
  if (slot && SLOT_PATTERN.test(slot)) query.set("slot", slot);
  return `${self.location.origin}/?${query.toString()}`;
}

function logNavigation(request, url) {
  return fetch(request).catch(() => Response.redirect(logTarget(url), 302));
}

function cacheFirst(request) {
  return caches.match(request).then((cached) => cached || fetch(request).then((response) => putInCache(request, response)));
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate" && url.pathname === "/log") {
    event.respondWith(logNavigation(request, url));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, true));
    return;
  }
  // Dev chunks are not content-hashed, so cache-first would pin stale code
  // on localhost. Production chunk URLs change on every build.
  if (url.pathname.startsWith("/_next/static/") && url.hostname !== "localhost") {
    event.respondWith(cacheFirst(request));
    return;
  }
  // The ground video is versioned in its filename; fetch it once, keep it.
  if (/^\/ground-v\d+/.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  // Local static JADOS and training movement SVGs stay available offline mid-workout.
  if (/^\/(training-art|jados)\//.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  // API responses must never be served stale-from-cache: the app layer
  // (e.g. lib/health-client.ts) tells "offline" from "live" by whether its
  // own fetch() rejects. Pass these straight through so a network failure
  // stays a failure instead of resolving with an old cached 200.
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(fetch(request));
    return;
  }
  event.respondWith(networkFirst(request, false));
});
