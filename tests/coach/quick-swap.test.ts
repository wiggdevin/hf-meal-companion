import { expect, it } from "vitest";
import { lookupTool } from "@/lib/coach/registry";
import { hydrateResolvedTool, type BlockHydrationContext } from "@/lib/coach/blocks";
import { quickSwapData, asksToSwap } from "@/lib/coach/quick-swap";
import { coachActionWireSchemaFor } from "@/lib/coach/actions";
import { makeComposedMeal } from "@/tests/today/_fixtures";

const date = "2027-01-04";
const args = { kind: "meal", slot: "meal-2", maxMinutes: 15 };
const meal = makeComposedMeal("Eggs", { prepMinutes: 12 });
it("hands the main Coach a directly usable, fully portioned single-date swap with no client food IDs", () => {
  const schema = lookupTool("suggest_options")!.input;
  const input = { kind: args.kind, slot: args.slot, wish: "quick meal in 15 minutes" };
  const parsed = schema.parse(input);
  expect(parsed).toMatchObject(input);
  expect(schema.safeParse({ ...input, wish: "" }).success).toBe(false);
  // tool-batch derives the cap from the request before hydrating the card.
  const hydrate = (state: string, skipped = false) => hydrateResolvedTool("suggest_options", { ...parsed as object, maxMinutes: args.maxMinutes }, [meal], {
    date, newId: () => "block", context: { day: { slots: [{ slot: args.slot, state, skipped }] } },
  } as unknown as BlockHydrationContext).data;
  for (const blocked of [hydrate("eaten"), hydrate("pending", true)]) {
    expect(blocked).toMatchObject({ ideas: [{ slot: args.slot }] });
    expect(blocked).not.toHaveProperty("ideas.0.swap");
  }
  const data = hydrate("pending");
  const expected = { kind: "set_slot_meal", from: date, title: "Eggs", slot: "meal-2", items: [{ name: "Eggs", grams: 150 }] };
  expect(data).toMatchObject({ ideas: [{ prepMinutes: 12, swap: expected }] });
  expect(coachActionWireSchemaFor(date).safeParse(expected).success).toBe(true);
  expect(asksToSwap("Swap lunch for something quick today")).toBe(true);
  expect(asksToSwap("Show me three lunch ideas")).toBe(false);
});
it("never promotes partial, unsafe or unsized cards to quick swaps", () => {
  for (const row of [{ ...meal, slot: "meal-3" }, { ...meal, prepMinutes: undefined }, { ...meal, prepMinutes: 20 },
    { ...meal, refusals: ["held"] }, { ...meal, flagged: ["Eggs"] },
    { ...meal, items: [{ ...meal.items[0], verdict: "unverified" as const }] },
    { ...meal, items: [{ ...meal.items[0], carbsPer100g: null }] }]) expect(quickSwapData(row, args, date)).toEqual({});
  expect(quickSwapData(meal, { ...args, kind: "recipe" }, date)).toEqual({});
});
