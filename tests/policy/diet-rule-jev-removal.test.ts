/** Phase 18 W2c: Jev comes off diet, religious and profile rules, failing closed. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { FACETS, type Facet } from "@/lib/foods/facet-vocabulary";
import type { FoodFacetJudgments } from "@/lib/foods/facets";
import { EMPTY_PROFILE, evaluatePolicy, resolvePolicyVerdict, type ConstraintProfile, type PolicyEvidence }
  from "@/lib/policy/constraints";
import { dietFacetOutcome } from "@/lib/policy/diet-evidence";
import { FACET_RULES, type PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { preferenceMarks } from "@/lib/policy/preference-marks";
import { PROFILE_DEFINITIONS } from "@/lib/policy/profiles/catalog";
import { activeConfirmedHardMarks } from "@/lib/policy/profiles/hard-rules";
import type { HardBasis } from "@/lib/policy/profiles/types";
import { PREFERENCE_FLAGS } from "@/lib/profile/onboarding-state";
import { baseVerdict, combineVerdicts, legacyVerdict } from "@/scripts/diet-rule-jev-impact-legacy";
import { judged, policyEv, readSource, sourceFiles } from "./_helpers";
import { makeRule } from "./profiles/_helpers";

vi.mock("@/lib/server/admin", () => ({ adminClient: () => { throw new Error("no client in tests"); } }));
const { accountImpact, accountLabel, assertReportArgs, databasePorts, impactTotals, readOnlyClient, runReport } =
  await import("@/scripts/diet-rule-jev-impact");

const AS_OF = new Date("2026-10-05T12:00:00Z");
const onlyJev = (p: Partial<PolicyEvidence> = {}) =>
  policyEv({ foodRefId: "ref-1", onEatsList: true, foodName: "Mystery snack mix", facetAction: "exclude", ...p });
const ev = (p: Partial<PolicyEvidence>) => evaluatePolicy(EMPTY_PROFILE, onlyJev(p));
const hard = (facet: string, hardBasis: HardBasis) => makeRule(facet, "p", { hardBasis });
const FACET_SET = new Set<string>(FACETS);
const HARD_FACETS = [...new Map([...PROFILE_DEFINITIONS.values()].flatMap((d) =>
  d.templates.filter((t) => t.strength === "never" && t.hardBasis !== null && FACET_SET.has(t.facet))
    .map((t) => [t.facet, t.hardBasis as HardBasis] as const))).entries()].sort(([a], [b]) => a.localeCompare(b));
let seed = 2;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const PS = [...Array.from({ length: 201 }, (_, i) => i / 200), ...Array.from({ length: 100 }, rnd)];

describe("acceptance 1: preference flags & hard-rule facets", () => {
  it("covers all preference flags and pins catalog hard-rule facets", () => {
    expect(Object.keys(FACET_RULES).sort()).toEqual([...PREFERENCE_FLAGS].sort());
    expect(HARD_FACETS.map(([f]) => f)).toEqual([
      "alcohol", "animal_product", "beef", "contains_dairy", "contains_egg", "contains_gluten",
      "contains_peanut", "contains_sesame", "contains_soy", "contains_tree_nut", "fish_seafood",
      "meat", "pork", "shellfish",
    ]);
  });

  it("never allows any preference flag or hard facet from Jev, and documents W2c shift", () => {
    for (const flag of PREFERENCE_FLAGS as readonly PolicyPreferenceFlag[]) {
      const facets = FACET_RULES[flag].map((r) => r.facet);
      for (const f of facets) {
        const e = onlyJev({ preferenceFlags: [flag], facets: judged([f], 0.99) });
        expect(legacyVerdict(EMPTY_PROFILE, e), `${flag}/${f}`).not.toBe("allowed");
        expect(evaluatePolicy(EMPTY_PROFILE, e).verdict, `${flag}/${f}`).toBe("unverified");
      }
      expect(ev({ preferenceFlags: [flag], facets: judged(facets, 0) }).verdict, flag).toBe("unverified");
      for (const p of PS) expect(ev({ preferenceFlags: [flag], facets: judged(facets, p) }).verdict).not.toBe("allowed");
      expect(ev({ preferenceFlags: [flag], facets: judged(facets, 0.99) }).marks?.some((m) => m.source === "jev")).toBe(false);
    }
    for (const flag of ["pescatarian", "no_pork", "no_beef"] as const) {
      const e = onlyJev({ preferenceFlags: [flag], facets: judged(FACET_RULES[flag].map((r) => r.facet), 0) });
      expect(legacyVerdict(EMPTY_PROFILE, e), flag).toBe("allowed");
      expect(evaluatePolicy(EMPTY_PROFILE, e).verdict, flag).toBe("unverified");
    }
    const omitted = onlyJev({ allergenTags: [], preferenceFlags: ["no_eggs"], facets: judged(["contains_egg"], 0.99) });
    expect(legacyVerdict(EMPTY_PROFILE, omitted)).toBe("blocked");
    expect(evaluatePolicy(EMPTY_PROFILE, omitted).verdict).toBe("unverified");

    for (const [facet, basis] of HARD_FACETS) {
      const rules = { items: [hard(facet, basis)], asOf: AS_OF };
      const e = (p: number) => onlyJev({ profileRules: rules, facets: judged([facet as Facet], p) });
      expect(legacyVerdict(EMPTY_PROFILE, e(0.99)), facet).toBe("blocked");
      expect(evaluatePolicy(EMPTY_PROFILE, e(0.99)).verdict, facet).toBe("unverified");
      expect(legacyVerdict(EMPTY_PROFILE, e(0)), facet).toBe("allowed");
      expect(evaluatePolicy(EMPTY_PROFILE, e(0)).verdict, facet).toBe("unverified");
      for (const p of PS) expect(evaluatePolicy(EMPTY_PROFILE, e(p)).verdict, `${facet}:${p}`).not.toBe("allowed");
    }
    const held = { level: "listed" as const, labelComplete: false, held: true as const };
    const rules = { items: [hard("fish_seafood", "religious")], asOf: AS_OF };
    expect(ev({ foodName: "Broccoli", profileRules: rules, allergenEvidence: { fish: held } }).verdict).toBe("unverified");
    expect(ev({ foodName: "Broccoli", profileRules: rules }).verdict).toBe("allowed");
  });
});

describe("acceptance 2: whole foods, Option A, starters, import graph & legacy split", () => {
  it("clears banana regardless of Jev, keeps class/Option A/starter rules", () => {
    const af = ["meat", "pork", "beef", "animal_product", "fish_seafood", "shellfish", "alcohol"] as const;
    const flags = ["vegetarian", "vegan", "pescatarian", "no_pork", "no_beef", "no_shellfish"] as const;
    for (const p of [undefined, 0, 0.5, 0.99]) {
      const facets = p === undefined ? {} : judged(af, p);
      for (const flag of flags) expect(ev({ foodName: "Banana, raw", preferenceFlags: [flag], facets }).verdict).toBe("allowed");
      for (const f of af) {
        expect(ev({ foodName: "Banana", facets, profileRules: { items: [hard(f, "religious")], asOf: AS_OF } }).verdict)
          .toBe("allowed");
      }
    }
    for (const [foodName, flag, exp] of [
      ["Salmon, cooked", "pescatarian", "allowed"], ["Chicken breast", "pescatarian", "blocked"],
      ["Eggs", "vegan", "blocked"], ["Eggs", "vegetarian", "allowed"],
      ["Sirloin steak", "no_pork", "allowed"], ["Shrimp", "kosher", "blocked"], ["Banana", "halal", "unverified"],
    ] as const) expect(ev({ foodName, preferenceFlags: [flag] }).verdict, foodName).toBe(exp);
    const lbl = (ingredientsText: string, extra: Partial<PolicyEvidence> = {}) =>
      ev({ foodName: "Rice crackers", ingredientsText, preferenceFlags: ["vegan"], ...extra }).verdict;
    expect(lbl("Water, rice flour, sunflower oil, salt.")).toBe("unverified");
    expect(lbl("Water, rice flour, natural flavor, salt.")).toBe("unverified");
    expect(lbl("Water, rice flour, honey, salt.")).toBe("blocked");
    expect(lbl("Water, rice flour, sunflower oil, salt.", { ingredientsTextIsLabel: false })).toBe("unverified");
    expect(dietFacetOutcome("animal_product", { foodName: "Corn tortilla", attestedFacets: { animal_product: "absent" } }))
      .toBe("absent");
    expect(dietFacetOutcome("animal_product", { foodName: "Corn tortilla" })).toBe("unknown");
    expect(dietFacetOutcome("animal_product", { foodName: "Whey protein powder", attestedFacets: { animal_product: "absent" } }))
      .toBe("present");
  });

  it("keeps Jev facets off rule modules/app imports and preserves legacy split", () => {
    const reads = (s: string) => /from "@\/lib\/foods\/facets"|FoodFacetJudgments|facetOutcome\(|\.facets\b|facetAction/.test(s);
    for (const f of ["lib/policy/diet-evidence.ts", "lib/policy/preference-marks.ts", "lib/policy/profiles/hard-rules.ts",
      "lib/policy/profiles/new-facets.ts", "lib/policy/profiles/rank-context.ts"]) expect(reads(readSource(f)), f).toBe(false);
    const constraints = readSource("lib/policy/constraints.ts");
    expect(constraints.split("\n").filter((l) => /\be\.facets\b|\be\.facetAction\b/.test(l))).toEqual([
      "  const enhanced = e.facetAction !== undefined || e.preferenceFlags !== undefined",
      "    || e.facets !== undefined || e.verifiedPreferenceFlags !== undefined",
    ]);
    expect(constraints).not.toMatch(/facetOutcome/);
    expect(sourceFiles(path.join(process.cwd(), "lib/policy"), /\.ts$/)
      .filter((f) => /facetOutcome\(/.test(readFileSync(f, "utf8"))).map((f) => path.relative(process.cwd(), f)))
      .toEqual(["lib/policy/facet-rules.ts"]);
    expect(["lib", "app", "components"].flatMap((d) => sourceFiles(path.join(process.cwd(), d), /\.ts$/))
      .filter((f) => /from "@\/scripts\//.test(readFileSync(f, "utf8")))).toEqual([]);

    const profiles: ConstraintProfile[] = [
      EMPTY_PROFILE, { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] }, { ...EMPTY_PROFILE, banned_categories: ["beans"] },
    ];
    const foods: Partial<PolicyEvidence>[] = [
      { foodName: "Banana" }, { foodName: "Chicken breast" }, { foodName: "Mystery snack mix" },
      { foodName: "Rice crackers", ingredientsText: "Water, rice flour, sunflower oil, salt." },
      { foodName: "Black beans", allergenTags: [] }, { foodName: "Whole milk", onEatsList: false },
    ];
    for (const p of profiles) for (const food of foods) {
      for (const flags of [[], ["vegan"], ["no_pork", "low_fodmap"], ["halal"]] as PolicyPreferenceFlag[][]) {
        for (const profileRules of [undefined, { items: [hard("meat", "religious")], asOf: AS_OF }]) {
          const e = onlyJev({ ...food, preferenceFlags: flags, profileRules });
          const r = resolvePolicyVerdict([...activeConfirmedHardMarks(profileRules, e), ...preferenceMarks(flags, new Set(), e)]);
          expect(evaluatePolicy(p, e).verdict).toBe(combineVerdicts(baseVerdict(p, e), r.verdict));
        }
      }
    }
  });
});

describe("acceptance 3: read-only impact report and client", () => {
  const USER = "11111111-2222-4333-8444-555555555555";
  const items = [1, 2, 3, 4].map((n, i) => ({ foodRefId: "abcd"[i], catalogFoodRevisionId: n }));
  const vegan = judged(["animal_product", "meat", "fish_seafood", "shellfish"], 0);
  const f = (foodName: string, facets: FoodFacetJudgments) => ({
    allergenTags: [], policyCategories: null, foodName, facets, noCook: null, onEatsList: true, onAvoidList: false, role: null,
  });
  const evidence: SuggestionEvidence = {
    status: "ready", preferenceFlags: ["vegan"],
    byIdentity: { "ref:a": f("Banana", vegan), "ref:b": f("Mystery snack mix", vegan),
      "ref:c": f("Granola clusters", vegan), "ref:d": f("Chicken breast", vegan) },
  };

  it("counts moves, handles unavailable accounts, and prints hashed counts only", async () => {
    const row = accountImpact({ userId: USER, items, unresolved: 1, favored: new Set(["c"]),
      profile: { ...EMPTY_PROFILE, profileRules: { items: [], asOf: AS_OF } }, evidence });
    expect(row).toMatchObject({
      account: accountLabel(USER), eatsFoods: 5, unresolved: 1, favoredFoods: 1, preferenceFlags: 1,
      allowedBefore: 4, allowedAfter: 1, allowedToUnverified: 2, favoredAllowedToUnverified: 1,
      allowedToBlocked: 1, unverifiedToAllowed: 0, blockedToAllowed: 0, evidenceUnavailable: false,
    });
    expect(impactTotals([row, row])).toMatchObject({
      accounts: 2, accountsLosingAllowedFoods: 2, allowedToUnverified: 4, favoredAllowedToUnverified: 2,
    });
    expect(accountImpact({ userId: USER, items, unresolved: 0, favored: new Set(), profile: EMPTY_PROFILE,
      evidence: { status: "unavailable", preferenceFlags: [], byIdentity: {} } }))
      .toMatchObject({ evidenceUnavailable: true, allowedToUnverified: 0 });
    const lines: string[] = [];
    await runReport({
      accounts: async () => [USER, "empty-account"],
      eatsItems: async (id) => (id === USER ? { items, unresolved: 0 } : { items: [], unresolved: 0 }),
      favored: async () => new Set(["c", "not-an-eats-food"]), profile: async () => EMPTY_PROFILE,
      evidence: async () => evidence,
    }, (line) => lines.push(line));
    expect(lines).toHaveLength(2);
    expect(accountLabel(USER)).toMatch(/^[0-9a-f]{12}$/);
    const out = lines.join("\n");
    expect(out).toContain(`"account":"${accountLabel(USER)}"`);
    for (const s of [USER, "Banana", "Mystery", "Granola", "Chicken", "ref:"]) expect(out).not.toContain(s);
    expect(JSON.parse(lines[0])).toMatchObject({ favoredFoods: 1, allowedToUnverified: 2 });
    expect(JSON.parse(lines[1]).totals).toMatchObject({ accounts: 1, allowedToUnverified: 2 });
  });

  it("refuses writes via args, source, readOnlyClient at any chain depth, and databasePorts", async () => {
    expect(() => assertReportArgs([])).not.toThrow();
    for (const flag of ["--production", "--fix", "--commit", "--write", "--review"]) {
      expect(() => assertReportArgs([flag]), flag).toThrow(/read-only/);
    }
    for (const file of ["scripts/diet-rule-jev-impact.ts", "scripts/diet-rule-jev-impact-legacy.ts"]) {
      expect(readSource(file), file).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
    }
    const calls: string[] = [];
    const builder: Record<string, unknown> = {
      then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [{ id: 1 }], error: null }).then(r),
    };
    for (const m of ["select", "eq", "in", "order", "range", "is", "maybeSingle", "insert", "update", "upsert", "delete", "rpc"]) {
      builder[m] = (..._a: unknown[]) => { calls.push(m); return builder; };
    }
    const db = readOnlyClient({ from: () => builder, rpc: () => calls.push("rpc"), auth: {}, storage: {} } as never);
    expect(await db.from("t").select("x").eq("a", 1).order("a").range(0, 9)).toEqual({ data: [{ id: 1 }], error: null });
    expect(calls).toEqual(["select", "eq", "order", "range"]);
    for (const m of ["insert", "update", "upsert", "delete"] as const) {
      expect(() => (db.from("user_food_prefs") as never as Record<string, () => void>)[m](), m).toThrow(/read-only/);
    }
    for (const m of ["insert", "update", "upsert", "delete", "rpc"]) {
      const c1 = db.from("user_food_prefs").select("food_ref_id").eq("user_id", "u") as never as Record<string, () => unknown>;
      const c2 = (db.from("t").select("x").eq("a", 1).order("a") as never as
        { range: (a: number, b: number) => Record<string, () => unknown> }).range(0, 9);
      expect(() => c1[m](), m).toThrow(/read-only/);
      expect(() => c2[m](), m).toThrow(/read-only/);
    }
    expect(() => db.rpc("anything" as never)).toThrow(/read-only/);
    expect(() => db.auth).toThrow(/read-only/);
    expect(() => db.storage).toThrow(/read-only/);
    expect(calls.some((c) => /insert|update|upsert|delete|rpc/.test(c))).toBe(false);

    const pCalls: string[] = [];
    const data: Record<string, unknown[]> = {
      user_settings: [{ user_id: USER }], user_food_prefs: [{ food_ref_id: "a" }, { food_ref_id: "u" }],
      food_refs: [{ id: "a", kind: "catalog", catalog_food_id: 9, user_food_id: null, user_foods: null },
        { id: "u", kind: "user", catalog_food_id: null, user_food_id: "uf", user_foods: { id: "uf", user_id: USER } }],
      catalog_food_revisions: [{ id: 90, catalog_food_id: 9 }], favorites_foods: [{ food_ref_id: "a" }],
    };
    const raw = { from: (t: string) => {
      const c: Record<string, unknown> = {
        then: (r: (v: unknown) => unknown) => Promise.resolve({ data: data[t] ?? [], error: null }).then(r),
      };
      for (const m of ["select", "eq", "in", "is", "order", "range", "insert", "update", "upsert", "delete"]) {
        c[m] = () => { pCalls.push(`${t}.${m}`); return c; };
      }
      return c;
    } };
    const ports = databasePorts(raw as never);
    expect(await ports.accounts()).toEqual([USER]);
    expect(await ports.eatsItems(USER)).toEqual({
      unresolved: 0, items: [{ foodRefId: "a", catalogFoodRevisionId: 90 }, { foodRefId: "u", catalogFoodRevisionId: null }],
    });
    expect([...await ports.favored(USER)]).toEqual(["a"]);
    expect(pCalls.some((c) => /\.(insert|update|upsert|delete)$/.test(c))).toBe(false);
  });
});
