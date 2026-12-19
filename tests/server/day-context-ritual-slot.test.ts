import { expect, it, vi } from "vitest";
vi.mock("@/lib/server/log-recipe-coverage", () => ({
  judgePartialItems: async (_c: unknown, items: unknown[]) => items.map(() => false),
}));
import { getMealOptions } from "@/lib/meals";
import { account, DATE, macrosOf } from "@/lib/rebalance/__fixtures__/days";
import { authoritativeSlotTarget } from "@/lib/recipes/slot-target";
import { resolveDay } from "@/lib/resolve";
import { loggedEntries, toDayContext } from "@/lib/server/day-context";
import { readIntakeWindow } from "@/lib/server/intake-window";
import { repeatUuid } from "./_helpers";
import { rowsClient } from "./_ports_helpers";
const TICKED_AT = `${DATE}T07:00:00Z`;
const latte = getMealOptions("rest", "coffee")[0];
const db = () => rowsClient({
  log_entries: [{ id: repeatUuid("1"), local_date: DATE, eaten_at: `${DATE}T07:05:00Z`, slot: "coffee", note: null,
    log_items: [{ seq: 1, qty: 1, unit: "g", grams: 100, food_ref_id: "ref-1", nutrition_partial: false,
      snapshot: { energy_kcal: { amount: 100, unit: "kcal", basis: "per_100g" },
        protein: { amount: 5, unit: "g", basis: "per_100g" } } }] }],
  plan_days: [{ local_date: DATE, changed_at: TICKED_AT, eaten_slots: { coffee: { eaten_at: TICKED_AT } },
    swaps: { coffee: latte.id } }],
});
it("counts a ritual-slot log once across coach, phone, chart, and recipe sizing", async () => {
  const ticked = { date: DATE, eaten: { coffee: TICKED_AT }, swaps: { coffee: latte.id } };
  const logged = await loggedEntries(db(), "user-a", DATE);
  const store = account();
  const withSlot = logged.map(({ entry }) => ({ ...entry, slot: "coffee" as const }));
  const coach = toDayContext(resolveDay({ ...store, days: { [DATE]: { ...ticked,
    extras: logged.map(({ entry }) => entry) } } }, DATE), "UTC", logged);
  const phone = resolveDay({ ...store, days: { [DATE]: { ...ticked, extras: withSlot } } }, DATE);
  const [chart] = await readIntakeWindow(db(), "user-a", { from: DATE, to: DATE }, { today: "2099-01-01" });
  expect([phone.consumed.kcal, coach.consumed.kcal, chart.kcal.value, logged[0].entry.slot])
    .toEqual([100, 100, 100, "coffee"]);
  const day = macrosOf(2000);
  const profile = { id: "rev-1", rev: 1, input_training_weekdays: [], training_macros: day, rest_macros: day };
  const row = { eaten_slots: { coffee: { eaten_at: TICKED_AT } } };
  const target = authoritativeSlotTarget(profile, DATE, 3, "meal-2", row, withSlot);
  expect(target).not.toBeNull();
  expect(authoritativeSlotTarget(profile, DATE, 3, "meal-2", row, logged.map(({ entry }) => entry))).toEqual(target);
});
