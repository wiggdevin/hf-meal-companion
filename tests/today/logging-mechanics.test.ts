import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { countLogged, type CountLoggedPorts } from "@/components/today/count-logged";
import { resetFlightsForTests } from "@/components/single-flight";
import { LABEL_STILL_SAVING, labelAttempts, settleLabelLog, type LabelPorts } from "@/components/LogFoodSheet.picks";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { getDay } from "@/lib/store";
import { COUNT_LOG_FAILURE, countLogOnce, loggedShell, type CountLogWrites } from "@/lib/today/count-log-once";
import { latestWins } from "@/lib/today/latest-wins";
import type { LoggedFood, StoredDay } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { deferred } from "./_fixtures";

const FILED = "2026-10-03", AT = "2026-10-04T12:00:00.000Z";
const CARD: LoggedFood = { id: "c1", foodId: "bar", name: "Protein bar", portionLabel: "1 oz", qty: 1, grams: 28.3495,
  macros: { kcal: 70, protein: 6, carbs: 7, fat: 2 }, at: "2026-11-02T17:00:00.000Z" };
const cPorts = (over: Partial<CountLoggedPorts> = {}): CountLoggedPorts => ({
  dayOf: vi.fn(() => undefined), planFor: vi.fn(() => ({ slots: [{ slot: "meal-2", meal: { id: "lunch-bowl" } }] })),
  saveOverride: vi.fn(async () => {}), saveEaten: vi.fn(async () => {}), onChanged: vi.fn(), onFailed: vi.fn(), ...over,
});
type MockWrites = {
  isCurrent: () => boolean;
  saveOverride: Mock<CountLogWrites["saveOverride"]>;
  saveEaten: Mock<CountLogWrites["saveEaten"]>;
};
const lWrites = (over: Partial<MockWrites> = {}): MockWrites => ({
  isCurrent: () => true,
  saveOverride: vi.fn<CountLogWrites["saveOverride"]>(async () => {}),
  saveEaten: vi.fn<CountLogWrites["saveEaten"]>(async () => {}),
  ...over,
});
const lblPorts = (): LabelPorts => ({ viewedDate: "2026-11-01", close: vi.fn(), refresh: vi.fn(), confirmLogged: vi.fn(), notify: vi.fn() });

beforeEach(async () => { resetFlightsForTests(); unbindAccount(); await resetTestAccount(); });
afterEach(() => unbindAccount());

describe("logging mechanics", () => {
  it("single-flights countLogged on the live stored day and skips stale accounts", async () => {
    const h = bindAccount("user-a");
    let stored: { day: StoredDay | undefined; meal: string } = { day: undefined, meal: "old" };
    const p1 = cPorts({ dayOf: vi.fn(() => stored.day), planFor: vi.fn(() => ({ slots: [{ slot: "meal-2", meal: { id: stored.meal } }] })) });
    stored = { day: { itemOverrides: { "meal-2": { baseMealId: null, components: [], time: "13:15" } } } as unknown as StoredDay, meal: "live-meal" };
    await countLogged(h, "meal-2", FILED, p1);
    expect(p1.saveOverride).toHaveBeenCalledExactlyOnceWith(FILED, "meal-2", { baseMealId: "live-meal", title: EATEN_LOGGED_NAME, components: [], time: "13:15" });
    expect([p1.saveEaten, p1.onChanged].map((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1]);
    const g1 = deferred(), p2 = cPorts({ saveOverride: vi.fn(() => g1.promise) }), first = countLogged(h, "meal-2", FILED, p2);
    expect(countLogged(h, "meal-2", FILED, p2)).toBeNull(); g1.resolve(); await first;
    expect(p2.saveOverride).toHaveBeenCalledOnce(); expect(countLogged(h, "meal-3", FILED, p2)).not.toBeNull();
    let retry!: () => void; const saveOverride = vi.fn(async (): Promise<void> => { throw new Error("offline"); });
    await countLogged(h, "meal-2", FILED, cPorts({ saveOverride, onFailed: vi.fn((fn: () => void) => { retry = fn; }) }));
    expect(saveOverride).toHaveBeenCalledTimes(2);
    const g2 = deferred(); saveOverride.mockImplementation(() => g2.promise); retry(); retry(); g2.resolve();
    await vi.waitFor(() => expect(saveOverride).toHaveBeenCalledTimes(3));
    bindAccount("user-b"); const stale = cPorts(); await countLogged(h, "meal-2", FILED, stale); expect(stale.saveOverride).not.toHaveBeenCalled();
  });

  it("covers countLogOnce outcomes, retry, copy, and loggedShell", async () => {
    const slot = { eaten: false, baseMealId: "lunch-bowl", before: { baseMealId: null, components: [], time: "12:30" } };
    const w = lWrites(); expect(await countLogOnce(slot, w, () => AT)).toBe("counted");
    expect(w.saveOverride).toHaveBeenCalledWith({ baseMealId: "lunch-bowl", title: EATEN_LOGGED_NAME, components: [], time: "12:30" });
    expect(w.saveEaten).toHaveBeenCalledWith(AT);
    const ticked = lWrites(); expect(await countLogOnce({ ...slot, eaten: true }, ticked)).toBe("counted");
    expect([ticked.saveOverride.mock.calls.length, ticked.saveEaten.mock.calls.length]).toEqual([1, 0]);
    const empty = lWrites();
    expect(await countLogOnce({ ...slot, eaten: true, before: { baseMealId: "lunch-bowl", title: EATEN_LOGGED_NAME, components: [] } }, empty)).toBe("already-eaten");
    let cur = true; const stale = lWrites({ isCurrent: () => cur, saveOverride: vi.fn(async () => { cur = false; }) });
    expect([await countLogOnce(slot, stale), stale.saveEaten.mock.calls.length]).toEqual(["stale", 0]);
    const retried = lWrites({ saveOverride: vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(undefined) });
    expect([await countLogOnce(slot, retried), retried.saveOverride.mock.calls.length]).toEqual(["counted", 2]);
    const kept = lWrites({ saveOverride: vi.fn(async () => { throw new Error("quota"); }) });
    expect([await countLogOnce(slot, kept), kept.saveEaten.mock.calls.length]).toEqual(["plan-kept", 0]);
    const unsaved = lWrites({ saveEaten: vi.fn(async () => { throw new Error("quota"); }) });
    expect([await countLogOnce(slot, unsaved), unsaved.saveOverride.mock.calls.length, unsaved.saveEaten.mock.calls.length]).toEqual(["eaten-unsaved", 1, 2]);
    expect(COUNT_LOG_FAILURE).not.toMatch(/tick it eaten by hand/i); expect(COUNT_LOG_FAILURE).toMatch(/Don.t tick it eaten/);
    expect(loggedShell({ eaten: false, baseMealId: null, before: { baseMealId: "m1", components: [], added: true } })).toMatchObject({ baseMealId: "m1", added: true });
  });

  it("handles settleLabelLog, labelAttempts scoping, app/page.tsx wiring, and latestWins", async () => {
    const p1 = lblPorts(); expect(settleLabelLog({ kind: "refused", message: "Refused." }, p1)).toBe("Refused.");
    expect(p1.close).not.toHaveBeenCalled(); expect(p1.notify).not.toHaveBeenCalled();
    const p2 = lblPorts(); expect(settleLabelLog({ kind: "committed", date: "2026-11-02", entry: CARD, message: null }, p2)).toBeUndefined();
    expect([getDay("2026-11-02")?.extras, p2.close]).toEqual([[CARD], expect.anything()]);
    expect(p2.close).toHaveBeenCalledOnce(); expect(p2.confirmLogged).toHaveBeenCalledOnce();
    const p3 = lblPorts(); settleLabelLog({ kind: "local", entry: CARD, message: "Saved on this phone only." }, p3);
    expect(getDay("2026-11-01")?.extras).toEqual([CARD]); expect(p3.notify).toHaveBeenCalledWith({ tone: "error", message: "Saved on this phone only." });
    const att = labelAttempts(); att.opened(); const slow = deferred<string | void>(); let isCur = () => false;
    const run = vi.fn((c: () => boolean) => { isCur = c; return slow.promise; }), first = att.submit(run);
    expect(await att.submit(run)).toBe(LABEL_STILL_SAVING); expect(isCur()).toBe(true); att.opened(); expect(isCur()).toBe(false);
    slow.resolve(undefined); await first;
    const fresh = vi.fn(async (c: () => boolean) => { expect(c()).toBe(true); }); await att.submit(fresh); expect(fresh).toHaveBeenCalledOnce();
    const page = readFileSync("app/page.tsx", "utf8");
    const body = page.slice(page.indexOf("async function logLabelServing"), page.indexOf("async function logWater"));
    expect(body).toMatch(/return settleLabelLog\(logged, \{[^}]*close: \(\) => \{ if \(isCurrentSheet\(\)\) setLabelOpen\(false\)/);
    expect(body.match(/setLabelOpen\(false\)/g)).toHaveLength(1);
    expect(page).not.toMatch(/labelLogging/); expect(page).toMatch(/labelLog\.opened\(\)/); expect(page).toMatch(/labelLog\.submit\(/);
    const g = deferred(), write = vi.fn((v: number) => (v === 5 ? g.promise : Promise.resolve())), set = latestWins(write);
    const done = [set(5), set(6), set(7), set(8)]; g.resolve(); await Promise.all(done);
    expect(write.mock.calls.map(([v]) => v)).toEqual([5, 8]);
    const flaky = vi.fn(async (v: number) => { if (v === 1) throw new Error("idb"); }), set2 = latestWins(flaky);
    const f = set2(1); void set2(2).catch(() => {}); await expect(f).rejects.toThrow("idb"); await set2(3);
    expect(flaky.mock.calls.map(([v]) => v)).toEqual([1, 3]);
  });
});
