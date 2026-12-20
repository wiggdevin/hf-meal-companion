// @vitest-environment jsdom
/**
 * JG-004: one card is one write across two tabs and after closing between write and receipt.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { TEST_USER } from "@/tests/helpers/account";
import { STAMP } from "./fixtures/rules-stamp";
import { withWebLocks } from "./fixtures/web-locks";

const phone = vi.hoisted(() => ({ writes: [] as string[], undos: 0, hold: null as Promise<void> | null }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/coach/actions/apply", () => ({ applyBindingFor: (kind: string) => ({
  apply: async () => {
    phone.writes.push(kind);
    await (phone.hold ?? new Promise((r) => setTimeout(r, 5)));
    return { status: "applied", token: { kind } };
  },
  undo: async () => { await new Promise((r) => setTimeout(r, 5)); phone.undos += 1; },
}) }));

const water = { kind: "log_water", actionId: "w1", cups: 2, flagged: [] } as unknown as CoachAction;
const add = { kind: "add_slot_item", actionId: "s1", date: "2026-12-12", slot: "meal-1", flagged: [],
  item: { name: "White rice", foodRefId: "r1", grams: 150, catalogFoodRevisionId: 7, kcalPer100g: 130,
    proteinPer100g: 2, carbsPer100g: 28, fatPer100g: 0, verdict: "allowed" } } as unknown as CoachAction;
const remove = { kind: "remove_slot_item", actionId: "s2", date: "2026-12-12", slot: "meal-1",
  flagged: [], name: "rice", foodRefId: "r1", catalogFoodRevisionId: 7, verdict: "allowed" } as unknown as CoachAction;
const ctx = { owner: TEST_USER, rules: STAMP, tz: "UTC", confirmed: true };
const openTab = async () => {
  vi.resetModules(); (await import("@/lib/device/account")).bindAccount(TEST_USER); return import("@/lib/coach/apply-client");
};

beforeEach(() => { localStorage.clear(); Object.assign(phone, { writes: [], undos: 0, hold: null }); withWebLocks(false); });
afterEach(() => { vi.unstubAllGlobals(); });
describe("one card in two tabs", () => {
  it.each([water, add])("writes $kind once, and both tabs say it is there", async (action) => {
    const [one, two] = [await openTab(), await openTab()];
    const results = await Promise.all([one.applyCoachAction(action, ctx), two.applyCoachAction(action, ctx)]);
    expect([phone.writes, results.map((r) => r.status)]).toEqual([[action.kind], ["applied", "applied"]]);
  });
  it("undoes once, runs different cards in parallel, and works without Web Locks", async () => {
    const [one, two] = [await openTab(), await openTab()];
    const done = await one.applyCoachAction(water, ctx);
    const tok = done.status === "applied" ? done.token : null;
    expect(await Promise.all([one.undoCoachAction("w1", tok, { owner: TEST_USER }),
      two.undoCoachAction("w1", tok, { owner: TEST_USER })])).toEqual([undefined, { already: true }]);
    expect(phone.undos).toBe(1);
    phone.writes = []; let go!: () => void; phone.hold = new Promise((r) => { go = r; });
    const pair = [one.applyCoachAction({ ...water, actionId: "w2" }, ctx), two.applyCoachAction({ ...water, actionId: "w3" }, ctx)];
    await vi.waitFor(() => expect(phone.writes).toHaveLength(2)); go();
    expect((await Promise.all(pair)).map((r) => r.status)).toEqual(["applied", "applied"]);
    vi.stubGlobal("navigator", { onLine: false });
    expect((await (await openTab()).applyCoachAction({ ...water, actionId: "w4" }, ctx)).status).toBe("applied");
  });
});
describe("the app closed between the write and its receipt", () => {
  it.each([water, add, remove])("does not run $kind again", async (action) => {
    const closed = await openTab(); phone.hold = new Promise(() => undefined);
    void closed.applyCoachAction(action, ctx); await vi.waitFor(() => expect(phone.writes).toHaveLength(1));
    phone.hold = null; withWebLocks(false); const reopened = await openTab();
    expect(await reopened.applyCoachAction(action, ctx)).toEqual({ status: "failed", reason: reopened.MAYBE_DONE_REASON });
    expect(phone.writes).toHaveLength(1);
  });
});
