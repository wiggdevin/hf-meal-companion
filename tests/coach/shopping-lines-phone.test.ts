// @vitest-environment jsdom
/** "Got the milk, take the bread off the list": what the phone writes, and what Undo gives back. The list is one in memory behind the real routes' schemas. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import type { LineChange } from "@/lib/coach/actions/change-shopping-list";
import { SHOPPING_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping";
import { applyShoppingChange, undoShoppingChange } from "@/lib/coach/apply-shopping-lines";
import * as online from "@/lib/coach/apply-online";
import { AccountChanged, accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { SHOPPING_CHANGED } from "@/lib/shopping/changed";
import { holdTick, waitingTicks } from "@/lib/shopping/offline/ticks";
import { lineDraft, linePatch, purchaseWindowPatch } from "@/lib/shopping/validation";
import type { ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { TEST_USER } from "@/tests/helpers/account";
import { jsonRes } from "./_w4c1_helpers";
import { withWebLocks } from "./fixtures/web-locks";

const IDENTITY = { foodRefId: "44444444-4444-4444-8444-444444444444", foodDbId: null, catalogFoodRevisionId: 7, purchaseState: "as_purchased" as const, variantKey: "" };
const mk = (id: string, name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({ id, periodId: "p1", origin: "manual", name, identity: null, category: "manual", needGrams: null, confirmedStockGrams: null, buyGrams: null,
  packageGrams: null, purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over });
const week = (id: string, lineId: string, from: string, to: string, checked = false): ShoppingPurchaseWindow => ({ id, periodId: "p1", lineId, windowStartDate: from, windowEndDate: to, needGrams: 100, confirmedStockGrams: null, buyGrams: 100, checked, note: null, revision: 1 });

type Call = { method: string; url: string };
const server = { end: "2026-10-07", enabled: true, complete: true, lines: [] as ShoppingLine[], windows: [] as ShoppingPurchaseWindow[], calls: [] as Call[], made: new Map<string, string>(), before: (_c: Call): void => undefined, lose: (_c: Call): boolean => false };
const writes = () => server.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url.split("/").pop()}`);
const live = (name: string) => server.lines.find((l) => l.name === name);
function answer(call: Call, body: Record<string, unknown>): Response {
  const id = call.url.split("?")[0].split("/").pop()!, stale = () => jsonRes({ error: "stale_revision" }, 409);
  if (call.url === "/api/recipes/access") return jsonRes({ enabled: server.enabled });
  if (call.method === "GET") return jsonRes({ period: { id: "p1", startDate: "2026-10-01", endDate: server.end, revision: 1 }, lines: server.lines, purchaseWindows: server.windows, readComplete: server.complete });
  if (call.url.includes("/purchase-windows/")) {
    const at = server.windows.findIndex((w) => w.id === id); if (server.windows[at]?.revision !== body.expectedRevision) return stale();
    return jsonRes({ purchaseWindow: server.windows[at] = { ...server.windows[at], ...purchaseWindowPatch.parse(body.patch), revision: server.windows[at].revision + 1 } });
  }
  if (call.method === "POST") {
    const requestId = body.requestId as string, had = server.made.get(requestId); if (had) return jsonRes({ created: false, line: server.lines.find((l) => l.id === had) }, 201);
    const line = { ...lineDraft.parse(body.line), id: `new-${server.made.size}`, periodId: "p1", revision: 1 } as ShoppingLine;
    server.made.set(requestId, line.id); server.lines = [...server.lines, line]; return jsonRes({ created: true, line }, 201);
  }
  const at = server.lines.findIndex((l) => l.id === id); if (server.lines[at]?.revision !== body.expectedRevision) return stale();
  if (call.method === "DELETE") { server.lines = server.lines.filter((l) => l.id !== id); return jsonRes({ deleted: true }); }
  return jsonRes({ line: server.lines[at] = { ...server.lines[at], ...linePatch.parse(body.patch), revision: server.lines[at].revision + 1 } as ShoppingLine });
}

const ctx = { tz: "America/Denver", now: new Date("2026-10-02T12:00:00Z") };
const act = (...lines: LineChange[]) => ({ kind: "change_shopping_list", periodId: "p1", lines, actionId: "a1", flagged: [] }) as Extract<CoachAction, { kind: "change_shopping_list" }>;
const apply = (...lines: LineChange[]) => applyShoppingChange(act(...lines), ctx);
const done = async (...lines: LineChange[]) => { const out = await apply(...lines); if (out.status !== "applied") throw new Error(JSON.stringify(out)); return out; };
const undo = (out: Awaited<ReturnType<typeof done>>, run = undoShoppingChange) => run(out.token as Parameters<typeof undoShoppingChange>[0]);

beforeEach(() => {
  localStorage.clear(); unbindAccount(); bindAccount(TEST_USER); withWebLocks();
  Object.assign(server, { end: "2026-10-07", enabled: true, complete: true, windows: [], calls: [], made: new Map(), before: () => undefined, lose: () => false,
    lines: [mk("milk", "Whole milk", { identity: IDENTITY, purchaseConversionStatus: "estimated" }), mk("bread", "Bread", { note: "sliced", checked: true, storePlaceId: "store-1" }), mk("rice", "Rice", { origin: "plan", category: "core", needGrams: 500 })] });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url, method: init.method ?? "GET" }; server.calls = [...server.calls, call]; server.before(call);
    const response = answer(call, init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {});
    if (server.lose(call)) throw new TypeError("Failed to fetch");
    return response;
  }));
});
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("a change to the list", () => {
  it("ticks, notes and removes, and Undo gives all of it back", async () => {
    const out = await done({ lineId: "milk", name: "Whole milk", checked: true, note: "2 cartons" }, { lineId: "bread", name: "Bread", remove: true });
    expect(live("Whole milk")).toMatchObject({ checked: true, note: "2 cartons" }); expect(live("Bread")).toBeUndefined();
    expect(await undo(out)).toBeUndefined();
    expect(live("Whole milk")).toMatchObject({ checked: false, note: null }); expect(live("Bread")).toMatchObject({ note: "sliced", checked: true, storePlaceId: "store-1" });
  });
  it("sends a tick that waited on this phone first, so that it does not take the coach's change back later", async () => {
    holdTick(accountHandle(), { id: "bread", lineId: "bread", periodId: "p1", name: "Bread", checked: false });
    const out = await done({ lineId: "bread", name: "Bread", checked: true }); expect(live("Bread")).toMatchObject({ checked: true }); expect(waitingTicks(accountHandle())).toEqual([]);
    await undo(out); expect(live("Bread")).toMatchObject({ checked: false });
  });
  it("tells an open Shop page to read the list again, after a change, a failed one and an Undo", async () => {
    const heard = vi.fn(); window.addEventListener(SHOPPING_CHANGED, heard);
    const out = await online.applyShoppingChange(act({ lineId: "milk", name: "Whole milk", checked: true }), ctx); expect(heard).toHaveBeenCalledTimes(1);
    await undo(out as Awaited<ReturnType<typeof done>>, online.undoShoppingChange); expect(heard).toHaveBeenCalledTimes(2);
    server.lines = []; await online.applyShoppingChange({ ...act({ lineId: "milk", name: "Whole milk", checked: true }), actionId: "a2" }, ctx); expect(heard).toHaveBeenCalledTimes(3);
    window.removeEventListener(SHOPPING_CHANGED, heard);
  });
  it("Undo twice puts a removed line back once", async () => {
    const out = await done({ lineId: "bread", name: "Bread", remove: true });
    await undo(out); await undo(out); expect(server.lines.filter((l) => l.name === "Bread")).toHaveLength(1);
  });
  it("Undo does not write a line again that they put back themselves, and restores one of two", async () => {
    const out = await done({ lineId: "bread", name: "Bread", remove: true }); server.lines = [...server.lines, mk("own", "bread")];
    expect(await undo(out)).toEqual({ note: "Bread is on your list again already." }); expect(server.lines.filter((l) => /bread/i.test(l.name))).toHaveLength(1);
    server.lines = [mk("e1", "Eggs"), mk("e2", "eggs", { note: "large" })];
    const eggs = await done({ lineId: "e1", name: "Eggs", remove: true }); expect(await undo(eggs)).toBeUndefined(); expect(server.lines).toHaveLength(2);
  });
  it("a second Undo brings back the other one of two lines with one name", async () => {
    server.lines = [mk("b1", "Bread"), mk("b2", "Bread", { note: "rye" })]; const out = await done({ lineId: "b1", name: "Bread", remove: true }, { lineId: "b2", name: "Bread", remove: true });
    let posts = 0; server.before = (c) => { if (c.method === "POST" && (posts += 1) === 2) throw new TypeError("Failed to fetch"); };
    await expect(undo(out)).rejects.toThrow("Bread did not go back. Try Undo again."); expect(server.lines).toHaveLength(1);
    await undo(out); expect(server.lines.map((l) => l.note).sort()).toEqual([null, "rye"].sort());
  });
  it("a new name is a new food, and Undo gives the first one its record back", async () => {
    const out = await done({ lineId: "milk", name: "Whole milk", rename: "Oat drink" });
    expect(live("Oat drink")).toMatchObject({ identity: null, purchaseConversionStatus: "unknown" });
    await undo(out); expect(live("Whole milk")).toMatchObject({ identity: IDENTITY, purchaseConversionStatus: "estimated" });
  });
  it("a list for a month gets the tick on this week only", async () => {
    Object.assign(server, { end: "2026-10-31", windows: [week("w1", "rice", "2026-10-01", "2026-10-07"), week("w2", "rice", "2026-10-08", "2026-10-14")] });
    const out = await done({ lineId: "rice", name: "Rice", checked: true, note: "brown" });
    expect([server.windows.map((w) => w.checked), live("Rice")]).toMatchObject([[true, false], { checked: false, note: "brown" }]);
    await undo(out); expect([server.windows.map((w) => w.checked), live("Rice")]).toMatchObject([[false, false], { checked: false, note: null }]);
  });
});

describe("a note and a tick on a line that is bought week by week", () => {
  const both = { lineId: "rice", name: "Rice", checked: true, note: "brown" }, state = () => [server.windows[0].checked, live("Rice")!.note];
  const failTick = (c: Call) => { if (c.url.includes("/purchase-windows/")) throw new TypeError("Failed to fetch"); };
  beforeEach(() => { Object.assign(server, { end: "2026-10-31", windows: [week("w1", "rice", "2026-10-01", "2026-10-07"), week("w2", "rice", "2026-10-08", "2026-10-14")] }); });
  it("keeps the one that saved, with Undo, and names the other", async () => {
    server.before = failTick; const out = await done(both);
    expect(out.notices).toEqual(["Rice (the tick) did not save. Look at your list, and ask me again."]); expect(state()).toEqual([false, "brown"]);
    await undo(out); expect(state()).toEqual([false, null]);
  });
  it("goes back in a second Undo when the first one did half", async () => {
    const out = await done(both); expect(state()).toEqual([true, "brown"]);
    server.before = failTick; await expect(undo(out)).rejects.toThrow("Rice did not go back. Try Undo again."); expect(state()).toEqual([true, null]);
    server.before = () => undefined; expect(await undo(out)).toBeUndefined(); expect(state()).toEqual([false, null]);
  });
});

describe("a list that changed since", () => {
  it("changes nothing that is that way already, and leaves another food alone", async () => {
    const said = async (...lines: LineChange[]) => (await done(...lines)).notices;
    expect(await said({ lineId: "bread", name: "Bread", checked: true })).toEqual(["Bread is ticked already. Nothing changed."]); expect(await said({ lineId: "bread", name: "Bread", note: "sliced" }, { lineId: "milk", name: "Whole milk", checked: false })).toEqual(["Bread and Whole milk are that way already. Nothing changed."]);
    holdTick(accountHandle(), { id: "bread", lineId: "bread", periodId: "p1", name: "Bread", checked: true }); expect(await done({ lineId: "bread", name: "Bread", checked: true })).toEqual({ status: "applied", notices: ["Bread is ticked already. Nothing changed."] }); expect(writes()).toEqual([]);
    expect(await apply({ lineId: "milk", name: "Skim milk", remove: true })).toEqual({ status: "failed", reason: "Skim milk is not on your list any more. Nothing changed." }); expect(writes()).toEqual([]);
  });
  it("does the rest when one line is gone, and says so", async () => {
    expect(await apply({ lineId: "old", name: "Eggs", checked: true }, { lineId: "milk", name: "Whole milk", checked: true })).toMatchObject({ status: "applied", notices: ["Eggs is not on your list any more."], token: { lines: [{ lineId: "milk" }] } });
  });
  it("Undo leaves alone what changed after it", async () => {
    const out = await done({ lineId: "milk", name: "Whole milk", note: "2 cartons" }, { lineId: "rice", name: "Rice", checked: true });
    server.lines = server.lines.map((l) => (l.id === "milk" ? { ...l, note: "3 cartons", revision: 9 } : l));
    expect(await undo(out)).toEqual({ note: "Whole milk changed since, so Undo left it alone." }); expect([live("Whole milk")!.note, live("Rice")!.checked]).toEqual(["3 cartons", false]);
    server.lines = server.lines.map((l) => (l.id === "rice" ? { ...l, name: "Barley" } : l));
    await expect(undo({ ...out, token: { ...out.token, lines: (out.token as { lines: object[] }).lines.slice(0, 1) } } as never)).rejects.toThrow("Whole milk changed since, so Undo left it alone.");
  });
});

describe("when something goes wrong", () => {
  it("an answer that got lost counts as done when the list has the change", async () => {
    server.lose = (c) => c.method !== "GET";
    expect(await apply({ lineId: "milk", name: "Whole milk", checked: true }, { lineId: "bread", name: "Bread", remove: true })).toMatchObject({ status: "applied", token: { lines: [{ lineId: "milk" }, { name: "Bread" }] } });
  });
  it("says what did not save, and Undo covers only what did", async () => {
    server.before = (c) => { if (c.method === "DELETE") throw new TypeError("Failed to fetch"); };
    const out = await done({ lineId: "milk", name: "Whole milk", checked: true }, { lineId: "bread", name: "Bread", remove: true });
    expect(out).toMatchObject({ notices: ["Bread did not save. Look at your list, and ask me again."], token: { lines: [{ lineId: "milk" }] } }); expect(live("Bread")).toBeDefined();
    server.before = (c) => { if (c.method !== "GET") throw new TypeError("Failed to fetch"); };
    expect(await apply({ lineId: "bread", name: "Bread", remove: true })).toEqual({ status: "failed", reason: "Bread did not save. Look at your list, and try again." });
    await expect(undo(out)).rejects.toThrow("Whole milk did not go back. Try Undo again.");
  });
  it("does not say that a change failed when it cannot know", async () => {
    let sent = false; server.before = (c) => { if (sent && c.method === "GET") throw new TypeError("Failed to fetch"); if (c.method === "DELETE") sent = true; }; server.lose = (c) => c.method === "DELETE";
    expect(await apply({ lineId: "bread", name: "Bread", remove: true })).toEqual({ status: "failed", reason: "Bread may not have saved. Look at your list, and try again." });
  });
  it("writes nothing without the list, without a connection, or without Shopping", async () => {
    const tick = { lineId: "milk", name: "Whole milk", checked: true };
    server.complete = false; expect(await apply(tick)).toEqual({ status: "failed", reason: "Your shopping list did not load, so nothing changed. Try again." });
    vi.spyOn(navigator, "onLine", "get").mockReturnValueOnce(false); expect(await apply(tick)).toMatchObject({ status: "failed", reason: expect.stringContaining("offline") });
    server.enabled = false; expect(await apply(tick)).toEqual({ status: "failed", reason: SHOPPING_UNAVAILABLE_REASON }); expect(writes()).toEqual([]);
  });
  it("stops when another person signs in on the way", async () => {
    server.before = (c) => { if (c.url.includes("/periods/") && c.method === "GET") { unbindAccount(); bindAccount("other-user"); } };
    await expect(apply({ lineId: "milk", name: "Whole milk", checked: true })).rejects.toBeInstanceOf(AccountChanged); expect(writes()).toEqual([]);
  });
});
