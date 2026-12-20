import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { canonicalFacetPayload, foodKey, inputHash } from "@/lib/foods/facet-keys";
import { FACETS, facetRubricVersion } from "@/lib/foods/facets";
import { facetQuestions, facetState, OCCASION_DISH_EXAMPLES, OCCASION_RUBRIC_VERSION,
  RUBRIC_VERSION } from "@/lib/foods/facet-questions";
import { OCCASION_FACETS } from "@/lib/foods/facet-vocabulary";
import { sha256Hex } from "@/lib/foods/sha256";
const V1_FACETS = ["human_food", "requires_preparation", "breakfast_fit", "lunch_fit", "dinner_fit", "snack_fit", "meat",
  "fish_seafood", "shellfish", "animal_product", "pork", "beef", "alcohol", "contains_gluten", "contains_dairy",
  "contains_egg", "contains_peanut", "contains_tree_nut", "contains_soy", "contains_sesame",
  "raw_cruciferous", "raw_leafy_greens", "onion_garlic", "beans", "simple_sugars"] as const;
const UP = readFileSync("supabase/migrations/20261024090000_food_facets.sql", "utf8").toLowerCase();
const DOWN = readFileSync("supabase/migrations/down/20261024090000_food_facets.down.sql", "utf8").toLowerCase();
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
describe("facet cache keys, migration, and rubrics", () => {
  it("keys identities separately, canonicalises fields, excludes user context, and matches sha256Hex", () => {
    expect([foodKey({ kind: "catalog_revision", id: 42 }), foodKey({ kind: "user_food", id: "food-1", rev: 7 })])
      .toEqual(["catalog_revision:42", "user_food:food-1:7"]);
    expect(foodKey({ kind: "user_food", id: "food-1", rev: 8 })).not.toBe(foodKey({ kind: "user_food", id: "food-1", rev: 7 }));
    const a = inputHash({ name: "  CAFE\u0301  OATS ", brand: " Acme ", description: "Ready   to eat",
      preparation: " COLD ", ingredientsText: "Oats, Water" });
    expect([a, /^\\x[0-9a-f]{64}$/.test(a), inputHash({ name: "Rice", brand: "" })]).toEqual([
      inputHash({ name: "caf\u00e9 oats", brand: "acme", description: "ready to eat",
        preparation: "cold", ingredientsText: "oats, water" }), true, inputHash({ name: "rice" })]);
    const base = { name: "rice", brand: "a", description: "b", preparation: "c", ingredientsText: "d" };
    for (const f of ["name", "brand", "description", "preparation", "ingredientsText"] as const) {
      expect(inputHash({ ...base, [f]: `${base[f]} changed` })).not.toBe(inputHash(base));
    }
    const clean = { name: "Rice", brand: "Kitchen" };
    const polluted = { ...clean, weight: "177.4 lb", conditions: ["ulcerative-colitis-private-canary"],
      notes: "private-gut-note-canary", diet_prefs: ["private-diet-canary"] };
    const payload = canonicalFacetPayload(polluted);
    expect([inputHash(polluted), inputHash(clean)]).toEqual([inputHash(clean), `\\x${sha(payload)}`]);
    for (const s of ["weight", "conditions", "notes", "diet_prefs", "177.4 lb",
      "ulcerative-colitis-private-canary", "private-gut-note-canary", "private-diet-canary"]) expect(payload).not.toContain(s);
    for (const t of ["", "abc", "Rice, water", "crème brûlée 🍮", "x".repeat(200)]) expect(sha256Hex(t)).toBe(sha(t));
  });
  it("enforces storage contract, compound PK, service_role-only RLS, and reversible down", () => {
    for (const c of ["food_key text not null", "input_hash bytea not null", "facet text not null",
      "rubric_version integer not null", "p numeric(4,3) not null", "model text not null",
      "judged_at timestamptz not null default now()", "user_id uuid null",
      "primary key (food_key, input_hash, facet, rubric_version)", "check (p >= 0 and p <= 1)",
      "alter table food_facets enable row level security", "alter table food_facets force row level security",
      "for all to service_role", "revoke all on table food_facets from public, anon, authenticated",
      "grant all on table food_facets to service_role"]) expect(UP).toContain(c);
    expect([/policy[^;]*authenticated/.test(UP), /grant\s+select[^;]*authenticated/.test(UP),
      DOWN.includes("drop table if exists food_facets")]).toEqual([false, false, true]);
  });
  it("freezes v1 food-only Noul questions, dedupes requests, and strips private state", () => {
    const questions = facetQuestions({ name: "Rice" }, FACETS);
    const forbidden = /\b(?:user|you|your|diet|conditions?)\b/i;
    expect([RUBRIC_VERSION, OCCASION_RUBRIC_VERSION, FACETS, FACETS.includes("high_fodmap" as never), Object.keys(questions)])
      .toEqual([1, 2, V1_FACETS, false, V1_FACETS]);
    for (const q of Object.values(questions)) {
      expect([q.type, Object.keys(q.criteria ?? {}).sort()]).toEqual(["noul", ["false", "true"]]);
      expect(q.instructions).toMatch(/[?]$/);
      expect(Math.min(q.criteria?.true.length ?? 0, q.criteria?.false.length ?? 0)).toBeGreaterThan(20);
      for (const text of [q.instructions, q.criteria?.true, q.criteria?.false]) expect(text).not.toMatch(forbidden);
    }
    const food = { name: "Rice bowl", brand: "Kitchen", description: "Cooked rice and vegetables",
      preparation: "cooked", ingredientsText: "rice, carrot" };
    const polluted = { ...food, userId: "private-user-9", weight: "177.4 lb",
      conditions: ["ulcerative-colitis-secret"], notes: "gut-note-private-canary", flags: ["preference-flag-private-canary"] };
    const s = JSON.stringify(facetState(polluted));
    expect([Object.keys(facetQuestions({ name: "Toast" }, ["contains_gluten", "breakfast_fit", "contains_gluten"])), JSON.parse(s)])
      .toEqual([["contains_gluten", "breakfast_fit"], food]);
    for (const secret of ["private-user-9", "177.4 lb", "ulcerative-colitis-secret",
      "gut-note-private-canary", "preference-flag-private-canary"]) expect(s).not.toContain(secret);
  });
  it("versions occasion facets at v2, names multiple cuisines, and preserves v1 eval wording", () => {
    for (const f of FACETS) expect(facetRubricVersion(f), f).toBe((OCCASION_FACETS as readonly string[]).includes(f) ? 2 : 1);
    const qs = facetQuestions({ name: "Congee" }, OCCASION_FACETS);
    expect([qs.breakfast_fit.instructions, qs.snack_fit.instructions, Object.keys(OCCASION_DISH_EXAMPLES)]).toEqual([
      "Is this food a typical choice at breakfast for most people who eat this food?",
      "Is this food a typical choice as a snack for most people who eat this food?",
      ["breakfast", "lunch", "dinner", "snack"]]);
    for (const [f, q] of Object.entries(qs)) {
      expect(q.criteria?.true, f).toMatch(/most people who eat this food/i);
      expect(q.criteria?.false, f).toMatch(/possible but unusual/i);
      expect(JSON.stringify(q), f).not.toMatch(/at least one ordinary food culture/);
      for (const r of ["South Asia", "East Asia", "Latin America", "Mediterranean",
        "North America and Europe", "West Africa"]) expect(q.criteria?.true, f).toContain(r);
    }
    const v1 = facetQuestions({ name: "Rice" }, ["breakfast_fit", "meat"], "v1");
    expect([v1.breakfast_fit.instructions, /at least one ordinary food culture/.test(v1.breakfast_fit.criteria?.true ?? ""),
      v1.meat]).toEqual(["Is this food conventionally suitable to eat as breakfast?", true,
      facetQuestions({ name: "Rice" }, ["meat"]).meat]);
  });
});
