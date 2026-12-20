// @vitest-environment jsdom
// W099: reason chips reach ReasonChips, CoachComposedCard, and composeMeal.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/ai/typesafe", () => ({ systemOne: vi.fn(async () => null) }));
vi.mock("@/lib/foods/signals-client", () => ({ foodSignal: vi.fn(), sendFoodSignals: vi.fn() }));
import CoachComposedCard from "@/components/CoachComposedCard";
import ReasonChips from "@/components/meals/ReasonChips";
import { composeMeal, type ComposedMeal } from "@/lib/coach/compose";
import type { FoodHit } from "@/lib/coach/executors";
import { composedMealSchema } from "@/lib/coach/ui-blocks";
import { shownReasonChips } from "@/lib/meals/reason-chips";
import { inputsFor, openSnapshot } from "@/tests/helpers/open-snapshot";
afterEach(cleanup);
const ZERO = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const card = (extra: Partial<ComposedMeal> = {}): ComposedMeal => ({
  wish: "oatmeal", slot: null, flagged: [], fitsTarget: true, target: { kcal: 400, protein: 30, carbs: 50, fat: 10 },
  totals: { kcal: 234, protein: 4.9, carbs: 50.4, fat: 0.5 }, items: [{ name: "Oatmeal", foodRefId: "ref-1",
    catalogFoodRevisionId: null, grams: 180, kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3,
    macros: { kcal: 234, protein: 4.9, carbs: 50.4, fat: 0.5 }, verdict: "allowed" }], ...extra });
describe("W099: reason chips", () => {
  it("renders ReasonChips/CoachComposedCard (complete, incomplete, empty) and validates schema", () => {
    render(<ReasonChips reasons={["on_list", "eaten_often"]} />);
    expect([screen.getByText("You eat this often"), screen.getByText("Favorite")].every(Boolean)).toBe(true); cleanup();
    expect(render(<><ReasonChips /><ReasonChips reasons={[]} /></>).container.innerHTML).toBe("");
    render(<CoachComposedCard meal={card({ reasons: ["eaten_often"] })} tz="UTC" onAction={vi.fn()} />);
    expect(screen.getByText("You eat this often")).toBeTruthy(); cleanup();
    render(<CoachComposedCard tz="UTC" onAction={vi.fn()} meal={card({ fitsTarget: false, fitNote: null,
      incomplete: { reason: "No coherent plate holds every named food" }, totals: ZERO, reasons: ["on_list"],
      items: [{ name: "Turkey", foodRefId: "ref-1", catalogFoodRevisionId: null, grams: 0, kcalPer100g: 0,
        proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 0, macros: ZERO, verdict: "allowed" }] })} />);
    expect(screen.getByText("Favorite")).toBeTruthy(); cleanup();
    expect([shownReasonChips(["on_list", "bogus", "on_list"]),
      render(<CoachComposedCard meal={card()} tz="UTC" onAction={vi.fn()} />).container.querySelector("[data-reason-chips]"),
      composedMealSchema.parse(card({ reasons: ["on_list"] })).reasons,
      composedMealSchema.parse({ ...card(), reasons: ["eaten_often", "nope"] }).reasons,
      composedMealSchema.parse({ ...card(), reasons: "eaten_often" }).reasons])
      .toEqual([["on_list"], null, ["on_list"], ["eaten_often"], undefined]);
  });
  it("carries chips in composeMeal for open complete/incomplete meals and omits on closed", async () => {
    const chicken: FoodHit = { foodRefId: "3f1b1a2c-0000-4000-8000-0000000000c1", name: "Chicken breast, grilled",
      brand: null, prefStatus: null, kcalPer100g: 156.4, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6,
      catalogFoodRevisionId: null, allergenTags: [], category: null };
    const args = { wish: "chicken for dinner", target: { kcal: 650, protein: 45, carbs: 70, fat: 20 } };
    const profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] };
    const uRefs = async (_u: string, ids: readonly string[]) => Object.fromEntries(ids.map((id, i) =>
      [id, { foodRefId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, catalogFoodRevisionId: 1 }]));
    const ports = (chips: Record<string, ("eaten_often" | "on_list")[]> | null, universeRefs = uRefs) => {
      const open = inputsFor(openSnapshot());
      return { searchFoods: async (_u: string, q: string) => (q === "chicken" ? [chicken] : []), eatsNames: async () => [],
        pool: async () => ({}), poolRefs: async () => ({}), universeRefs,
        openWorld: async () => (chips ? { ...open, chips: Object.fromEntries(
          [...Object.keys(open.foods), chicken.foodRefId!].map((id) => [id, chips[id] ?? chips["*"] ?? []])) } : null) };
    };
    const [complete, draft, closed] = await Promise.all([
      composeMeal("u1", args, profile, ports({ "*": ["eaten_often"] })),
      composeMeal("u1", args, profile, ports({ [chicken.foodRefId!]: ["on_list"] }, async () => ({}))),
      composeMeal("u1", args, profile, { ...ports(null), pool: async () => ({}) })]);
    expect([complete.incomplete, complete.reasons, draft.incomplete !== undefined, draft.reasons, closed.reasons])
      .toEqual([undefined, ["eaten_often"], true, ["on_list"], undefined]);
  });
});
