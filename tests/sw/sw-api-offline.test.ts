import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

/**
 * Loads the real public/sw.js into a sandboxed ServiceWorkerGlobalScope so its
 * actual `fetch` handler runs, instead of re-implementing its logic here.
 */
const SW_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../public/sw.js"), "utf8");

function loadServiceWorker(fetchImpl: (req: unknown) => Promise<Response>) {
  const cacheStore = new Map<string, Response>();
  const keyOf = (req: { url: string } | string) => {
    const raw = typeof req === "string" ? req : req.url;
    return new URL(raw, "https://hf.example").pathname;
  };
  const cache = {
    put: async (req: { url: string } | string, res: Response) => {
      cacheStore.set(keyOf(req), res);
    },
    match: async (req: { url: string } | string) => cacheStore.get(keyOf(req)),
  };
  const caches = {
    open: async () => cache,
    match: (req: { url: string } | string) => cache.match(req),
    keys: async () => ["hf-shell-v2"],
    delete: async () => true,
  };
  const listeners: Record<string, (event: unknown) => void> = {};
  const self = {
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners[type] = fn;
    },
    location: { origin: "https://hf.example" },
    skipWaiting: () => {},
    clients: { claim: () => {} },
  };
  const context = { self, caches, fetch: fetchImpl, URL, Response, Promise, console };
  vm.createContext(context);
  vm.runInContext(SW_SOURCE, context);
  return { listeners, cacheStore };
}

function fakeGetRequest(url: string, mode = "same-origin") {
  return { method: "GET", url, mode };
}

function dispatchFetch(listeners: Record<string, (event: unknown) => void>, request: unknown) {
  let respondWithPromise: Promise<Response> | undefined;
  listeners.fetch({ request, respondWith: (p: Promise<Response>) => { respondWithPromise = p; } });
  return respondWithPromise;
}

async function runInstall(listeners: Record<string, (event: unknown) => void>): Promise<void> {
  let done: Promise<unknown> = Promise.resolve();
  listeners.install({ waitUntil: (p: Promise<unknown>) => { done = p; } });
  await done;
}

describe("the service worker's handling of /api/ requests", () => {
  it("does not resolve a stale cached body when the network fails on a later load", async () => {
    const url = "https://hf.example/api/health/daily?from=2026-09-15&to=2026-09-15";
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) return new Response(JSON.stringify({ fresh: true }), { status: 200 });
      throw new TypeError("network offline");
    };
    const { listeners } = loadServiceWorker(fetchImpl);

    // First load: online. The response is real and gets a chance to be cached.
    const first = await dispatchFetch(listeners, fakeGetRequest(url));
    expect(first?.status).toBe(200);

    // Second load, same URL (the day-stable from/to query repeats): offline.
    // The SW must not silently serve the stale cached 200 as if it were live —
    // the page's own fetch() needs to see a failure so its offline detection
    // (lib/health-client.ts) actually fires.
    await expect(dispatchFetch(listeners, fakeGetRequest(url))).rejects.toThrow();
  });
});

describe("the service worker's offline-first /train shell after app updates", () => {
  it("pre-caches /train, its HTML chunks, and dynamically imported JS chunks on install so /train opens offline without a prior visit", async () => {
    let online = true;
    const rootHtml = '<html><script src="/_next/static/chunks/app-root.js"></script></html>';
    const trainHtml = '<html><script src="/_next/static/chunks/train-page.js"></script>'
      + '<script>self.__next_f.push([1,"\\"/_next/static/chunks/train-area.js\\""])</script></html>';
    // Simulate Next.js/Turbopack chunk loader embedding dynamically imported chunks
    // (AccountTraining + sessions-client) inside train-area.js rather than in SSR HTML.
    const trainAreaJs = 'const chunks=["static/chunks/account-training-abc.js","/_next/static/chunks/sessions-client-def.js"];';
    const routes: Record<string, string> = {
      "/": rootHtml,
      "/train": trainHtml,
      "/_next/static/chunks/app-root.js": "// root",
      "/_next/static/chunks/train-page.js": "// train page",
      "/_next/static/chunks/train-area.js": trainAreaJs,
      "/_next/static/chunks/account-training-abc.js": "// AccountTraining",
      "/_next/static/chunks/sessions-client-def.js": "// sessions-client",
    };

    const { listeners, cacheStore } = loadServiceWorker(async (req) => {
      if (!online) throw new TypeError("Failed to fetch");
      const raw = typeof req === "string" ? req : (req as { url: string }).url;
      const pathname = new URL(raw, "https://hf.example").pathname;
      if (pathname in routes) return new Response(routes[pathname], { status: 200 });
      return new Response("not found", { status: 404 });
    });

    // Install after a fresh deploy while online (user has NOT visited /train yet).
    await runInstall(listeners);
    expect(cacheStore.has("/train")).toBe(true);
    expect(cacheStore.has("/_next/static/chunks/train-page.js")).toBe(true);
    expect(cacheStore.has("/_next/static/chunks/train-area.js")).toBe(true);
    expect(cacheStore.has("/_next/static/chunks/account-training-abc.js")).toBe(true);
    expect(cacheStore.has("/_next/static/chunks/sessions-client-def.js")).toBe(true);

    // Immediately go offline and navigate to /train.
    online = false;
    const nav = await dispatchFetch(listeners, fakeGetRequest("https://hf.example/train", "navigate"));
    expect(nav?.status).toBe(200);
    expect(await nav?.text()).toBe(trainHtml);

    // Dynamically imported Train chunks resolve from cache offline too.
    const accountChunk = await dispatchFetch(
      listeners,
      fakeGetRequest("https://hf.example/_next/static/chunks/account-training-abc.js"),
    );
    expect(accountChunk?.status).toBe(200);
    expect(await accountChunk?.text()).toBe("// AccountTraining");

    const clientChunk = await dispatchFetch(
      listeners,
      fakeGetRequest("https://hf.example/_next/static/chunks/sessions-client-def.js"),
    );
    expect(clientChunk?.status).toBe(200);
    expect(await clientChunk?.text()).toBe("// sessions-client");
  });

  it("never caches a redirected /train response (e.g., signed-out redirect to /sign-in)", async () => {
    const { listeners, cacheStore } = loadServiceWorker(async (req) => {
      const pathname = new URL(typeof req === "string" ? req : (req as { url: string }).url, "https://hf.example").pathname;
      if (pathname === "/train") {
        const redirected = new Response("<sign-in>", { status: 200 });
        Object.defineProperty(redirected, "redirected", { value: true });
        return redirected;
      }
      return new Response("<html>root</html>", { status: 200 });
    });

    await runInstall(listeners);
    expect(cacheStore.has("/")).toBe(true);
    expect(cacheStore.has("/train")).toBe(false);
  });

  it("caches /training-art/ and /jados/ SVG assets cache-first for offline workouts", async () => {
    let fetchCount = 0;
    const { listeners } = loadServiceWorker(async () => {
      fetchCount += 1;
      return new Response("<svg/>", { status: 200, headers: { "Content-Type": "image/svg+xml" } });
    });

    const first = await dispatchFetch(listeners, fakeGetRequest("https://hf.example/training-art/goblet-squat.svg"));
    expect(first?.status).toBe(200);
    expect(fetchCount).toBe(1);

    // Second request resolves directly from cache without hitting the network.
    const second = await dispatchFetch(listeners, fakeGetRequest("https://hf.example/training-art/goblet-squat.svg"));
    expect(second?.status).toBe(200);
    expect(fetchCount).toBe(1);

    const icon = await dispatchFetch(listeners, fakeGetRequest("https://hf.example/jados/symbols.svg"));
    expect(icon?.status).toBe(200);
    expect(fetchCount).toBe(2);
    const iconCached = await dispatchFetch(listeners, fakeGetRequest("https://hf.example/jados/symbols.svg"));
    expect(iconCached?.status).toBe(200);
    expect(fetchCount).toBe(2);
  });
});
