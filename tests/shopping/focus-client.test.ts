// @vitest-environment jsdom
/** Phase 18 W11 (D7) & W024: ticket-ordered focus-client updates and immediate pantry focus refresh. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountHandle, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { confirmPantryForLine, removePantryItem } from "@/lib/shopping-client";
import { forgetShoppingFocus, heldShoppingFocus, holdShoppingFocus, refreshShoppingFocus, writeShoppingFocus }
  from "@/lib/shopping/focus-client";
import { confirmPantryPhoto } from "@/lib/shopping/pantry-photo-client";
import type { ShoppingLine } from "@/lib/shopping/types";
import { TEST_USER } from "@/tests/helpers/account";
import { pantryRow } from "./_s2_plan";
let handle: AccountHandle;
const ON = { until: "2099-01-01T00:00:00.000Z", keys: [] };
const OFF = { until: null, keys: [] };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const def = () => {
  let resolve!: (v: Response) => void, reject!: (e: unknown) => void;
  const promise = new Promise<Response>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve: (body: unknown) => resolve(json(body)), reject };
};
const defs = (n: number) => Array.from({ length: n }, def);
const queue = (...answers: Array<Response | Promise<Response>>) => vi.stubGlobal("fetch", vi.fn(() => {
  const next = answers.shift();
  if (!next) throw new Error("no more mock fetch responses queued");
  return Promise.resolve(next);
}));
const flush = async () => { for (let i = 0; i < 2; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const until = () => heldShoppingFocus(TEST_USER)?.until ?? null;
beforeEach(() => { unbindAccount(); handle = bindAccount(TEST_USER); forgetShoppingFocus(); });
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); forgetShoppingFocus(); });
describe("focus-client ticket ordering and W024 pantry refresh", () => {
  it("never resurrects old focus after a failed refresh or out-of-order GETs", async () => {
    holdShoppingFocus(TEST_USER, ON);
    const [getFail] = defs(1);
    queue(json({ actionId: "a1", until: null, previous: ON.until }), getFail.promise);
    expect([(await writeShoppingFocus(handle, false)).until, until()]).toEqual([null, null]);
    getFail.reject(new Error("network down"));
    await flush();
    expect(until()).toBeNull();
    const [d1, d2] = defs(2);
    queue(d1.promise, d2.promise);
    const [r1, r2] = [refreshShoppingFocus(handle, true), refreshShoppingFocus(handle, true)];
    d2.resolve({ until: "2026-11-01T00:00:00.000Z", keys: [{ key: "rice", from: "2026-10-07", to: "2026-10-07" }] });
    await r2;
    const after2 = until();
    d1.resolve(ON);
    await r1;
    expect([after2, until()]).toEqual(["2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z"]);
  });

  it("keeps writes and concurrent reads in ticket order across all interleavings", async () => {
    const [aPost, bPost, bRef, aRef] = defs(4);
    queue(aPost.promise, bPost.promise, bRef.promise, aRef.promise);
    const [wA, wB] = [writeShoppingFocus(handle, true), writeShoppingFocus(handle, false)];
    bPost.resolve({ actionId: "b1", until: null, previous: null });
    await wB;
    const afterB = until();
    aPost.resolve({ actionId: "a1", until: ON.until, previous: null });
    await wA;
    const afterA = until();
    bRef.resolve(OFF); aRef.resolve(OFF); await flush();
    expect([afterB, afterA, until()]).toEqual([null, null, null]);
    const [staleGet, post, postRef] = defs(3);
    queue(staleGet.promise, post.promise, postRef.promise);
    const [rd, wr] = [refreshShoppingFocus(handle, true), writeShoppingFocus(handle, false)];
    post.resolve({ actionId: "w1", until: null, previous: ON.until }); await wr;
    const afterWr = until();
    staleGet.resolve(ON); await rd;
    const afterStale = until();
    postRef.resolve(OFF); await flush();
    expect([afterWr, afterStale, until()]).toEqual([null, null, null]);
    const [stale2, ref2] = defs(2);
    queue(stale2.promise, json({ actionId: "a2", until: null, previous: ON.until }), ref2.promise);
    const inFlight = refreshShoppingFocus(handle, true);
    const ans = (await writeShoppingFocus(handle, false)).until;
    const afterAns = until();
    stale2.resolve(ON); await inFlight;
    const afterStale2 = until();
    ref2.resolve(OFF); await flush();
    expect([ans, afterAns, afterStale2, until()]).toEqual([null, null, null, null]);
    const [p3, g3, r3] = defs(3);
    queue(p3.promise, g3.promise, r3.promise);
    const [w3, rd3] = [writeShoppingFocus(handle, true), refreshShoppingFocus(handle, true)];
    g3.resolve({ until: "2026-12-01T00:00:00.000Z", keys: [] }); await rd3;
    const afterRd3 = until();
    p3.resolve({ actionId: "w2", until: ON.until, previous: null }); await w3;
    const afterW3 = until();
    r3.resolve(ON); await flush();
    expect([afterRd3, afterW3, until()]).toEqual(["2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z", ON.until]);
  });
  const item = pantryRow("rice", { id: "p1", userId: TEST_USER, confirmedGrams: 200,
    confirmedAt: "2026-10-05T12:00:00Z", revision: 2 });
  it.each([
    ["set to 0 g", () => confirmPantryForLine({ name: "rice", identity: item.identity } as ShoppingLine, 0, [item])],
    ["removed", () => removePantryItem(item)],
    ["photo confirmed", () => confirmPantryPhoto(accountHandle(), "req-1", [{ name: "rice", grams: null }])],
  ])("re-reads focus after a pantry row is %s", async (_label, act) => {
    const send = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/shopping/focus")) return json({ until: null, active: false, keys: [] });
      if (url === "/api/shopping/pantry") return json(!init?.method || init.method === "GET"
        ? { items: [item] } : { item: { ...item, confirmedGrams: 0, revision: 3 } });
      if (url.startsWith("/api/shopping/pantry/")) return json({ deleted: true });
      if (url === "/api/pantry/photo/confirm") return json({ items: [], failed: [] });
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", send);
    await act();
    await vi.waitFor(() => expect(send.mock.calls.filter(([u]) => String(u).startsWith("/api/shopping/focus"))).toHaveLength(1));
  });
});
