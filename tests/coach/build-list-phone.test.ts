// @vitest-environment jsdom
/** "Build my shopping list for this week": which foods the phone puts on the list, what it says, and what Undo takes off. The list is one in memory behind the real routes' schemas. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyBuildList, undoBuildList } from "@/lib/coach/apply-build-list";
import { SHOPPING_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping";
import { AccountChanged, accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { SHOPPING_CHANGED } from "@/lib/shopping/changed";
import { holdTick, waitingTicks } from "@/lib/shopping/offline/ticks";
import { keptWeek } from "@/lib/shopping/week/memory";
import type { WeekKnown } from "@/lib/shopping/week/load";
import { saveRunning, trackSave } from "@/lib/shopping/week/save";
import { weekKey, type HomeStock, type LikedFood, type PlannedPart } from "@/lib/shopping/week/foods";
import type { ShoppingLine } from "@/lib/shopping/types";
import { lineDraft } from "@/lib/shopping/validation";
import type { RuleMark } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";
import { jsonRes } from "./_w4c1_helpers";
import { withWebLocks } from "./fixtures/web-locks";

const readWeek = vi.hoisted(() => vi.fn());
vi.mock("@/lib/shopping/week/load", async (o) => ({ ...(await o<object>()), readWeek }));

const TODAY = "2026-10-02", BLOCKED: RuleMark = { verdict: "blocked", reason: "Your rules exclude it." }, UNKNOWN: RuleMark = { verdict: "unknown", reason: "Not checked yet." };
const part = (name: string, over: Partial<PlannedPart> = {}): PlannedPart => ({ mealKey: `${TODAY}:meal-1`, name, qty: 4, unit: "oz", role: null, mark: null, ...over });
const like = (name: string): LikedFood => ({ name, why: "favorite", role: null, mark: null });
const mk = (id: string, name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({ id, periodId: "p1", origin: "manual", name, identity: null, category: "manual", needGrams: null, confirmedStockGrams: null, buyGrams: null,
  packageGrams: null, purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over });
const plan = { parts: [] as PlannedPart[], liked: [] as LikedFood[], pantry: [] as HomeStock[], asked: [] as number[], holds: [] as boolean[] };

type Call = { method: string; url: string; body: Record<string, unknown> };
const server = { period: null as null | Record<string, unknown>, last: [] as Record<string, unknown>[], lines: [] as ShoppingLine[], enabled: true, complete: true, calls: [] as Call[], before: (_c: Call): void => undefined, lose: (_c: Call): boolean => false };
const names = () => server.lines.map((l) => l.name), writes = () => server.calls.filter((c) => c.method !== "GET");
function answer({ url, method, body }: Call): Response {
  if (url === "/api/recipes/access") return jsonRes({ enabled: server.enabled });
  if (method === "GET" && url === "/api/shopping/periods") return jsonRes({ periods: [...(server.period ? [server.period] : []), ...server.last] });
  if (method === "GET") return url.startsWith("/api/shopping/periods?") ? jsonRes({ periods: server.period ? [server.period] : [] })
    : server.period ? jsonRes({ period: server.period, lines: server.lines, purchaseWindows: [], readComplete: server.complete }) : jsonRes({ error: "not_found" }, 404);
  if (method === "POST" && url.endsWith("/periods")) { server.period = { id: "p1", revision: 1, status: "active", ...(body.period as object) }; return jsonRes({ period: server.period }, 201); }
  if (method === "POST") { const line = { ...lineDraft.parse(body.line), id: `new-${server.calls.length}-${server.lines.length}`, periodId: "p1", revision: 1 } as ShoppingLine; server.lines = [...server.lines, line]; return jsonRes({ created: true, line }, 201); }
  const id = url.split("/").pop(), line = server.lines.find((l) => l.id === id); if (!line) return jsonRes({ error: "not_found" }, 404);
  if (line.revision !== body.expectedRevision) return jsonRes({ error: "stale_revision" }, 409);
  if (method === "PATCH") { const next = { ...line, ...(body.patch as object), revision: line.revision + 1 }; server.lines = server.lines.map((l) => (l === line ? next : l)); return jsonRes({ line: next }); }
  server.lines = server.lines.filter((l) => l.id !== id); return jsonRes({ deleted: true });
}

const ctx = { tz: "America/Denver", now: new Date(`${TODAY}T18:00:00Z`) };
const apply = (over: { days?: number; people?: number } = {}) => applyBuildList({ kind: "build_shopping_list", days: 7, actionId: "a1", flagged: [], ...over } as Extract<CoachAction, { kind: "build_shopping_list" }>, ctx);
const done = async (over?: { days?: number; people?: number }) => { const out = await apply(over); if (out.status !== "applied") throw new Error(JSON.stringify(out)); return out; };
const undo = (out: Awaited<ReturnType<typeof done>>) => undoBuildList(out.token as Parameters<typeof undoBuildList>[0]);

beforeEach(() => {
  localStorage.clear(); unbindAccount(); bindAccount(TEST_USER); withWebLocks();
  Object.assign(plan, { parts: [part("Chicken breast, roasted", { qty: 8 }), part("Rice, white, cooked"), part("Eggs", { qty: 2, unit: "whole" })], liked: [], pantry: [], asked: [], holds: [] });
  Object.assign(server, { period: null, last: [], lines: [], enabled: true, complete: true, calls: [], before: () => undefined, lose: () => false });
  readWeek.mockReset().mockImplementation(async (): Promise<Omit<WeekKnown, "today" | "propose">> => ({ parts: async (days) => { plan.asked = [...plan.asked, days]; return plan.parts; }, liked: plan.liked, avoid: ["Shrimp"], pantry: plan.pantry, metric: false, holds: async () => plan.holds.shift() ?? true, eaten: new Set<string>(), sure: true, stamp: () => "s1" }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} }; server.calls = [...server.calls, call]; server.before(call);
    const response = answer(call); if (server.lose(call)) throw new TypeError("Failed to fetch"); return response;
  }));
});
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });
const open = (...lines: ShoppingLine[]) => { Object.assign(server, { period: { id: "p1", startDate: TODAY, endDate: "2026-10-08", people: 2, revision: 1, status: "active" }, lines }); };

describe("the list from the plan", () => {
  it("starts a list for these days, with the amounts, and Undo takes the foods off again", async () => {
    const out = await done({ days: 5, people: 3 });
    expect([plan.asked, server.period]).toMatchObject([[5], { startDate: TODAY, endDate: "2026-10-06", people: 3 }]);
    expect(new Set(names())).toEqual(new Set(["Chicken breast", "Eggs", "Rice, white"])); expect(server.lines.find((l) => l.name === "Eggs")).toMatchObject({ note: "About 6 · 1 meal", purchaseConversionStatus: "estimated" });
    expect(out.notices).toEqual([expect.stringMatching(/^3 foods for the next 5 days, for 3 people: .*Rice \(white\)/)]);
    expect(await undo(out)).toBeUndefined(); expect(names()).toEqual([]); expect(await undo(out)).toBeUndefined();
  });
  it("adds to the list that is open only what is not on it or at home, for as many people as it is for", async () => {
    open(mk("e", "eggs")); plan.pantry = [{ name: "White rice", grams: null, fresh: true, cooked: false }, { name: "Rice, white", grams: null, fresh: true, cooked: false }];
    plan.parts = [...plan.parts, part("Oat milk", { mark: UNKNOWN }), part("Peanuts", { mark: BLOCKED }), part("Shrimp")];
    const out = await done(); expect(names()).toEqual(["eggs", "Chicken breast"]); expect(server.lines[1].note).toBe("About 1 lb cooked · 1 meal");
    expect(out.notices).toEqual(["1 food for the next 7 days, for 2 people: Chicken breast.", "1 food was on your list already.", "You have Rice (white) at home, so I left it off. Check that it is enough.",
      "I could not check Oat milk against your food rules, so I left it off. You can add it on the Shop page.", "2 foods that your food rules exclude are not on it."]);
    expect((out.token as { lines: object[] }).lines).toHaveLength(1);
  });
  it("keeps with each food which meal asks for how much, for all of the people", async () => {
    const of = { localDate: TODAY, slotId: "meal-1", recipeId: null, recipeRevisionId: null, ingredientSeq: 1 }; open(); plan.parts = [part("Eggs", { qty: 2, unit: "whole", of }), part("Oats")];
    await done(); const by = Object.fromEntries(server.lines.map((l) => [l.name, l]));
    expect(by.Eggs).toMatchObject({ note: "About 4 · 1 meal", sources: [{ ...of, batchId: null, requiredGrams: null, amount: { qty: 4, unit: "whole" } }] }); expect(by.Oats, "a meal that is not known is not made up").toMatchObject({ note: "About 8 oz · 1 meal", sources: [] });
  });
  it("keeps what the meals asked for, so the list follows them on the Shop page", async () => {
    const told: unknown[] = [], hear = () => { told[told.length] = keptWeek(accountHandle(), "p1")?.until; }; window.addEventListener(SHOPPING_CHANGED, hear);
    await done({ days: 5, people: 3 }); window.removeEventListener(SHOPPING_CHANGED, hear); expect(told, "before the page reads the list again").toEqual(["2026-10-06"]);
    expect(keptWeek(accountHandle(), "p1")).toMatchObject({ people: 3, until: "2026-10-06", stamp: "s1", meals: { [`${TODAY}:meal-1`]: { [weekKey("Eggs")]: "2 whole" } } });
    server.before = (c) => { if (c.method === "POST") throw new TypeError("Failed to fetch"); }; server.lines = []; await apply({ days: 7 });
    expect(keptWeek(accountHandle(), "p1"), "nothing was saved").toMatchObject({ until: "2026-10-06" });
  });
  it("adds nothing twice when it is asked again", async () => {
    await done(); const again = await done(); expect(names()).toHaveLength(3); expect(again).toEqual({ status: "applied", notices: ["Nothing to add for the next 7 days.", "3 foods were on your list already."] });
  });
  it("names foods they like when the plan has nothing to buy, and adds none", async () => {
    const none = "Your plan has nothing to put on your list for the next 7 days, so I added nothing.";
    plan.parts = [part("Peanuts", { mark: BLOCKED })]; plan.liked = [like("Salmon"), like("Milk, whole")]; const out = await done();
    expect(out.notices).toEqual([none, expect.stringMatching(/^You like (?:Salmon and Milk \(whole\)|Milk \(whole\) and Salmon)\. Tell me which of them you want on it\.$/)]);
    plan.liked = [{ ...like("Oats"), why: "starter" }]; expect((await done()).notices).toEqual([none, "Oats suits your food rules. Tell me which of them you want on it."]);
    plan.parts = []; plan.liked = []; expect(await apply()).toEqual({ status: "applied", notices: [none, "Plan a meal first, and then ask me again."] }); expect(writes()).toEqual([]);
  });
  it("leaves a finished list as it is, and starts a new one for as many people", async () => {
    open(mk("e", "Eggs", { checked: true }), mk("c", "Chicken breast", { checked: true })); const out = await done();
    expect(writes()[0]).toMatchObject({ url: "/api/shopping/periods", body: { period: { startDate: TODAY, endDate: "2026-10-08", people: 2 } } }); expect((out.token as { lines: object[] }).lines).toHaveLength(3);
    Object.assign(server, { period: null, lines: [], last: [{ id: "p0", startDate: "2026-09-24", endDate: "2026-09-30", people: 4, revision: 1, status: "active" }] });
    expect((await done()).notices![0]).toMatch(/^3 foods for the next 7 days, for 4 people: /);
  });
  it("sees a food that they add while the plan is read", async () => {
    open(); const parts = plan.parts; readWeek.mockImplementationOnce(async () => ({ parts: async () => { server.lines = [mk("own", "Eggs")]; return parts; }, liked: [], avoid: [], pantry: [], metric: false, holds: async () => true, stamp: () => "s1" }));
    const out = await done(); expect(names().filter((n) => n === "Eggs")).toHaveLength(1); await undo(out); expect(names()).toEqual(["Eggs"]);
  });
});

describe("when something changes or fails", () => {
  it("reads again when the food rules change on the way, and stops when they do not hold still", async () => {
    plan.holds = [false, true]; await done(); expect(readWeek).toHaveBeenCalledTimes(2);
    plan.holds = [false, false]; server.calls = []; expect(await apply()).toEqual({ status: "failed", reason: "Your food rules changed just now, so nothing changed. Try again." }); expect(writes()).toEqual([]);
  });
  it("writes nothing without the plan, the list, a connection or Shopping", async () => {
    readWeek.mockRejectedValueOnce(new Error("no rules")); expect(await apply()).toMatchObject({ status: "failed", reason: expect.stringContaining("could not read your plan with your food rules") });
    open(); server.complete = false; expect(await apply()).toEqual({ status: "failed", reason: "Your shopping list did not load, so nothing changed. Try again." });
    vi.spyOn(navigator, "onLine", "get").mockReturnValueOnce(false); expect(await apply()).toMatchObject({ status: "failed", reason: expect.stringContaining("offline") });
    server.enabled = false; expect(await apply()).toEqual({ status: "failed", reason: SHOPPING_UNAVAILABLE_REASON }); expect(writes()).toEqual([]);
  });
  it("names what did not save, and counts what saved without an answer", async () => {
    open(); const nameOf = (c: Call) => (c.body.line as { name?: string } | undefined)?.name;
    server.before = (c) => { if (nameOf(c) === "Eggs") throw new TypeError("Failed to fetch"); }; server.lose = (c) => nameOf(c) === "Rice, white";
    const out = await done(); expect(new Set(names())).toEqual(new Set(["Chicken breast", "Rice, white"])); expect(out.notices).toContain("Eggs did not save. Ask me again to add it."); expect(out.notices![0]).toMatch(/^2 foods /);
    server.lose = () => false; await undo(out); expect(names()).toEqual([]);
    server.before = (c) => { if (c.method === "POST") throw new TypeError("Failed to fetch"); }; expect(await apply()).toEqual({ status: "failed", reason: "Your list did not save. Check your connection, and try again. Nothing is added twice." });
  });
  it("does not take a food that they added themselves for one of its own", async () => {
    open(); server.before = (c) => { if ((c.body.line as { name?: string } | undefined)?.name !== "Eggs") return; server.lines = [...server.lines, mk("own", "Eggs")]; throw new TypeError("Failed to fetch"); };
    const out = await done(); expect(out.notices).toContain("Eggs did not save. Ask me again to add it."); server.before = () => undefined; await undo(out); expect(names()).toEqual(["Eggs"]);
  });
  it("says that it does not know, when the answers and the list are lost", async () => {
    open(); let posts = 0; server.lose = (c) => (c.method === "POST" && (posts += 1) > 1) || (posts > 0 && c.method === "GET");
    expect((await done()).notices).toContainEqual(expect.stringMatching(/ and .* may not have saved\. Look at your list, and ask me again if they are missing\.$/)); expect(names()).toHaveLength(3);
    posts = 1; server.lose = (c) => c.method === "POST" || (server.lines.length > 0 && c.method === "GET"); server.lines = [];
    expect(await apply()).toMatchObject({ status: "failed", reason: expect.stringContaining("I could not see if your list saved.") }); expect(names()).toHaveLength(3);
  });
  it("Undo leaves a food that they ticked or changed since, and can be tried again", async () => {
    const out = await done(); server.lines = server.lines.map((l) => (l.name === "Eggs" ? { ...l, checked: true, revision: 2 } : l));
    server.before = (c) => { if (c.method === "DELETE") throw new TypeError("Failed to fetch"); }; await expect(undo(out)).rejects.toThrow("Try Undo again."); expect(names()).toHaveLength(3);
    server.before = () => undefined; expect(await undo(out)).toEqual({ note: "You changed Eggs since, so it stays on your list." }); expect(names()).toEqual(["Eggs"]);
  });
  it("waits for the Shop page that is still saving, and the Shop page can wait for it", async () => {
    let end = (): void => undefined; void trackSave(TEST_USER, new Promise<void>((r) => { end = r; }));
    let during: unknown = null; server.before = (c) => { if (c.method === "POST") during = saveRunning(TEST_USER); };
    const work = done(); await new Promise((r) => setTimeout(r, 20)); expect(readWeek).not.toHaveBeenCalled(); end();
    await work; expect(during).not.toBeNull(); expect(names()).toHaveLength(3);
  });
  it("lets the Shop page wait from the start, also while a tick still goes out", async () => {
    open(mk("e", "Eggs")); holdTick(accountHandle(), { id: "e", lineId: "e", periodId: "p1", name: "Eggs", checked: true });
    let during: unknown = null; server.before = (c) => { if (c.method === "PATCH") during = saveRunning(TEST_USER); }; await done(); expect(during).not.toBeNull(); expect(saveRunning(TEST_USER)).toBeNull();
  });
  it("tells the Shop page which list the foods went on, and to read it again after Undo", async () => {
    const heard: unknown[] = [], hear = (e: Event) => { heard[heard.length] = [(e as CustomEvent).detail, saveRunning(TEST_USER) !== null]; }; window.addEventListener(SHOPPING_CHANGED, hear);
    const out = await done(); expect(heard).toEqual([["p1", true]]); await undo(out); expect(heard.slice(1)).toEqual([[undefined, false]].map(([a, b]) => [a ?? null, b])); window.removeEventListener(SHOPPING_CHANGED, hear);
  });
  it("sends the ticks that wait on this phone first: the last one can finish the list", async () => {
    open(mk("e", "Eggs")); holdTick(accountHandle(), { id: "e", lineId: "e", periodId: "p1", name: "Eggs", checked: true }); await done(); expect(waitingTicks(accountHandle())).toEqual([]);
    expect(writes().map((c) => `${c.method} ${c.url.split("/").pop()}`).slice(0, 2)).toEqual(["PATCH e", "POST periods"]);
  });
  it("stops when another person signs in on the way", async () => {
    server.before = (c) => { if (c.url.startsWith("/api/shopping/periods?")) { unbindAccount(); bindAccount("other-user"); } };
    await expect(apply()).rejects.toBeInstanceOf(AccountChanged); expect(writes()).toEqual([]);
  });
});
