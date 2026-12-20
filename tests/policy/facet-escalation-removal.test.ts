/** Phase 18 W2a: Jev comes off the allergy path, failing closed. */
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { logCommitPolicyIssues, RULES_UNREADABLE_MESSAGE } from "@/lib/coach/log-policy";
import { suggestionFoodIdentity } from "@/lib/coach/suggest-policy";
import { allergenFinding, mergeEvidence, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import { HELD_ALLERGEN_TEXT, isDeterministicListed, storedEvidenceFromRow } from "@/lib/policy/allergen-holds";
import { EMPTY_PROFILE, evaluatePolicy, type PolicyEvidence } from "@/lib/policy/constraints";
import { recipeEligibility } from "@/lib/recipes/eligibility";
import { recordAllergenEvidence } from "@/lib/server/allergen-evidence";
import type { EvidenceRow } from "@/scripts/allergen-evidence-repair";
import { COMPLETE_LABEL as CL, judged, mockDb, policyEv, readSource, recipeLine, singleRecipe, sourceFiles }
  from "./_helpers";

vi.mock("@/lib/server/admin", () => ({ adminClient: () => { throw new Error("no client in tests"); } }));
const { heldCountsByAllergen, planRederive, reviewReplacement, assertHoldsWriteTarget } =
  await import("@/scripts/allergen-jev-holds");

const DAIRY = { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] };
const facet = (p: number) => judged(["contains_dairy"], p);
const JEV: StoredAllergenEvidence = storedEvidenceFromRow({ level: "listed", labelComplete: false, source: "jev" });
const ev = (p: Partial<PolicyEvidence>) => policyEv({ category: [], ...p });
const verdict = (p: Partial<PolicyEvidence>) => evaluatePolicy(DAIRY, ev(p)).verdict;
const fixA = (p: number) => ev({ foodName: "Mystery snack mix", facets: facet(p) });
const fixA2 = (p: number, extra: Partial<PolicyEvidence> = {}) => ev({
  foodName: "Mystery snack mix", facets: facet(p), allergenEvidence: { dairy: JEV }, ingredientsText: CL, ...extra,
});
const logItem = (rev: number | null) => ({
  id: "00000000-0000-4000-8000-000000000001", seq: 1, food_ref_id: "food-ref-1",
  food_revision_id: rev, qty: 100, unit: "g", grams: 100,
}) as const;
const jevRow = (food_key: string, updated_at = "2026-10-05T00:00:00Z"): EvidenceRow => ({
  food_key, allergen: "dairy", level: "listed", label_complete: false, source: "jev", user_id: null, updated_at,
});

describe("Fixtures A, A2, A3, B, C", () => {
  it("A, A2, A3: Jev facets and held rows never allow or emit source='jev'", async () => {
    const a = evaluatePolicy(DAIRY, fixA(0.99));
    expect(a.verdict).toBe("unverified");
    expect(a.allergens).toEqual([expect.objectContaining({ allergen: "dairy", outcome: "unknown" })]);

    const a2 = evaluatePolicy(DAIRY, fixA2(0.99));
    expect(a2.verdict).toBe("unverified");
    expect(a2.allergens).toEqual([{ allergen: "dairy", outcome: "unknown", text: HELD_ALLERGEN_TEXT, checkable: false }]);
    expect(verdict({ foodName: "Chicken breast" })).toBe("allowed");
    expect(verdict({ foodName: "Chicken breast", allergenEvidence: { dairy: JEV } })).toBe("unverified");
    expect(evaluatePolicy(DAIRY, fixA2(0.99, { checkedAllergens: ["dairy"] })).verdict).toBe("unverified");
    expect(mergeEvidence(JEV, { level: "not_listed", labelComplete: true }))
      .toEqual({ level: "listed", labelComplete: true, held: true });

    const w2 = mockDb({ defaultRows: [jevRow("catalog_revision:7")] });
    await recordAllergenEvidence(w2.client, [{
      foodKey: "catalog_revision:7", userId: null, ingredientsText: CL, labelComplete: true, foodName: "Mystery snack mix",
    }]);
    expect(w2.rows.find((r) => r.allergen === "dairy")).toMatchObject({ level: "listed", source: "jev" });

    expect(evaluatePolicy(DAIRY, fixA(0.97)).verdict).toBe("unverified");
    const item = logItem(467);
    const id = suggestionFoodIdentity({ foodRefId: item.food_ref_id, catalogFoodRevisionId: item.food_revision_id });
    expect(logCommitPolicyIssues(DAIRY, [item], [ev({ foodRefId: "food-ref-1", foodName: "Mystery snack mix" })], {
      status: "ready", preferenceFlags: [],
      byIdentity: { [id]: { allergenTags: null, policyCategories: [], facets: facet(0.97),
        noCook: null, onEatsList: false, onAvoidList: false, role: null } },
    } as never)).toEqual([{ path: "items.0", message: "unverified:allergen:dairy" }]);

    const w3 = mockDb();
    await recordAllergenEvidence(w3.client, [{
      foodKey: "catalog_revision:8", userId: null, ingredientsText: null, labelComplete: false, foodName: "Mystery snack mix",
    }]);
    expect(w3.rows.length).toBeGreaterThan(0);
    expect(w3.rows.some((r) => r.source === "jev")).toBe(false);
    expect(w3.rows.find((r) => r.allergen === "dairy")).toMatchObject({ level: "no_evidence" });
  });

  it("B & C: deterministic absence allows; name-matching hold blocks and plans re-derive", async () => {
    for (const extra of [
      { foodName: "Rice crackers", ingredientsText: CL },
      { foodName: "Rice crackers", allergenEvidence: { dairy: { level: "not_listed" as const, labelComplete: true } } },
      { foodName: "Chicken breast" },
      { foodName: "Rice crackers", ingredientsText: CL, facets: facet(0.99) },
    ]) expect(verdict(extra)).toBe("allowed");

    const WHEY = "Whey protein powder";
    expect(verdict({ foodName: WHEY, allergenEvidence: { dairy: JEV } })).toBe("blocked");
    expect(allergenFinding("dairy", { stored: JEV, foodName: WHEY })).toMatchObject({ outcome: "present", text: "Contains dairy" });
    const row = jevRow("catalog_revision:42");
    expect(planRederive([row], () => ({ foodName: WHEY, ingredientsText: null, tags: [] })))
      .toEqual([{ foodKey: "catalog_revision:42", allergen: "dairy", userId: null, updatedAt: row.updated_at }]);
    const rederived = storedEvidenceFromRow({ level: "listed", labelComplete: false, source: "ingredients" });
    expect(isDeterministicListed(rederived)).toBe(true);
    expect(verdict({ allergenEvidence: { dairy: rederived } })).toBe("blocked");
    const w = mockDb({ defaultRows: [row] });
    await recordAllergenEvidence(w.client, [
      { foodKey: "catalog_revision:42", userId: null, ingredientsText: null, labelComplete: false, foodName: WHEY },
    ]);
    expect(w.rows.find((r) => r.allergen === "dairy")).toMatchObject({ level: "listed", source: "jev" });
    const held = jevRow("catalog_revision:43", "t");
    expect(planRederive([held], () => ({ foodName: "Mystery snack mix", ingredientsText: null, tags: [] }))).toEqual([]);
    expect(planRederive([held], () => undefined)).toEqual([]);
  });
});

describe("property: fixtures A and A2 never allow across [0, 1]", () => {
  let seed = 18;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const ps = [...Array.from({ length: 1001 }, (_, i) => i / 1000),
    ...Array.from({ length: 500 }, rnd), 0.051, 0.0505, 1 - Number.EPSILON];

  it.each<[string, (p: number) => PolicyEvidence]>([
    ["A", fixA], ["A2", fixA2],
    ["A2 with check", (p) => fixA2(p, { checkedAllergens: ["dairy"] })],
    ["A2 on whole food", (p) => fixA2(p, { foodName: "Chicken breast", ingredientsText: null })],
  ])("%s", (_n, build) => {
    for (const p of ps) expect(evaluatePolicy(DAIRY, build(p)).verdict, `p=${p}`).not.toBe("allowed");
  });
});

describe("identity, unread evidence port, holds script, and import graph", () => {
  it("never clears branded/packaged whole foods and marks failed/held log reads", () => {
    const recipe = singleRecipe([recipeLine(1, "hard-boiled eggs")]);
    const st = (extra: Record<string, unknown>) => recipeEligibility(recipe, {
      profile: DAIRY,
      evidenceBySeq: { 1: { foodName: "Egg, whole, cooked, hard-boiled", category: [], facets: facet(0.11), ...extra } } as never,
    }).status;
    expect(st({})).toBe("eligible");
    expect(st({ foodBrand: "BrandCo" })).not.toBe("eligible");
    expect(st({ packaged: true })).not.toBe("eligible");
    const loader = readSource("lib/server/recipe-candidates.ts");
    for (const pat of [/foodBrand: row\.brand \?\? null/, /packaged: isPackagedCatalogSource\(revisionSource\(row\)\)/]) {
      expect(loader).toMatch(pat);
    }
    expect(loader).toContain("catalog_foods(source)");
    for (const extra of [{ foodBrand: "BrandCo" }, { packaged: true }]) {
      expect(verdict({ foodName: "Chicken breast", ...extra })).not.toBe("allowed");
    }

    const item = logItem(null);
    const base = ev({ foodRefId: "food-ref-1", foodName: "Chicken breast", allergenTags: [] });
    expect(evaluatePolicy(DAIRY, base).verdict).toBe("allowed");
    expect(logCommitPolicyIssues(DAIRY, [item], [base], { status: "unavailable", preferenceFlags: [], byIdentity: {} } as never))
      .toEqual([{ path: "items.0", message: RULES_UNREADABLE_MESSAGE }]);
    const id = suggestionFoodIdentity({ foodRefId: "food-ref-1", catalogFoodRevisionId: null });
    expect(logCommitPolicyIssues(DAIRY, [item], [base], {
      status: "ready", preferenceFlags: [],
      byIdentity: { [id]: { allergenTags: [], policyCategories: [], facets: {}, allergenEvidence: { dairy: JEV },
        foodName: "Chicken breast", noCook: null, onEatsList: false, onAvoidList: false, role: null } },
    } as never)).toEqual([{ path: "items.0", message: `unverified:dairy:${HELD_ALLERGEN_TEXT}` }]);
    for (const profile of [EMPTY_PROFILE, DAIRY]) {
      const issues = logCommitPolicyIssues(profile, [item, { ...item, seq: 2 }], [base, base],
        { status: "unavailable", preferenceFlags: [], byIdentity: {} } as never);
      expect(issues.map((i) => i.path)).toEqual(["items.0", "items.1"]);
    }
  });

  it("holds script counts, reviews deterministically, protects prod writes, and keeps W022 holds", () => {
    const b = { label_complete: false, user_id: null, updated_at: "t" };
    expect(heldCountsByAllergen([
      { ...b, food_key: "a", allergen: "dairy", level: "listed", source: "jev" },
      { ...b, food_key: "b", allergen: "milk", level: "listed", source: "jev" },
      { ...b, food_key: "c", allergen: "gluten", level: "listed", source: "jev" },
      { ...b, food_key: "d", allergen: "dairy", level: "listed", source: "ingredients" },
      { ...b, food_key: "e", allergen: "dairy", level: "no_evidence", source: "legacy" },
    ])).toEqual({ dairy: 2, gluten: 1 });
    const rev = (a: string, foodName: string, extra = {}) =>
      reviewReplacement(a, { ingredientsText: null, labelComplete: false, tags: null, foodName, ...extra });
    expect(rev("dairy", "Mystery snack mix")).toBeNull();
    expect(rev("dairy", "Chicken breast")).toBeNull();
    expect(rev("dairy", "Rice crackers", { ingredientsText: CL, labelComplete: true }))
      .toEqual({ level: "not_listed", labelComplete: true });
    expect(rev("gluten", "Crackers", { tags: ["wheat"] })).toMatchObject({ level: "listed" });
    for (const name of ["Rice, white, long-grain, regular, enriched, cooked",
      "Fish, tuna, light, canned in water, drained solids", "Soup, HEALTHY CHOICE Chicken and Rice Soup, canned"]) {
      expect(rev("gluten", name)).toBeNull();
    }
    const prod = "https://fivatgdpuenszxxnijpc.supabase.co";
    for (const args of [[], ["--rederive", "--production"], ["--review", "--dry-run"]]) {
      expect(() => assertHoldsWriteTarget(args, prod)).not.toThrow();
    }
    for (const [args, url, re] of [
      [["--rederive"], prod, /without --production/], [["--review"], "not a url", /cannot identify/],
      [["--production"], prod, /only applies/], [["--review", "--dry-run", "--production"], prod, /writes nothing/],
      [["--dry-run"], prod, /only applies with --review/], [["--rederive", "--dry-run"], prod, /only applies/],
    ] as const) expect(() => assertHoldsWriteTarget([...args], url)).toThrow(re);
  });

  it("import graph: no Jev facet reaches an allergen decision in lib/policy", () => {
    const sources = new Map(sourceFiles(path.join(process.cwd(), "lib/policy"), /\.ts$/)
      .map((f) => [path.relative(process.cwd(), f), readSource(path.relative(process.cwd(), f))]));
    const reads = (s: string) => /from "@\/lib\/foods\/facets"|FoodFacetJudgments|facetOutcome|allergen-write-guard/.test(s);
    for (const f of ["lib/policy/allergens.ts", "lib/policy/whole-foods.ts", "lib/policy/whole-food-classes.ts",
      "lib/policy/label-completeness.ts", "lib/policy/lookup-evidence.ts", "lib/policy/pregnancy-tuna.ts"]) {
      expect(sources.has(f), f).toBe(true);
      expect(reads(sources.get(f)!), f).toBe(false);
    }
    expect([...sources.entries()].filter(([, s]) => reads(s)).map(([f]) => f).sort())
      .toEqual(["lib/policy/constraints.ts", "lib/policy/facet-rules.ts"]);
    const constraints = sources.get("lib/policy/constraints.ts")!;
    const start = constraints.indexOf("function allergenFindings(");
    expect(start).toBeGreaterThan(0);
    expect(constraints.slice(start, constraints.indexOf("\n}\n", start))).not.toMatch(/facets/);
    const allergens = sources.get("lib/policy/allergens.ts")!;
    for (const fn of ["export function deriveEvidence(", "export function allergenFinding(", "export function evidenceFromInputs("]) {
      const idx = allergens.indexOf(fn);
      expect(idx, fn).toBeGreaterThan(0);
      expect(allergens.slice(idx, allergens.indexOf("{\n", allergens.indexOf("): ", idx))), fn).not.toMatch(/facets/);
    }
  });
});
