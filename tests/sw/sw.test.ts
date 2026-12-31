/** Real public/sw.js sandboxed in vm: API offline, /log offline, reload fallback, escaped assets, /train precache, and no tab-driving. */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { reloadTarget } from "@/lib/device/departure";
import { withoutInvite } from "@/lib/training/limits";

const SW_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../public/sw.js"), "utf8");
const ORIGIN = "https://hf.example";
const offlineFetch = async () => { throw new TypeError("Failed to fetch"); };
type Handler = (event: unknown) => void;
type WindowClient = { id: string; url: string; navigate: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> };

function loadSw(opts: {
  fetch?: (req: string | { url: string }) => Promise<Response>;
  cached?: Record<string, string>;
  cacheKeys?: string[];
  windows?: WindowClient[]; full?: boolean;
} = {}) {
  const store = new Map<string, Response>(Object.entries(opts.cached ?? {}).map(([k, v]) => [k, new Response(v, { status: 200 })]));
  const put: string[] = [];
  const deleted: string[] = [];
  const keyOf = (req: string | { url: string }) => { const { pathname, search } = new URL(typeof req === "string" ? req : req.url, ORIGIN); return pathname + search; };
  const cache = {
    put: async (req: string | { url: string }, res: Response) => { if (opts.full) throw new DOMException("full", "QuotaExceededError"); const k = keyOf(req); put.push(k); store.set(k, res); },
    match: async (req: string | { url: string }) => store.get(keyOf(req)),
    keys: async () => [...store.keys()].map((k) => ({ url: ORIGIN + k })),
    delete: async (req: string | { url: string }) => store.delete(keyOf(req)),
  };
  const caches = {
    open: async () => cache,
    match: (req: string | { url: string }) => cache.match(req),
    keys: async () => opts.cacheKeys ?? ["hf-shell-v2"],
    delete: async (k: string) => { deleted.push(k); return true; },
  };
  const clients = { claim: vi.fn(async () => {}), matchAll: vi.fn(async () => opts.windows ?? []), openWindow: vi.fn(async () => null) }, registration = { showNotification: vi.fn(async () => undefined) };
  const listeners: Record<string, Handler> = {};
  const self = { addEventListener: (t: string, fn: Handler) => { listeners[t] = fn; },
    location: { origin: ORIGIN }, skipWaiting: vi.fn(), clients, registration };
  const context = vm.createContext({ self, caches, fetch: opts.fetch ?? offlineFetch, URL, URLSearchParams, Response, Promise, console });
  vm.runInContext(SW_SOURCE, context);
  return { listeners, store, put, deleted, clients, self, rule: (context as unknown as { withoutInvite: (address: string) => string }).withoutInvite };
}

const dispatchFetch = (listeners: Record<string, Handler>, url: string, mode = "same-origin", kept: Promise<unknown>[] = [], destination = "") => {
  let out: Promise<Response> | undefined;
  listeners.fetch({ request: { method: "GET", url, mode, destination }, respondWith: (p: Promise<Response>) => { out = p; }, waitUntil: (p: Promise<unknown>) => { kept.push(p); } });
  return out!;
};
const runEvent = async (listeners: Record<string, Handler>, type: string) => {
  let done: Promise<unknown> = Promise.resolve();
  listeners[type]({ waitUntil: (p: Promise<unknown>) => { done = p; } });
  return done;
};
const redirectRes = (body = "<sign-in>") => Object.defineProperty(new Response(body, { status: 200 }), "redirected", { value: true });
const win = (id: string, url: string): WindowClient => ({ id, url, navigate: vi.fn(async () => undefined), postMessage: vi.fn() });

describe("SW /api/ and /log offline handling", () => {
  it("never serves a stale cached /api/ response when a later fetch fails", async () => {
    const url = `${ORIGIN}/api/health/daily?from=2026-09-15&to=2026-09-15`;
    let calls = 0;
    const { listeners } = loadSw({ fetch: async () => (++calls === 1 ? Response.json({ fresh: true }) : Promise.reject(new TypeError("offline"))) });
    expect((await dispatchFetch(listeners, url)).status).toBe(200);
    await expect(dispatchFetch(listeners, url)).rejects.toThrow();
  });

  it("leaves an /api/ page opened as a navigation to the network, and keeps no copy", async () => {
    const { listeners, put } = loadSw({ fetch: async () => new Response("private") });
    await dispatchFetch(listeners, `${ORIGIN}/api/export`, "navigate"); await new Promise((r) => setTimeout(r, 0));
    expect(put).toEqual([]);
  });

  it.each([
    ["online passthrough", async () => new Response("", { status: 307 }), `${ORIGIN}/log?mode=voice`, 307, null],
    ["offline known params", offlineFetch, `${ORIGIN}/log?mode=voice&slot=meal-2`, 302, `${ORIGIN}/?log=voice&slot=meal-2`],
    ["offline strips unknown params", offlineFetch, `${ORIGIN}/log?mode=evil&slot=%3Cscript%3E`, 302, `${ORIGIN}/?log=open`],
  ])("/log navigation: %s", async (_label, fetch, url, status, location) => {
    const res = await dispatchFetch(loadSw({ fetch }).listeners, url, "navigate");
    expect(res.status).toBe(status);
    if (location) expect(res.headers.get("location")).toBe(location);
  });
});

describe("SW offline reload, /train precache, and art cache-first", () => {
  it("serves cached page on reload or falls back to '/' shell", async () => {
    const { listeners } = loadSw({ cached: { "/": "<shell>", "/foods": "<foods page>" } });
    expect(await (await dispatchFetch(listeners, `${ORIGIN}/foods`, "navigate")).text()).toBe("<foods page>");
    expect(await (await dispatchFetch(listeners, `${ORIGIN}/settings`, "navigate")).text()).toBe("<shell>");
  });

  it("answers a worker's stored script without its stored address, so the worker keeps the #params it was asked with", async () => {
    const path = "/_next/static/chunks/turbopack-worker-1.js", stored = "data:text/javascript,boot()";
    const { listeners, store } = loadSw();
    const answer = async (destination: string) => {
      store.set(path, await fetch(stored)); // A fetched response has an address of its own, and keeps it in a clone.
      const res = await dispatchFetch(listeners, `${ORIGIN}${path}#params=1`, "same-origin", [], destination);
      return [res.url, res.status, res.headers.get("content-type"), await res.text()];
    };
    expect(await answer("worker")).toEqual(["", 200, "text/javascript", "boot()"]);
    expect(await answer("script")).toEqual([stored, 200, "text/javascript", "boot()"]);
  });

  it("pre-caches /train, its HTML/flight/dynamic chunks, and /shop with its chunks, and skips redirected /train", async () => {
    let online = true;
    const trainHtml = '<html><script src="/_next/static/chunks/train-page.js"></script>'
      + '<script>self.__next_f.push([1,"\\"/_next/static/chunks/train-area.js\\""])</script></html>';
    const routes: Record<string, string> = {
      "/": '<html><script src="/_next/static/chunks/app-root.js"></script></html>',
      "/train": trainHtml,
      "/_next/static/chunks/app-root.js": "// root",
      "/_next/static/chunks/train-page.js": "// train page",
      "/_next/static/chunks/train-area.js": 'const chunks=["static/chunks/account-training-abc.js","/_next/static/chunks/sessions-client-def.js"];',
      "/_next/static/chunks/account-training-abc.js": "// AccountTraining",
      "/_next/static/chunks/sessions-client-def.js": "// sessions-client",
    };
    routes["/shop"] = '<html><script src="/_next/static/chunks/shop-page.js"></script></html>'; routes["/_next/static/chunks/shop-page.js"] = "// shop page";
    const { listeners, store } = loadSw({ fetch: async (req) => {
      if (!online) throw new TypeError("Failed to fetch");
      const p = new URL(typeof req === "string" ? req : req.url, ORIGIN).pathname;
      return p in routes ? new Response(routes[p]) : new Response("missing", { status: 404 });
    } });
    await runEvent(listeners, "install");
    for (const k of ["/train", "/_next/static/chunks/train-page.js", "/_next/static/chunks/train-area.js",
      "/_next/static/chunks/account-training-abc.js", "/_next/static/chunks/sessions-client-def.js"]) expect(store.has(k)).toBe(true);
    online = false;
    expect(await (await dispatchFetch(listeners, `${ORIGIN}/train`, "navigate")).text()).toBe(trainHtml);
    expect(await (await dispatchFetch(listeners, `${ORIGIN}/_next/static/chunks/account-training-abc.js`)).text()).toBe("// AccountTraining");
    expect(await (await dispatchFetch(listeners, `${ORIGIN}/shop`, "navigate")).text()).toBe(routes["/shop"]);
    expect(await (await dispatchFetch(listeners, `${ORIGIN}/_next/static/chunks/shop-page.js`)).text()).toBe("// shop page");
    expect(await (await dispatchFetch(listeners, `${ORIGIN}/_next/static/chunks/sessions-client-def.js`)).text()).toBe("// sessions-client");

    const redir = loadSw({ fetch: async (req) => {
      const p = new URL(typeof req === "string" ? req : req.url, ORIGIN).pathname;
      return p === "/train" ? redirectRes() : new Response("<html>root</html>");
    } });
    await runEvent(redir.listeners, "install");
    expect([redir.store.has("/"), redir.store.has("/train")]).toEqual([true, false]);
  });

  it("leaves the script for browsers without modules off the phone, also when it cannot be had", async () => {
    let asked: string[] = [];
    // As Next 16.5 writes it: one line, the file for old browsers first.
    const html = '<script src="/_next/static/chunks/old.js" noModule="" nonce="n"></script><script src="/_next/static/chunks/app.js" nonce="n" async=""></script>';
    const { listeners, store } = loadSw({ fetch: async (req) => {
      const p = new URL(typeof req === "string" ? req : req.url, ORIGIN).pathname;
      asked = [...asked, p];
      return p.endsWith("old.js") ? new Response("missing", { status: 404 }) : new Response(p.startsWith("/_next/") ? "// app" : html);
    } });
    await runEvent(listeners, "install");
    expect(asked).not.toContain("/_next/static/chunks/old.js");
    expect(store.has("/_next/static/chunks/app.js")).toBe(true);
    expect(await store.get("/")?.text()).toBe(html);
  });

  it("caches /training-art/ and /jados/ SVGs cache-first", async () => {
    let fetches = 0;
    const { listeners } = loadSw({ fetch: async () => (++fetches, new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } })) });
    for (const [p, expected] of [["/training-art/goblet-squat.svg", 1], ["/training-art/goblet-squat.svg", 1],
      ["/jados/symbols.svg", 2], ["/jados/symbols.svg", 2]] as const) {
      expect((await dispatchFetch(listeners, `${ORIGIN}${p}`)).status).toBe(200);
      expect(fetches).toBe(expected);
    }
  });

  it("leaves movement clips to the browser and keeps their photos cache-first", async () => {
    let fetches = 0;
    const { listeners } = loadSw({ fetch: async () => (++fetches, new Response("x", { headers: { "Content-Type": "image/jpeg" } })) });
    let taken = false;
    (listeners.fetch as (e: unknown) => void)({
      request: { url: `${ORIGIN}/training-clips/goblet-squat-v1.mp4`, method: "GET", mode: "no-cors", headers: new Headers() },
      respondWith: () => { taken = true; }, waitUntil: () => undefined });
    expect([taken, fetches]).toEqual([false, 0]);
    for (let i = 0; i < 2; i++) await dispatchFetch(listeners, `${ORIGIN}/training-clips/goblet-squat-v1.jpg`);
    expect(fetches).toBe(1);
  });

  it("keeps a workout mix after its first play", async () => {
    let fetches = 0;
    const { listeners } = loadSw({ fetch: async () => (++fetches, new Response("x", { headers: { "Content-Type": "audio/mp4" } })) });
    for (let i = 0; i < 2; i++) expect((await dispatchFetch(listeners, `${ORIGIN}/training-music/drive-v1.m4a`)).status).toBe(200);
    expect(fetches).toBe(1);
  });
  it("keeps each barcode decoder version, and hands the older copy to 3.1.6 only", async () => {
    const [v316, v319, older] = ["/zxing/3.1.6/zxing_reader.wasm", "/zxing/3.1.9/zxing_reader.wasm", "/zxing/zxing_reader.wasm"];
    let fetches = 0;
    const online = loadSw({ fetch: async () => (++fetches, new Response("wasm")) });
    for (let i = 0; i < 2; i++) expect(await (await dispatchFetch(online.listeners, `${ORIGIN}${v319}`)).text()).toBe("wasm");
    expect([fetches, online.put]).toEqual([1, [v319]]);

    let up = true;
    const phone = loadSw({ cached: { [older]: "3.1.6" }, fetch: async () => { if (!up) throw new TypeError("Failed to fetch"); return new Response("<html></html>"); } });
    await runEvent(phone.listeners, "install"); up = false;
    expect(await (await dispatchFetch(phone.listeners, `${ORIGIN}${v316}`)).text()).toBe("3.1.6");
    await expect(dispatchFetch(phone.listeners, `${ORIGIN}${v319}`)).rejects.toThrow("Failed to fetch");
    const never = loadSw({ fetch: async () => new Response("<html></html>") });
    await runEvent(never.listeners, "install"); expect(never.store.has(v316)).toBe(false);
  });
  it("stays alive until the copy is stored, and a full phone does not break the answer", async () => {
    const kept: Promise<unknown>[] = []; const { listeners, put } = loadSw({ fetch: async () => new Response("x") });
    await dispatchFetch(listeners, `${ORIGIN}/training-music/calm-v1.m4a`, "same-origin", kept); expect(kept).toHaveLength(1);
    await kept[0]; expect(put).toEqual(["/training-music/calm-v1.m4a"]);
    const full = loadSw({ fetch: async () => new Response("x"), full: true }); kept.length = 0;
    expect(await (await dispatchFetch(full.listeners, `${ORIGIN}/training-music/calm-v1.m4a`, "same-origin", kept)).text()).toBe("x");
    await expect(kept[0]).resolves.toBeUndefined();
  });
});

describe("SW shell install and escaped flight URLs", () => {
  const HTML = '<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/css/app.css"/>'
    + '<script src="/_next/static/chunks/webpack-1a2b.js"></script></head><body>'
    + '<script>self.__next_f.push([1,"2:I[\\"(app)\\",[\\"/_next/static/chunks/webpack-1a2b.js\\",'
    + '\\"/_next/static/chunks/lazy-9f8e.js\\"],\\"default\\"]\\n"])</script></body></html>';
  const ASSETS = ["/_next/static/css/app.css", "/_next/static/chunks/webpack-1a2b.js", "/_next/static/chunks/lazy-9f8e.js"];

  it("caches escaped flight chunks without bogus backslash URLs, and tolerates missing icons", async () => {
    const requested: string[] = [];
    const ok = loadSw({ fetch: async (req) => {
      const url = (typeof req === "string" ? req : req.url).replace(/\\/g, "/");
      requested.push(url);
      if (url === "/") return new Response(HTML);
      if (url.endsWith(".png")) throw new TypeError("Failed to fetch");
      return ASSETS.includes(url) ? new Response("x") : new Response("missing", { status: url.endsWith("/") ? 308 : 404 });
    } });
    await expect(runEvent(ok.listeners, "install")).resolves.toBeDefined();
    expect(requested.filter((u) => u.includes("/_next/static/")).sort()).toEqual([...ASSETS].sort());
    expect(requested.some((u) => u.endsWith(".js/") || u.includes("\\"))).toBe(false);
    for (const u of ["/", ...ASSETS]) expect(ok.put).toContain(u);
  });

  it.each([
    ["root throws", (u: string) => (u === "/" ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(new Response("ok")))],
    ["root 500", (u: string) => Promise.resolve(new Response("", { status: u === "/" ? 500 : 200 }))],
    ["root redirected", (u: string) => Promise.resolve(u === "/" ? redirectRes() : new Response(ASSETS.includes(u) ? "x" : "ok"))],
    ["missing chunk", (u: string) => Promise.resolve(u === "/" ? new Response(HTML) : u.includes("lazy") ? new Response("", { status: 404 }) : new Response("x"))],
  ])("fails install on %s and leaves '/' uncached", async (_label, fetch) => {
    const sw = loadSw({ fetch: (req) => fetch(typeof req === "string" ? req : req.url) });
    await expect(runEvent(sw.listeners, "install")).rejects.toBeTruthy();
    expect(sw.put).not.toContain("/");
  });

  it("picks departure reloadTarget based on cache availability", async () => {
    const cached = (urls: string[]) => async (u: string) => (urls.includes(new URL(u, ORIGIN).pathname) ? new Response("") : undefined);
    expect(await reloadTarget(`${ORIGIN}/foods`, cached(["/", "/foods"]))).toBe(`${ORIGIN}/foods`);
    expect(await reloadTarget(`${ORIGIN}/settings`, cached(["/"]))).toBe("/");
    expect(await reloadTarget(`${ORIGIN}/settings`, async () => { throw new Error("x"); })).toBe("/");
    expect(await reloadTarget(`${ORIGIN}/settings`, null)).toBe(`${ORIGIN}/settings`);
  });
});

describe("SW and an address with a coach's code", () => {
  const TOKEN = "A".repeat(43), INVITE = `/train?coach=${TOKEN}`, SIGN_IN = `/sign-in?next=${encodeURIComponent(INVITE)}`;
  const settled = () => new Promise((r) => setTimeout(r, 0));

  it.each([[INVITE, "navigate"], [`/train?day=2&coach=${TOKEN}`, "navigate"], [SIGN_IN, "navigate"], [`${INVITE}&_rsc=abc12`, "cors"]])(
    "answers %s from the network and keeps no copy", async (address, mode) => {
      const { listeners, store } = loadSw({ fetch: async () => new Response("<page>") });
      expect(await (await dispatchFetch(listeners, ORIGIN + address, mode)).text()).toBe("<page>"); await settled(); expect([...store.keys()]).toEqual([]);
    });
  it.each([["/train?day=2", "navigate"], ["/sign-in?next=%2Ftrain", "navigate"], ["/train?_rsc=abc12", "cors"], ["/foods?q=coach", "navigate"]])(
    "still keeps %s", async (address, mode) => {
      const { listeners, store } = loadSw({ fetch: async () => new Response("<page>") });
      await dispatchFetch(listeners, ORIGIN + address, mode); await settled(); expect([...store.keys()]).toEqual([address]);
    });
  it("answers offline with the page itself, never with a copy that an older worker kept for the whole address", async () => {
    const { listeners } = loadSw({ cached: { "/": "<shell>", "/train": "<train>", "/train?day=2": "<day 2>", [INVITE]: "<old>", [`${INVITE}&day=2`]: "<old>", [SIGN_IN]: "<old>", [`${INVITE}&_rsc=a`]: "<old>" } });
    const answer = async (address: string, mode = "navigate") => (await dispatchFetch(listeners, ORIGIN + address, mode)).text();
    expect([await answer(INVITE), await answer(`${INVITE}&day=2`), await answer(SIGN_IN), await answer(`${INVITE}&_rsc=a`, "cors")])
      .toEqual(["<train>", "<day 2>", "<shell>", ""]);
  });
  it("removes the copies an older worker kept for it once it is active, and no other", async () => {
    const others = ["/", "/train", "/train?day=2", "/zxing/3.1.6/zxing_reader.wasm", "/_next/static/chunks/a.js"];
    const { listeners, store, deleted } = loadSw({ cached: Object.fromEntries([...others, INVITE, SIGN_IN, `${INVITE}&_rsc=a`].map((k) => [k, "x"])), cacheKeys: ["hf-shell-v7"] });
    await runEvent(listeners, "activate"); expect([[...store.keys()], deleted]).toEqual([others, []]);
  });
  it("follows the same rule as the app", () => {
    const { rule } = loadSw(), app = fs.readFileSync(path.resolve(__dirname, "../../lib/training/limits.ts"), "utf8");
    const pattern = (source: string) => /const INVITE = (.+);/.exec(source)![1];
    expect(pattern(SW_SOURCE)).toBe(pattern(app));
    for (const address of [INVITE, SIGN_IN, `/train?a=1&coach=${TOKEN}&b=2#c`, `${SIGN_IN}%26a%3D1`, "/train?a=1"]) expect(rule(address)).toBe(withoutInvite(address));
  });
});

describe("SW shows the reminders that a person asked for", () => {
  const ID = "11111111-1111-4111-8111-111111111111", PAGE = `${ORIGIN}/settings/reminders`;
  const send = async (listeners: Record<string, Handler>, text: string | null) => { let done: Promise<unknown> = Promise.resolve(); listeners.push({ data: text === null ? null : { json: () => JSON.parse(text) }, waitUntil: (p: Promise<unknown>) => { done = p; } }); await done; };
  it("shows what the server sent, and something also when it cannot be read", async () => {
    const { listeners, self } = loadSw(), shown = self.registration.showNotification as ReturnType<typeof vi.fn>;
    await send(listeners, JSON.stringify({ id: ID, body: "Your reminder for 5:00 pm. Tap to read it." }));
    expect(shown.mock.lastCall).toEqual(["JADOS", { body: "Your reminder for 5:00 pm. Tap to read it.", icon: "/icon-192.png", tag: `reminder-${ID}`, renotify: true, data: { id: ID } }]);
    for (const odd of [null, "", "{", "null", "[]", JSON.stringify({ id: `${ID}/../x`, body: 5 })]) { await send(listeners, odd); expect(shown.mock.lastCall, String(odd)).toMatchObject(["JADOS", { body: "You have a reminder. Tap to read it.", data: { id: "" } }]); }
    expect(shown).toHaveBeenCalledTimes(7);
  });
  it("opens the page of the reminder after a tap, and leaves every other page as it is", async () => {
    const tap = async (listeners: Record<string, Handler>, data: unknown) => { let done: Promise<unknown> = Promise.resolve(); const close = vi.fn(); listeners.notificationclick({ notification: { close, data }, waitUntil: (p: Promise<unknown>) => { done = p; } }); await done; expect(close).toHaveBeenCalled(); };
    const other = win("a", `${ORIGIN}/`), there = { ...win("b", `${PAGE}#${ID}`), focus: vi.fn(async () => undefined) };
    const first = loadSw({ windows: [other] }); await tap(first.listeners, { id: ID }); expect(first.clients.openWindow.mock.calls).toEqual([[`${PAGE}#${ID}`]]); expect(other.navigate).not.toHaveBeenCalled(); expect(other.postMessage).not.toHaveBeenCalled();
    const second = loadSw({ windows: [other, there] }); await tap(second.listeners, { id: ID }); expect(there.focus).toHaveBeenCalledTimes(1); expect(second.clients.openWindow).not.toHaveBeenCalled();
    const third = loadSw(); await tap(third.listeners, { id: "" }); await tap(third.listeners, undefined); expect(third.clients.openWindow.mock.calls).toEqual([[PAGE], [PAGE]]);
  });
  it("says that it knows reminders, so an older one that says nothing is found out", () => {
    const { listeners, self } = loadSw(), port = { postMessage: vi.fn() }; listeners.message({ data: { type: "REMINDERS" }, ports: [port] }); listeners.message({ data: { type: "REMINDERS" }, ports: [] });
    expect(port.postMessage.mock.calls).toEqual([["yes"]]); expect(self.skipWaiting).not.toHaveBeenCalled();
  });
});

describe("SW v3 never drives open tabs", () => {
  it("activates without claiming or messaging windows and deletes only old caches", async () => {
    const a = win("a", `${ORIGIN}/`), b = win("b", `${ORIGIN}/foods`);
    const { listeners, clients, deleted } = loadSw({ cacheKeys: ["hf-shell-v6", "hf-shell-v7"], windows: [a, b] });
    await runEvent(listeners, "activate");
    expect(deleted).toEqual(["hf-shell-v6"]);
    expect(clients.claim).not.toHaveBeenCalled();
    for (const w of [a, b]) { expect(w.navigate).not.toHaveBeenCalled(); expect(w.postMessage).not.toHaveBeenCalled(); }
  });

  it("waits on install and skips waiting only on explicit SKIP_WAITING message", async () => {
    const a = win("a", `${ORIGIN}/`);
    const { listeners, self, clients } = loadSw({ windows: [a] });
    await runEvent(listeners, "install").catch(() => undefined);
    expect(self.skipWaiting).not.toHaveBeenCalled();
    for (const data of [undefined, null, "SKIP_WAITING", { type: "RELOAD" }, { kind: "SKIP_WAITING" }]) listeners.message({ data });
    expect(self.skipWaiting).not.toHaveBeenCalled();
    listeners.message({ data: { type: "SKIP_WAITING" } });
    expect(self.skipWaiting).toHaveBeenCalledTimes(1);
    expect(clients.claim).not.toHaveBeenCalled();
    expect(clients.matchAll).not.toHaveBeenCalled();
    expect(a.navigate).not.toHaveBeenCalled();
    expect(a.postMessage).not.toHaveBeenCalled();
  });
});
