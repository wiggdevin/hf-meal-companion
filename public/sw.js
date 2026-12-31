/**
 * Service worker for JADOS — offline-capable app shell.
 *   - Navigations / HTML: network first, cache fallback.
 *   - /_next/static/: cache first (content-hashed in production; skipped on localhost).
 *   - /api/: network only (app layer detects offline via fetch rejection).
 *   - Other same-origin GETs: network first, cache fallback.
 * Bump CACHE_VERSION on any strategy change so activate() purges older caches.
 */

// v7: pre-cache /train document and its chunks; cache-first art and movement photos; movement clips bypass the worker.
const CACHE_VERSION = "v7";
const CACHE_NAME = `hf-shell-${CACHE_VERSION}`;

const SHELL_URLS = ["/", "/train", "/shop", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"];

// Install requires "/" (not a /sign-in redirect) and all its build chunks so a failed update
// leaves the old cache intact; icons stay best effort.
// Stop at backslash so Next 16 RSC flight strings (`\"/_next/static/chunks/id.js\"`) don't capture `\`.
const ASSET_PATTERN = /\/_next\/static\/[^"'\s)\\]+/g;
// Next's stand-ins for browsers without JavaScript modules. No browser that Next 16 supports runs them, so they stay off the phone.
const OLD_BROWSER_SCRIPT = /<script\b[^>]*\bnomodule\b[^>]*>/gi;
// Dynamically imported chunk paths embedded in Next.js/Turbopack JS bundles.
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
          const assets = Array.from(new Set(html.replace(OLD_BROWSER_SCRIPT, "").match(ASSET_PATTERN) || []));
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
          // The shopping list opens in a store without a signal. Its sheets are kept once the page has loaded them.
          cacheDocumentWithAssets(cache, "/shop", false, false),
          ...SHELL_URLS.filter((url) => !["/", "/train", "/shop"].includes(url)).map((url) =>
            fetch(url)
              .then((response) => (response && response.ok ? cache.put(url, response) : undefined))
              .catch(() => undefined),
          ),
          // A phone that has scanned before holds 3.1.6 under the path without a version: keep it scanning offline.
          // (No new CACHE_VERSION for this: the purge would delete that copy.)
          cache.match("/zxing/zxing_reader.wasm")
            .then((kept) => (kept ? cache.put("/zxing/3.1.6/zxing_reader.wasm", kept) : undefined))
            .catch(() => undefined),
        ]),
      ),
  );
});

// Never auto skipWaiting, claim, navigate, reload, or message open tabs (protects unsaved edits).
// Activates once old tabs close, then deletes older shell caches.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(dropInvites),
  );
});

// Explicit Reload exception: page posts SKIP_WAITING, then reloads on controllerchange
// (components/ServiceWorkerRegistrar.tsx). Messages that are not named here are ignored.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
  // lib/reminders/phone.ts asks whether this worker can show a reminder. An older one says nothing.
  if (event.data && event.data.type === "REMINDERS" && event.ports[0]) event.ports[0].postMessage("yes");
});

// A reminder that the person asked for (docs/specs/reminders.md). The browser takes the permission away from an app that gets a
// message and shows nothing, so a message that cannot be read is shown too.
const REMINDER_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
self.addEventListener("push", (event) => {
  let said = null;
  try { said = event.data.json(); } catch { /* shown without its time */ }
  const id = said && REMINDER_ID.test(said.id) ? said.id : "";
  const line = said && typeof said.body === "string" && said.body ? said.body : "You have a reminder. Tap to read it.";
  event.waitUntil(self.registration.showNotification("JADOS", {
    body: line, icon: "/icon-192.png", tag: `reminder-${id}`, renotify: true, data: { id },
  }));
});
// Their tap opens the page of the reminder in a window of its own, or the one that shows it already. A page with unsaved work stays as it is.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const id = event.notification.data && event.notification.data.id;
  const target = `${self.location.origin}/settings/reminders${id ? `#${id}` : ""}`;
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((open) => {
    const there = open.find((page) => page.url === target);
    return there ? there.focus() : self.clients.openWindow(target);
  }));
});

// A coach's code works once, so an address that holds one is never kept, nor answered with a copy that was kept for it. The
// sign-in address holds the page's address in encoded form. The same rule is in lib/training/limits.ts.
const INVITE = /([?&])(?:coach=[^&#]*(&|(?=#|$)))+|(%3F|%26)(?:coach%3D(?:(?!%2[36])[^&#])*(%26|(?=%23|[&#]|$)))+/gi;
function withoutInvite(address) {
  return address.replace(INVITE, (_all, sign, more, codedSign, codedMore) => (more && sign) || (codedMore && codedSign) || "");
}
// Removes what an older worker kept. (No new CACHE_VERSION for this either: the purge would delete every page and file kept so far.)
function dropInvites() {
  return caches.open(CACHE_NAME).then((cache) => cache.keys().then((kept) =>
    Promise.all(kept.filter(({ url }) => withoutInvite(url) !== url).map((request) => cache.delete(request)))));
}

function putInCache(event, response) {
  // A redirect (a signed-out visit sent to /sign-in) is never kept as the page it was asked for.
  if (response && response.ok && !response.redirected && withoutInvite(event.request.url) === event.request.url) {
    const copy = response.clone();
    // The worker may be stopped once the page has its answer; this keeps it alive until the copy is stored.
    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => undefined));
  }
  return response;
}

function networkFirst(event, fallbackToRoot) {
  const { request } = event;
  const address = withoutInvite(request.url);
  return fetch(request)
    .then((response) => putInCache(event, response))
    .catch(() =>
      caches.match(address === request.url ? request : address).then((cached) => {
        if (cached) return cached;
        if (fallbackToRoot) return caches.match("/");
        return new Response("", { status: 504, statusText: "Offline" });
      }),
    );
}

// Offline `/log` shortcut redirects to `/?log=…` so the cached shell answers (lib/log/log-intent.ts).
// Only known values travel; Today validates them again.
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

function cacheFirst(event) {
  const { request } = event;
  return caches.match(request).then((cached) => {
    // A stored answer brings its own address, so a worker started from it loses the "#params" it was asked with and stops
    // (the barcode scanner). An answer without an address keeps the one the page asked for.
    if (cached && request.destination === "worker") return new Response(cached.body, cached);
    return cached || fetch(request).then((response) => putInCache(event, response));
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Pass /api/ straight through so network failures stay rejections (offline detection relies on it).
  // First of all, so an account answer opened as a page is never kept either.
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(fetch(request));
    return;
  }
  if (request.mode === "navigate" && url.pathname === "/log") {
    event.respondWith(logNavigation(request, url));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(event, true));
    return;
  }
  // Dev chunks are not content-hashed, so cache-first would pin stale code
  // on localhost. Production chunk URLs change on every build.
  if (url.pathname.startsWith("/_next/static/") && url.hostname !== "localhost") {
    event.respondWith(cacheFirst(event));
    return;
  }
  // The ground video is versioned in its filename; fetch it once, keep it.
  if (/^\/ground-v\d+/.test(url.pathname)) {
    event.respondWith(cacheFirst(event));
    return;
  }
  // The barcode decoder has its version in the path and only fits the page code of that version: fetch it once, keep it.
  if (/^\/zxing\/\d[^/]*\/[^/]+\.wasm$/.test(url.pathname)) {
    event.respondWith(cacheFirst(event));
    return;
  }
  // Movement clips go straight to the browser: Safari asks for byte ranges, which a cached whole file cannot answer.
  if (/^\/training-clips\/.+\.mp4$/.test(url.pathname)) return;
  // A mix is versioned in its filename and read whole, so once played it plays without a connection too.
  if (/^\/training-music\/.+-v\d+\.m4a$/.test(url.pathname)) {
    event.respondWith(cacheFirst(event));
    return;
  }
  // Local static JADOS art, movement drawings and movement photos stay available offline mid-workout.
  if (/^\/(training-art|training-clips|jados)\//.test(url.pathname)) {
    event.respondWith(cacheFirst(event));
    return;
  }
  event.respondWith(networkFirst(event, false));
});
