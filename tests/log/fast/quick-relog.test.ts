/** Fast logging (2026-11-21): one-tap re-log matching, Same-as-yesterday copy, contract limits, and chip detail. */
import { describe, expect, it, vi } from "vitest";
import type { StoredDay } from "@/lib/types";
import { EGG, RICE, entry, item } from "./relog-fixtures";

const getRow = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sync/idb", () => ({ getRow: (...a: unknown[]) => getRow(...a) }));
import { logAgainRequest } from "@/lib/log/log-again";
import { canLogAgain } from "@/lib/log/recent-meals";
import {
  favoriteRelog, relogDetail, sameAsYesterdayCopy, sameAsYesterdayKey, savedMealRefs, shiftDay, yesterdayInSlot,
} from "@/lib/log/quick-relog";

const eOld = entry("e-old", "2026-11-18T08:00:00Z", [item(EGG, 100)]);
const eNew = entry("e-new", "2026-11-20T08:00:00Z", [item(EGG, 150)]);
const bowl = entry("bowl", "2026-11-20T13:00:00Z", [item(EGG, 50), item(RICE, 200, 2)], { name: "Rice bowl", slot: "meal-2", grams: 250 });
const local = entry("local", "2026-11-20T09:00:00Z", [item(EGG, 80)], { rev: undefined, name: "Toast" });
const days: Record<string, StoredDay> = {
  "2026-11-18": { extras: [eOld] } as StoredDay, "2026-11-20": { extras: [eNew, bowl, local] } as StoredDay,
};
const H = { userId: "u1", epoch: 1 }, AT = new Date("2026-11-21T12:00:00Z");

describe("quick-relog", () => {
  it("matches favorites by stable refs only and reads savedMealRefs safely", async () => {
    const byName = { kind: "meal" as const, id: "m", name: "Rice bowl", sort: 0 };
    expect([
      favoriteRelog({ kind: "food", id: "f", name: "Egg", sort: 0, foodRefId: EGG.toUpperCase() }, days)?.entry.id,
      favoriteRelog({ kind: "meal", id: "m", name: "Lunch I like", sort: 0 }, days, [RICE, EGG.toUpperCase()])?.entry.id,
      favoriteRelog(byName, days), favoriteRelog(byName, days, null), favoriteRelog(byName, days, [RICE]),
      favoriteRelog({ kind: "food", id: "f", name: "Rice", sort: 0, foodRefId: RICE }, days),
      favoriteRelog({ kind: "food", id: "f", name: "Egg", sort: 0 }, days),
      favoriteRelog({ kind: "recipe", id: "r", name: "Eggs", sort: 0 }, days),
    ]).toEqual(["e-new", "bowl", null, null, null, null, null, null]);
    getRow.mockResolvedValueOnce({ id: "m", deleted_at: null, items: [{ food_ref_id: EGG }, { food_ref_id: RICE }] })
      .mockResolvedValueOnce({ id: "m", deleted_at: "2026-11-01", items: [{ food_ref_id: EGG }] })
      .mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("idb"));
    expect([await savedMealRefs("m", H), await savedMealRefs("m", H), await savedMealRefs("m", H),
      await savedMealRefs("m", H), await savedMealRefs("m", null)]).toEqual([[EGG, RICE], null, null, null, null]);
    expect(getRow).toHaveBeenCalledWith(H, "favorites_meals", "m");
  });

  it("handles yesterdayInSlot, contract limits, logAgainRequest overrides, and relogDetail", () => {
    const m1 = yesterdayInSlot(days, "2026-11-21", "meal-1"), m2 = yesterdayInSlot(days, "2026-11-21", "meal-2");
    const items = (n: number) => Array.from({ length: n }, () => item(EGG, 10));
    const pulled = logAgainRequest(entry("p", "2026-11-20T08:00:00Z", [item(EGG, 10)], { name: "Logged meal" }), AT, "");
    const fixed = logAgainRequest(bowl, AT, "UTC", undefined, { entryId: "entry-1", itemIds: ["item-1", "item-2"] });
    expect([
      m1.copy.map((e) => e.id), m1.omitted.map((e) => e.id), m2.copy.map((e) => e.id),
      yesterdayInSlot(days, "2026-11-21", "meal-3"), yesterdayInSlot(days, "2026-11-20", "meal-1"),
      sameAsYesterdayCopy(m1), sameAsYesterdayCopy(m2),
      sameAsYesterdayKey("2026-11-21", "meal-1"), shiftDay("2026-03-01", -1),
      shiftDay("2026-02-30", -1), shiftDay("not-a-date", -1), shiftDay("", -1), yesterdayInSlot(days, "garbage", "meal-1"),
      canLogAgain(entry("many", "2026-11-20T08:00:00Z", items(31))),
      canLogAgain(entry("thirty", "2026-11-20T08:00:00Z", items(30))),
      canLogAgain(entry("long", "2026-11-20T08:00:00Z", [{ ...item(EGG, 10), unit: "u".repeat(33) }])),
      pulled?.req.title, pulled?.req.tz, logAgainRequest(eNew, AT, "UTC")?.req.title,
      logAgainRequest(eNew, AT, "UTC", "meal-3")?.req.slot, logAgainRequest(eNew, AT, "UTC")?.req.slot,
      fixed?.req.entry_id, fixed?.card.id, fixed?.req.items.map((i) => i.id),
      relogDetail({ entry: eNew, date: "2026-11-20" }, "2026-11-21"),
      relogDetail({ entry: eNew, date: "2026-11-21" }, "2026-11-21"),
      relogDetail({ entry: bowl, date: "2026-11-18" }, "2026-11-21"),
    ]).toEqual([
      ["e-new"], ["local"], ["bowl"], { copy: [], omitted: [] }, { copy: [], omitted: [] },
      "Copies Eggs. Leaves out Toast, not saved yet or not rebuildable.", "Copies Rice bowl.",
      "same-as-yesterday:2026-11-21:meal-1", "2026-02-28", null, null, null, { copy: [], omitted: [] },
      false, true, false, undefined, "UTC", eNew.name, "meal-3", "meal-1", "entry-1", "entry-1", ["item-1", "item-2"],
      "2 eggs · yesterday", "2 eggs · today", "2 foods, 250 g · Wed, Nov 18",
    ]);
  });
});
