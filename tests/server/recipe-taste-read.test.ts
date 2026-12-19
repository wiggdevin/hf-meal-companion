import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { recipe } from "../recipes/fixture";
import { makeFakeSupabase } from "./_helpers";
const state = vi.hoisted(() => ({ fail: new Set<string>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/recipe-catalog/repository", () => ({ getPinnedRecipeRevisions: vi.fn(),
  searchCatalog: vi.fn(async () => [recipe()]), getCatalogRecipe: vi.fn(async () => recipe()) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/policy-profile", () => ({
  readPolicyProfile: vi.fn(async () => ({ profile: EMPTY_PROFILE, rev: 1, instances: [] })) }));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));
const fake = () => makeFakeSupabase({}, { onQuery: (s) => {
  const error = state.fail.has(s.table) ? { message: "synthetic outage" } : null;
  if (s.mode === "maybeSingle") return { data: null, error };
  const data = error ? null : s.table === "catalog_food_revisions" ? [1, 2].map((id) => ({ id, catalog_food_id: id,
    description: `Food ${id}`, brand: null, category: "legumes", prep_state: "cooked", policy_categories: [],
    catalog_ingredients: [], catalog_portions: [] })) : [];
  return { data, error }; } });
vi.mock("@/lib/server/admin", () => ({ adminClient: () => fake() }));
const { loadMarkedRecipeCandidates, loadRecipeCandidates, TASTE_DEADLINE_MS } = await import("@/lib/server/recipe-candidates");
const TASTE = { values: { "food 1": { base: 1 } }, alias: { "1": "food 1" } }, never = () => new Promise<never>(() => {});
beforeEach(() => { state.fail.clear(); vi.useRealTimers(); });
describe("R3: the taste read is bounded", () => {
  it("passes a prompt read through to the planner's input", async () => {
    expect((await loadRecipeCandidates(fake(), "u", { query: "", limit: 3 }, new Date(), async () => TASTE)).taste).toEqual(TASTE); });
  it("ranks without taste when the read has not answered by the deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const plain = loadRecipeCandidates(fake(), "u", { query: "", limit: 3 }, new Date(), never);
    const marked = loadMarkedRecipeCandidates(fake(), "u", { query: "", limit: 3 }, new Date(), never);
    await vi.advanceTimersByTimeAsync(TASTE_DEADLINE_MS); const [a, b] = await Promise.all([plain, marked]);
    expect(a.taste).toBeUndefined(); expect(a.candidates.length).toBeGreaterThan(0);
    expect(b.candidates.length).toBeGreaterThan(0); });
  it("never puts the taste input on the marked result the search route answers from", async () => {
    const res = await loadMarkedRecipeCandidates(fake(), "u", { query: "", limit: 3 }, new Date(), async () => TASTE);
    expect(JSON.stringify(res)).not.toMatch(/"alias"|"values"|food 1/); }); });
