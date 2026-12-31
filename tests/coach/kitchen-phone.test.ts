// @vitest-environment jsdom
/** "Put 2 lb of chicken in my kitchen, the milk is gone": what the phone writes, and what Undo gives back. The kitchen is one in memory behind the real route's reading. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyKitchenChange, undoKitchenChange } from "@/lib/coach/apply-kitchen";
import * as online from "@/lib/coach/apply-online";
import { SHOPPING_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { SHOPPING_CHANGED } from "@/lib/shopping/changed";
import { readStock } from "@/lib/shopping/kitchen-typed";
import type { PantryItem } from "@/lib/shopping/types";
import { pantryDraft } from "@/lib/shopping/validation";
import { weekKey } from "@/lib/shopping/week/foods";
import { TEST_USER } from "@/tests/helpers/account";
import { jsonRes } from "./_w4c1_helpers";
import { withWebLocks } from "./fixtures/web-locks";

const idOf = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`, MILK = idOf(1), RICE = idOf(2), EGGS = idOf(3);
const identity = (name: string) => ({ foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased" as const, variantKey: name.toLowerCase() });
const mk = (id: string, name: string, confirmedGrams: number | null, over: Partial<PantryItem> = {}): PantryItem => ({ id, userId: "u", name, identity: identity(name), confirmedGrams, confirmedAt: "2026-10-01T00:00:00Z", revision: 1, source: "manual", ...over });
type Call = { method: string; url: string };
const server = { enabled: true, rows: [] as PantryItem[], calls: [] as Call[], made: new Map<string, string>(), lose: (_c: Call): boolean => false, before: (_c: Call): void => undefined };
const live = (name: string) => server.rows.find((r) => r.name === name);
const writes = () => server.calls.filter((c) => c.method !== "GET").map((c) => c.method);
let made = 0;
function put(draft: Pick<PantryItem, "name" | "identity" | "confirmedGrams"> & { id?: string }, expected: number | null, requestId: string): PantryItem | null {
  if (!draft.id) {
    const had = server.rows.find((r) => r.id === server.made.get(requestId)); if (had) return had;
    const row = mk(idOf(10 + (made += 1)), draft.name, draft.confirmedGrams, { identity: draft.identity }); server.made.set(requestId, row.id); server.rows = [...server.rows, row]; return row;
  }
  const at = server.rows.findIndex((r) => r.id === draft.id); if (server.rows[at]?.revision !== expected) return null;
  return server.rows[at] = { ...server.rows[at], name: draft.name, identity: draft.identity, confirmedGrams: draft.confirmedGrams, revision: server.rows[at].revision + 1 };
}
function answer(call: Call, body: Record<string, unknown>): Response {
  const stale = () => jsonRes({ error: "stale_revision" }, 409);
  if (call.url === "/api/recipes/access") return jsonRes({ enabled: server.enabled });
  if (call.method === "GET") return jsonRes({ items: server.rows });
  if (call.method === "PUT") { const row = put(pantryDraft.parse(body.item) as never, body.expectedRevision as number | null, body.requestId as string); return row ? jsonRes({ item: row }) : stale(); }
  if (call.method === "POST") {
    const { foods, refused } = readStock(body.typed as string[]);
    const items = foods.map((food, i) => { const held = server.rows.find((r) => weekKey(r.name) === weekKey(food.name)), row = held?.bought ? undefined : held; if (held?.bought) server.rows = server.rows.filter((r) => r !== held); return put(row ? { ...row, confirmedGrams: food.grams ?? (food.open ? null : row.confirmedGrams) } : { name: food.name, identity: identity(food.name), confirmedGrams: food.grams }, row?.revision ?? null, `${body.requestId as string}:${i}`)!; });
    return jsonRes({ items, failed: refused });
  }
  const id = call.url.split("/").pop()!, row = server.rows.find((r) => r.id === id); if (!row || (row.bought ? null : row.revision) !== body.expectedRevision) return stale();
  server.rows = server.rows.filter((r) => r.id !== id); return jsonRes({ deleted: true });
}

type Kitchen = Extract<CoachAction, { kind: "change_kitchen" }>;
const act = (typed: string[], gone: [id: string, name: string][] = []) => ({ kind: "change_kitchen", typed, have: readStock(typed).foods.map(({ name, grams }) => ({ name, grams })), gone: gone.map(([itemId, name]) => ({ itemId, name })), actionId: "a1", flagged: [] }) as unknown as Kitchen;
const ctx = { tz: "America/Denver", now: new Date("2026-10-02T12:00:00Z") };
const apply = (...a: Parameters<typeof act>) => applyKitchenChange(act(...a), ctx);
const done = async (...a: Parameters<typeof act>) => { const out = await apply(...a); if (out.status !== "applied") throw new Error(JSON.stringify(out)); return out; };
const undo = (out: Awaited<ReturnType<typeof done>>, run = undoKitchenChange) => run(out.token as Parameters<typeof undoKitchenChange>[0]);
const START = () => [mk(MILK, "Whole milk", 900), mk(RICE, "Rice", 1000), mk(EGGS, "Egg, whole, large", null)];

beforeEach(() => {
  localStorage.clear(); unbindAccount(); bindAccount(TEST_USER); withWebLocks(); made = 0;
  Object.assign(server, { enabled: true, rows: START(), calls: [], made: new Map(), lose: () => false, before: () => undefined });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.startsWith("/api/shopping/focus")) return jsonRes({ until: null });
    const call = { url, method: init.method ?? "GET" }; server.calls = [...server.calls, call]; server.before(call);
    const response = answer(call, init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {});
    if (server.lose(call)) throw new TypeError("Failed to fetch");
    return response;
  }));
});
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });
const plain = () => server.rows.map((r) => [r.name, r.confirmedGrams]).sort();

describe("a change to the kitchen", () => {
  it("puts foods in, writes a new amount and takes one out, and Undo gives all of it back", async () => {
    const was = plain(), out = await done(["2 lb chicken breast", "500 g rice"], [[MILK, "Whole milk"]]);
    expect(out.notices).toBeUndefined(); expect(plain()).toEqual([["Chicken breast", 907.2], ["Egg, whole, large", null], ["Rice", 500]]);
    expect(await undo(out)).toBeUndefined(); expect(plain()).toEqual(was); await undo(out); expect(plain(), "twice").toEqual(was);
  });
  it("takes out and changes a food that only a ticked line knows, and Undo gives it back", async () => {
    server.rows = [mk(MILK, "Whole milk", 900, { bought: true, revision: 4 }), mk(RICE, "Rice", 1000, { bought: true, revision: 2 }), mk(EGGS, "Egg, whole, large", 600, { unsure: true })];
    const out = await done(["500 g rice"], [[MILK, "Whole milk"], [EGGS, "Egg, whole, large"]]); expect(out.notices).toBeUndefined(); expect(plain()).toEqual([["Rice", 500]]);
    // Of the eggs nobody knew how many were left.
    expect(await undo(out)).toBeUndefined(); expect(plain()).toEqual([["Egg, whole, large", null], ["Rice", 1000], ["Whole milk", 900]]);
  });
  it("tells an open Shop page to read it again", async () => {
    const heard = vi.fn(); window.addEventListener(SHOPPING_CHANGED, heard);
    const out = await online.applyKitchenChange(act(["oats"]), ctx); expect(heard).toHaveBeenCalledTimes(1);
    await undo(out as Awaited<ReturnType<typeof done>>, online.undoKitchenChange); expect(heard).toHaveBeenCalledTimes(2); window.removeEventListener(SHOPPING_CHANGED, heard);
  });
  it("the same food out and in is one food, and Undo brings the old one back", async () => {
    const was = plain(), out = await done(["200 g rice"], [[RICE, "Rice"]]); expect(server.rows.filter((r) => r.name === "Rice")).toMatchObject([{ confirmedGrams: 200 }]);
    await undo(out); expect(plain()).toEqual(was);
  });
});
describe("a change that does not go through", () => {
  it("says so when Shopping is off, without a signal, and when the kitchen does not load", async () => {
    server.enabled = false; expect(await apply(["oats"])).toEqual({ status: "failed", reason: SHOPPING_UNAVAILABLE_REASON });
    server.enabled = true; localStorage.clear(); unbindAccount(); bindAccount(TEST_USER);
    const line = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false); expect(await apply(["oats"])).toMatchObject({ status: "failed", reason: expect.stringContaining("offline") }); line.mockRestore();
    server.lose = (c) => c.method === "GET" && c.url === "/api/shopping/pantry"; expect(await apply(["oats"])).toMatchObject({ status: "failed", reason: expect.stringContaining("did not load") }); expect(writes()).toEqual([]);
  });
  it("leaves a food alone that is gone or has another name by now", async () => {
    server.rows = [mk(MILK, "Oat milk", 900)];
    expect(await apply([], [[MILK, "Whole milk"], [RICE, "Rice"]])).toEqual({ status: "failed", reason: "Whole milk and Rice are not in your kitchen any more." }); expect(writes()).toEqual([]);
    expect(await done(["oats"], [[RICE, "Rice"]])).toMatchObject({ notices: ["Rice is not in your kitchen any more."], token: { put: [{ name: "Oats" }], gone: [] } });
  });
  it("counts what the kitchen has when the answer got lost", async () => {
    server.lose = (c) => c.method === "POST" || c.method === "DELETE"; const was = plain();
    const out = await done(["2 lb chicken breast"], [[MILK, "Whole milk"]]); expect(out.notices).toBeUndefined();
    server.lose = () => false; await undo(out); expect(plain()).toEqual(was);
  });
  it("sends it once more, and takes no other phone's food for its own", async () => {
    const was = plain(); let posts = 0;
    server.before = (c) => { if (c.method === "POST" && (posts += 1) === 1) { server.rows = [...server.rows, mk(idOf(77), "Butter", 200)]; throw new TypeError("Failed to fetch"); } };
    const out = await done(["oats", "1 kg flour"]); expect(out.notices).toBeUndefined(); expect([live("Oats"), live("Flour"), live("Butter")].every(Boolean)).toBe(true);
    await undo(out); expect(plain()).toEqual([...was, ["Butter", 200]].sort());
  });
  it("names each food that the kitchen does not have when no answer came", async () => {
    server.before = (c) => { if (c.method === "POST") { if (!live("Oats")) server.rows = [...server.rows, mk(idOf(78), "Oats", null), mk(idOf(77), "Butter", 200)]; throw new TypeError("Failed to fetch"); } };
    const out = await done(["oats", "1 kg flour"]); expect(out.notices).toEqual(["Flour did not save. Look at your kitchen, and try again."]);
    server.before = () => undefined; await undo(out); expect([live("Oats"), live("Butter")?.confirmedGrams]).toEqual([undefined, 200]);
  });
  it("a second try after the app was closed changes nothing, says so, and has no Undo that lies", async () => {
    const all = act(["2 lb chicken breast"], [[MILK, "Whole milk"]]), milk = act([], [[MILK, "Whole milk"]]);
    await applyKitchenChange(all, ctx); const was = plain();
    for (const action of [all, milk]) { const out = await applyKitchenChange(action, { ...ctx, again: true }); expect(out).toMatchObject({ status: "applied" }); expect(out).not.toHaveProperty("token"); }
    expect(plain()).toEqual(was);
  });
  it("names what did not save", async () => {
    server.before = (c) => { if (c.method === "POST") throw new TypeError("Failed to fetch"); };
    expect(await apply(["oats"])).toEqual({ status: "failed", reason: "Oats did not save. Look at your kitchen, and try again." });
    expect(await done(["oats"], [[MILK, "Whole milk"]])).toMatchObject({ notices: ["Oats did not save. Look at your kitchen, and try again."], token: { put: [], gone: [{ stock: { name: "Whole milk" } }] } });
  });
  it("writes nothing for another account", async () => {
    server.before = (c) => { if (c.method === "GET" && c.url === "/api/shopping/pantry") { unbindAccount(); bindAccount("99999999-9999-4999-8999-999999999999"); } };
    await expect(apply(["oats"])).rejects.toThrow(AccountChanged); expect(writes()).toEqual([]);
  });
});
describe("Undo", () => {
  it("leaves a food alone that changed since", async () => {
    const out = await done(["500 g rice", "oats"]); server.rows = server.rows.map((r) => (r.name === "Rice" ? { ...r, confirmedGrams: 300, revision: 9 } : r));
    expect(await undo(out)).toEqual({ note: "Rice changed since, so Undo left it alone." }); expect(live("Rice")).toMatchObject({ confirmedGrams: 300 }); expect(live("Oats")).toBeUndefined();
    await expect(undo({ ...out, token: { ...out.token, put: (out.token as { put: object[] }).put.slice(0, 1) } } as never)).rejects.toThrow("Rice changed since, so Undo left it alone.");
  });
  it("does not write a food again that they put back themselves", async () => {
    const out = await done([], [[MILK, "Whole milk"]]); server.rows = [...server.rows, mk("own", "whole milk", 100)];
    expect(await undo(out)).toEqual({ note: "Whole milk is in your kitchen again already." }); expect(server.rows.filter((r) => /milk/i.test(r.name))).toHaveLength(1);
  });
  it("knows one food by both of its names", async () => {
    const eggs = await done([], [[EGGS, "Egg, whole, large"]]); await done(["600 g eggs"]);
    expect(await undo(eggs)).toEqual({ note: "Egg, whole, large is in your kitchen again already." }); expect(server.rows.filter((r) => /egg/i.test(r.name))).toHaveLength(1);
  });
  it("ends also when they changed the new amount", async () => {
    const rice = await done(["200 g rice"], [[RICE, "Rice"]]); server.rows = server.rows.map((r) => (r.name === "Rice" ? { ...r, confirmedGrams: 150, revision: 9 } : r));
    expect(await undo(rice)).toEqual({ note: "Rice changed since, so Undo left it alone. Rice is in your kitchen again already." }); expect(server.rows.filter((r) => r.name === "Rice")).toMatchObject([{ confirmedGrams: 150 }]);
  });
  it("says what did not go back, and a second one finishes it", async () => {
    const was = plain(), out = await done(["oats"], [[MILK, "Whole milk"]]); server.lose = (c) => c.method === "PUT";
    await expect(undo(out)).rejects.toThrow("Whole milk did not go back. Try Undo again."); server.lose = () => false; await undo(out); expect(plain()).toEqual(was);
  });
});
