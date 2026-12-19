/** A recipe preview stores no proof and throws `recipe_rules_unchecked` when rules cannot be read. */
import { beforeEach, expect, it, vi } from "vitest";
import { stubClient } from "./_support";
import { recipe } from "./fixture";

const m = vi.hoisted(() => ({ detail: vi.fn(), store: vi.fn(async () => ({ data: "preview-1", error: null })) }));
vi.mock("@/lib/server/targets", () => ({ activeProfile: vi.fn(async () => ({ id: "target-1", rev: 3,
  training_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 },
  rest_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 } })) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc: m.store }) }));
vi.mock("@/lib/server/recipe-candidates", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/recipe-candidates")>()), loadMarkedRecipeDetail: m.detail }));
vi.mock("@/lib/server/day-context", () => ({ loggedEntries: vi.fn(async () => []) }));
vi.mock("@/lib/recipes/slot-target", () => ({
  authoritativeSlotTarget: vi.fn(() => ({ kcal: 500, protein: 30, carbs: 50, fat: 15 })) }));
const { previewRecipe } = await import("@/lib/server/recipe-plan");
const { RecipeRulesUnchecked } = await import("@/lib/server/recipe-candidates");

let failing: { table: string; nth: number } | null = null; const reads = new Map<string, number>();
const client = stubClient((table) => {
  const n = (reads.get(table) ?? 0) + 1; reads.set(table, n);
  const error = failing?.table === table && failing.nth === n ? { message: "down" } : null;
  return { data: error ? null : [], error };
});
const unk = { verdict: "unknown" as const, reason: "This recipe could not be checked against your current food rules." };
const preview = () => previewRecipe(client, "user-1", "recipe-1", { date: "2026-10-06", slotId: "meal-2" })
  .catch((e: unknown) => e);
beforeEach(() => { failing = null; reads.clear(); m.store.mockClear(); m.detail.mockReset(); });

it("stores proof when readable and maps failed/unread rule reads to 422 recipe_rules_unchecked", async () => {
  const readable = () => m.detail.mockResolvedValue({ recipe: { ...recipe(), ruleMark: null,
    eligibility: { status: "eligible", reasons: [] } }, rulesFingerprint: "rules-1", preferenceFlags: [] });
  readable();
  expect(await preview()).toMatchObject({ previewId: "preview-1", ruleMark: null });
  expect(m.store).toHaveBeenCalledTimes(1);
  for (const [table, nth] of [["constraint_profiles", 1], ["user_dietary_profiles", 1],
    ["user_dietary_profiles", 2]] as const) {
    reads.clear(); m.store.mockClear(); readable(); failing = { table, nth };
    const fail = await preview();
    expect(fail).toBeInstanceOf(RecipeRulesUnchecked);
    expect(fail).toMatchObject({ status: 422, code: "recipe_rules_unchecked", ruleMark: unk });
    expect(m.store).not.toHaveBeenCalled();
  }
  failing = null; m.detail.mockResolvedValue({ recipe: { ...recipe(), ruleMark: unk,
    eligibility: { status: "unknown", reasons: [{ code: "rules_unavailable", message: unk.reason }] } }, rulesFingerprint: null });
  const unread = await preview();
  expect(unread).toBeInstanceOf(RecipeRulesUnchecked);
  expect(unread).toMatchObject({ status: 422, code: "recipe_rules_unchecked", ruleMark: unk });
  expect(m.store).not.toHaveBeenCalled();
});
