import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => ({ userId: "account-a", epoch: 1 }),
  accountFetch: (_h: unknown, url: string, init: RequestInit) => m.fetch(url, init),
  rethrowAccountChanged: () => undefined,
}));
import { FoodSignalBatch } from "@/lib/foods/signals";
import { foodSignal, sendFoodSignals } from "@/lib/foods/signals-client";

const tap = () => foodSignal({
  slateId: crypto.randomUUID(), surface: "plan_sheet", kind: "not_this", occasion: "dinner",
  chosenKey: "food:smoked-salmon", offeredKeys: ["food:smoked-salmon", "catalog:42"], rankingVersion: "o2.1",
}, new Date("2026-10-06T18:30:00Z"));
beforeEach(() => { m.fetch.mockReset(); });

describe("foodSignal and sendFoodSignals", () => {
  it("stamps local date, chunks at 20, validates wire shape, and swallows failures", async () => {
    const now = new Date(2026, 9, 6, 23, 50);
    const e = foodSignal({ slateId: crypto.randomUUID(), surface: "swap_sheet", kind: "picked",
      occasion: "snack", chosenKey: "catalog:42", offeredKeys: ["catalog:42"], rankingVersion: "o2.1" }, now);
    expect([e.localDate, e.at]).toEqual(["2026-10-06", now.toISOString()]);

    m.fetch.mockResolvedValue(new Response("{}", { status: 202 }));
    expect(await sendFoodSignals([tap()])).toBe(true);
    const [url, init] = m.fetch.mock.calls[0];
    expect([url, FoodSignalBatch.safeParse(JSON.parse(init.body as string)).success]).toEqual(["/api/foods/signals", true]);
    m.fetch.mockClear();
    await sendFoodSignals(Array.from({ length: 45 }, tap));
    expect(m.fetch.mock.calls.map(([, r]) => JSON.parse(r.body as string).events.length)).toEqual([20, 20, 5]);
    m.fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await sendFoodSignals([tap()])).toBe(false);
    m.fetch.mockResolvedValueOnce(new Response("{}", { status: 429 }));
    expect(await sendFoodSignals([tap()])).toBe(false);
  });
});
