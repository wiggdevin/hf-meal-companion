/** The retailer handoff asks only for what is still to buy: net of the pantry, and without what is ticked. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { getPeriod } from "@/lib/shopping/repository";
import { emptyRuleCtx, idOf, simpleWin, sLine, sPeriod } from "./_s1_fixtures";
import { jsonReq, PERIOD_ID } from "./_s3_routes";

const mocks = vi.hoisted(() => ({ getPeriod: vi.fn(), record: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: async () => ({ client: {}, userId: "user-a" }) }));
vi.mock("@/lib/shopping/repository", () => ({ getPeriod: mocks.getPeriod }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ loadShoppingRuleContext: async () => emptyRuleCtx() }));
vi.mock("@/lib/server/shopping-handoff", () => ({ recordHandoffSession: mocks.record, listHandoffSessions: vi.fn() }));
import { POST } from "@/app/api/shopping/handoff/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const line = (id: string, over: Partial<Parameters<typeof sLine>[0]> = {}) =>
  sLine({ id, name: id, identity: idOf(`ref-${id}`), needGrams: 800, buyGrams: null, ...over });
const send = async (snapshot: Partial<Awaited<ReturnType<typeof getPeriod>>>) => {
  mocks.getPeriod.mockResolvedValue({ purchaseWindows: [], readComplete: true, ...snapshot });
  const res = await POST(jsonReq({ periodId: PERIOD_ID, retailerKey: "instacart_handoff", channel: "pickup" }, "POST"));
  expect(res.status).toBe(201);
  const { handoff } = await res.json() as { handoff: { matched: { name: string; buyGrams: number }[]; uncovered: { name: string }[] } };
  return [handoff.matched.map((i) => `${i.name} ${i.buyGrams}`), handoff.uncovered.map((i) => i.name)];
};
beforeEach(() => { resetRateLimits(); mocks.record.mockResolvedValue({ id: "s" }); vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => vi.useRealTimers());

describe("retailer handoff amounts", () => {
  it("takes off the pantry stock and leaves out what it covers", async () => {
    expect(await send({ period: sPeriod({ id: PERIOD_ID }), lines: [
      line("rice", { confirmedStockGrams: 300 }), line("oats", { confirmedStockGrams: 800, buyGrams: 0 }),
      line("beans"), line("salt", { needGrams: null }), line("oil", { needGrams: 283.4952, confirmedStockGrams: 283.4 }),
    ] })).toEqual([["rice 500", "beans 800"], ["salt"]]);
  });
  it("leaves out weeks already bought, by the day in the list's own time zone", async () => {
    const period = sPeriod({ id: PERIOD_ID, startDate: "2026-12-01", endDate: "2026-12-28", timezone: "Pacific/Auckland" });
    const weeks = (lineId: string, ...checked: boolean[]) => checked.map((on, i) => simpleWin(`${lineId}${i}`, lineId, 400, {
      windowStartDate: `2026-12-${i ? "08" : "01"}`, windowEndDate: `2026-12-${i ? "14" : "07"}`, checked: on }));
    const monthly = { period, lines: [line("rice"), line("beans")],
      purchaseWindows: [...weeks("rice", true, false), ...weeks("beans", false, false)] };
    vi.setSystemTime("2026-12-07T10:00:00Z");
    expect(await send(monthly)).toEqual([["beans 800"], []]);
    // 12:00 UTC on the 7th is already the 8th in Auckland: week 2 of the rice is open.
    vi.setSystemTime("2026-12-07T12:00:00Z");
    expect(await send(monthly)).toEqual([["rice 400", "beans 800"], []]);
  });
  it("follows the item ticks of a short list and the week ticks of a monthly one", async () => {
    vi.setSystemTime("2026-12-03T10:00:00Z");
    const week = { windowStartDate: "2026-12-01", windowEndDate: "2026-12-07" };
    const until = (endDate: string) => send({ period: sPeriod({ id: PERIOD_ID, startDate: "2026-12-01", endDate }),
      lines: [line("rice", { checked: true }), line("beans")],
      purchaseWindows: [simpleWin("w1", "rice", 800, week), simpleWin("w2", "beans", 800, { ...week, checked: true })] });
    expect([await until("2026-12-07"), await until("2026-12-28")]).toEqual([[["beans 800"], []], [["rice 800"], []]]);
  });
});
