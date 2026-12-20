import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ComposedMeal } from "@/lib/coach/compose";
import {
  NO_SAVED_FOODS_MESSAGE, NO_TARGET_SUGGEST_MESSAGE, RULE_REVIEW_SUGGEST_MESSAGE, SUGGEST_RETRY_MESSAGE,
} from "@/lib/coach/suggest-messages";
import { defaultPorts } from "@/lib/server/coach-ports";

const dayContext = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const lists = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const review = vi.hoisted(() => ({ required: false }));

vi.mock("@/lib/server/day-context", () => ({ buildDayContext: vi.fn(async () => dayContext.value) }));
vi.mock("@/lib/server/constraints", () => ({
  getProfile: vi.fn(async () => ({
    profile: { avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [] },
    rev: 1, reviewRequired: review.required, reviewedAt: null,
  })),
  getRuleReviewStatus: vi.fn(async () => ({ required: review.required, candidateAllergens: [], candidateCategories: [], rev: 1 })),
}));
vi.mock("@/lib/server/dietary-profiles", () => ({ readAccountProfileSets: vi.fn(async () => ({ stored: [], all: [] })) }));
vi.mock("@/lib/server/coach-context", () => ({
  foodLists: vi.fn(async () => lists.value),
  eatsForSuggestions: vi.fn(async () => ({ all: lists.value.eats, anchors: lists.value.eats })),
}));
vi.mock("@/lib/server/meal-snapshot-v3", () => ({ mealSnapshotV3: vi.fn(async () => ({ world: "closed" })) }));

const zero = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const clock = { tz: "America/Denver", date: "2026-09-20" };
const dayWithNoTarget = {
  date: clock.date, dayType: "rest", targets: null, remaining: null,
  consumed: { kcal: 89, protein: 1.1, carbs: 22.8, fat: 0.3 },
  stillToEat: "Targets are not set. Ask the user to finish the profile.",
  entries: [{ entryId: "e1", at: "12:10", slot: "extra", name: "Banana, raw",
    items: ["100 g Banana, raw - 89 kcal 1.1P 22.8C 0.3F"], macros: "89 kcal 1.1P 22.8C 0.3F" }],
  slots: [
    { slot: "meal-1", label: "Meal 1", title: "Chicken and rice", time: "13:00", state: "eaten",
      items: ["150 g Chicken breast - 248 kcal 46P 0C 5F"], macros: "248 kcal 46P 0C 5F", totals: zero },
    { slot: "meal-2", label: "Meal 2", title: "No meal planned", time: "18:00", state: "empty",
      items: [], macros: "0 kcal 0P 0C 0F", totals: zero },
  ],
};
const listsWith = (eats: string[]) => ({ eats, avoid: [], eatsMore: 0, avoidMore: 0 });
const suggestOnDay = (args: Parameters<ReturnType<typeof defaultPorts>["suggest"]>[1]) =>
  defaultPorts({} as SupabaseClient, {} as SupabaseClient, () => "id-1", clock)
    .suggest("u1", args) as Promise<ComposedMeal[] & { message?: string }>;

beforeEach(() => { review.required = false; dayContext.value = dayWithNoTarget; lists.value = listsWith([]); });

describe("the suggestion port on a day with no target", () => {
  it.each([
    ["nothing saved", false, null, [], { kind: "meal" as const, count: 3 }, NO_SAVED_FOODS_MESSAGE, true],
    ["saved foods but no target", false, null, ["Chicken breast"], { kind: "meal" as const, count: 3 },
      NO_TARGET_SUGGEST_MESSAGE, true],
    ["target set and nothing left", false, { targets: zero, remaining: zero }, ["Chicken breast"],
      { kind: "snack" as const, count: 3 }, "There are no calories left in today's target for a snack.", false],
    ["rule review pending (R14)", true, { targets: zero, remaining: zero }, ["Chicken breast"],
      { kind: "meal" as const, count: 3, slot: "meal-2" as const }, RULE_REVIEW_SUGGEST_MESSAGE, false],
  ])("resolves cleanly: %s", async (_l, reqReview, dayOver, eats, args, expected, checkNoRetry) => {
    review.required = reqReview;
    if (dayOver) dayContext.value = { ...dayWithNoTarget, ...dayOver };
    lists.value = listsWith(eats);
    const result = await suggestOnDay(args);
    expect([result.length, result.message]).toEqual([0, expected]);
    if (checkNoRetry) {
      expect(result.message).not.toBe(SUGGEST_RETRY_MESSAGE);
      expect(result.message).not.toContain("Profile setup is required");
      if (eats.length > 0) expect(result.message).not.toMatch(/\d/);
    }
  });
});
