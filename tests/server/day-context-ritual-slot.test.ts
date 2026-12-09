/**
 * A log filed under a ritual slot ("coffee") keeps that slot in the coach's day context, as it does
 * on the phone (lib/log/reconcile.ts) and in the chart reader (lib/server/intake-window.ts). On a
 * date that carries ritual data, a ticked coffee with its own log then counts once, not twice.
 * The same loggedEntries feeds recipe sizing (lib/server/recipe-plan.ts), so a recipe aimed at a
 * meal on that day is sized from the same budget the phone shows.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/log-recipe-coverage", () => ({
  judgePartialItems: async (_c: unknown, items: unknown[]) => items.map(() => false),
}));

import { loggedEntries, toDayContext } from "@/lib/server/day-context";
import { readIntakeWindow } from "@/lib/server/intake-window";
import { authoritativeSlotTarget } from "@/lib/recipes/slot-target";
import { resolveDay } from "@/lib/resolve";
import { getMealOptions } from "@/lib/meals";
import { account, DATE, macrosOf } from "@/lib/rebalance/__fixtures__/days";
import type { Store } from "@/lib/types";

const TICKED_AT = `${DATE}T07:00:00Z`;
const latte = getMealOptions("rest", "coffee")[0];

const LOG_ROW = {
  id: "11111111-1111-4111-8111-111111111111", local_date: DATE, eaten_at: `${DATE}T07:05:00Z`,
  slot: "coffee", note: null,
  log_items: [{ seq: 1, qty: 1, unit: "g", grams: 100, food_ref_id: "ref-1", nutrition_partial: false,
    snapshot: { energy_kcal: { amount: 100, unit: "kcal", basis: "per_100g" },
      protein: { amount: 5, unit: "g", basis: "per_100g" } } }],
};
const PLAN_ROW = {
  local_date: DATE, changed_at: TICKED_AT, eaten_slots: { coffee: { eaten_at: TICKED_AT } },
  swaps: { coffee: latte.id },
};

/** A Supabase stand-in: every query on a table resolves to that table's rows. */
function fakeClient() {
  const rows: Record<string, unknown[]> = { log_entries: [LOG_ROW], plan_days: [PLAN_ROW] };
  const builder = (table: string) => {
    const data = rows[table] ?? [];
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "in", "gte", "lte", "order", "range", "limit", "abortSignal"]) {
      chain[m] = () => chain;
    }
    chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
    chain.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({ data, error: null }).then(ok, bad);
    return chain;
  };
  return { from: builder } as never;
}

describe("a log filed under a ticked ritual slot", () => {
  it("counts once: coach consumed equals the phone and the chart", async () => {
    const store: Store = account();
    const ticked = { date: DATE, eaten: { coffee: TICKED_AT }, swaps: { coffee: latte.id } };

    const logged = await loggedEntries(fakeClient(), "user-a", DATE);

    // Coach: buildDayContext's composition (lib/server/day-context.ts).
    const server = resolveDay({ ...store, days: { [DATE]: { ...ticked,
      extras: logged.map(({ entry }) => entry) } } }, DATE);
    const coach = toDayContext(server, "UTC", logged);

    // Phone: reconcile keeps the row's slot on the card.
    const phone = resolveDay({ ...store, days: { [DATE]: { ...ticked,
      extras: [{ ...logged[0].entry, slot: "coffee" as const }] } } }, DATE);

    // Chart: the #280 reader over the same rows.
    const [chart] = await readIntakeWindow(fakeClient(), "user-a", { from: DATE, to: DATE },
      { today: "2099-01-01" });

    expect(phone.consumed.kcal).toBe(100);
    expect(coach.consumed.kcal).toBe(phone.consumed.kcal);
    expect(chart.kcal.value).toBe(phone.consumed.kcal);
    expect(logged[0].entry.slot).toBe("coffee");
  });

  it("leaves a recipe's meal target where the phone's slot-keeping log puts it", async () => {
    const day = macrosOf(2000);
    const profile = { id: "rev-1", rev: 1, input_training_weekdays: [], training_macros: day, rest_macros: day };
    const row = { eaten_slots: { coffee: { eaten_at: TICKED_AT } } };
    const logged = (await loggedEntries(fakeClient(), "user-a", DATE)).map(({ entry }) => entry);

    const aimed = authoritativeSlotTarget(profile, DATE, 3, "meal-2", row, logged);
    const phone = authoritativeSlotTarget(profile, DATE, 3, "meal-2", row,
      logged.map((entry) => ({ ...entry, slot: "coffee" as const })));

    expect(phone).not.toBeNull();
    expect(aimed).toEqual(phone);
  });
});
