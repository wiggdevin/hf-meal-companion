import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { POLICY_CATEGORY_KEYS } from "@/lib/catalog/category-map";
import { dbFood } from "@/lib/food-db";
import { EXCLUDED } from "@/lib/foods/universe/data/excluded";
import { PACKS } from "@/lib/foods/universe/data/packs";
import { ALLERGEN_KEYS, universePolicyEvidence } from "@/lib/foods/universe/derive";
import { UNIVERSE, UNIVERSE_HASH, UNIVERSE_VERSION, universeContentHash } from "@/lib/foods/universe/manifest";
import { CUISINES, SENSORY_TAGS, TIERS } from "@/lib/foods/universe/vocabulary";
import { admissionEvidence } from "@/lib/foods/world/admission";
import { ALLERGEN_RULES, deriveEvidence } from "@/lib/policy/allergens";
import { EMPTY_PROFILE, evaluatePolicy } from "@/lib/policy/constraints";
import { macroKcal } from "@/lib/scaling";
import { MATRIX_SPLIT, RULE_PROFILES, universeVerdict } from "@/tests/helpers/universe-matrix";
import { UNIVERSE_ITEMS as derived, walkFiles } from "./_priors_helpers";

const EXCLUDED_GROUPS = new Set(["sweet", "drink", "condiment", "supplement", "meal"]), BRAND = /\b(?!USDA\b)[A-Z]{3,}\b/;
describe("universe v1 identity, data, packs, admission, and inertness", () => {
  it("holds 250-600 unique generic SR Legacy items with a pinned receipt", () => {
    expect(UNIVERSE.length >= 250 && UNIVERSE.length <= 600).toBe(true);
    expect([derived.length, new Set(UNIVERSE.map((e) => e.id)).size, new Set(UNIVERSE.map((e) => e.fdcId)).size])
      .toEqual([UNIVERSE.length, UNIVERSE.length, UNIVERSE.length]);
    const excluded = new Set(Object.values(EXCLUDED).flat());
    for (const id of excluded) expect([id, dbFood(id) !== undefined]).toEqual([id, true]);
    for (const { entry, row } of derived) {
      expect([entry.id, row.fdcId, row.sr.startsWith("label:"), typeof row.srCategory, BRAND.test(row.sr),
        excluded.has(entry.id), EXCLUDED_GROUPS.has(row.category)])
        .toEqual([entry.id, entry.fdcId, false, "string", false, false, false]);
    }
    const receipt = `docs/catalog/universe/${UNIVERSE_VERSION}.md`;
    expect([/^\d+\.\d+\.\d+$/.test(UNIVERSE_VERSION), universeContentHash(), existsSync(receipt)]).toEqual([true, UNIVERSE_HASH, true]);
    const text = readFileSync(receipt, "utf8");
    expect([text.includes(UNIVERSE_HASH), text.includes("GPT-6 Sol automated evidence review (2026-10-05); owner review: pending")])
      .toEqual([true, true]);
  });
  it("validates macros, parts, categories, tags, allergens, and evaluatePolicy agreement", () => {
    expect(ALLERGEN_KEYS).toEqual(Object.keys(ALLERGEN_RULES));
    const verdictOf = { listed: "blocked", clear: "allowed", unknown: "unverified" } as const;
    const rank = { listed: 2, unknown: 1, clear: 0 } as const;
    for (const item of derived) {
      const { entry, row } = item, { kcal, protein, carbs, fat } = row.per100g;
      for (const v of [kcal, protein, carbs, fat]) expect([entry.id, Number.isFinite(v) && v >= 0]).toEqual([entry.id, true]);
      expect([entry.id, kcal > 0 && macroKcal({ protein, carbs, fat }) > 0, item.parts.length > 0, Array.isArray(item.policyCategories),
        typeof entry.countable]).toEqual([entry.id, true, true, true, "boolean"]);
      for (const k of item.policyCategories) expect(POLICY_CATEGORY_KEYS).toContain(k);
      for (const [c, t] of Object.entries(entry.tiers)) { expect(CUISINES).toContain(c); expect(TIERS).toContain(t); }
      for (const tag of entry.sensory) expect(SENSORY_TAGS).toContain(tag);
      expect(Object.keys(item.allergens).sort()).toEqual([...ALLERGEN_KEYS].sort());
      for (const s of Object.values(item.allergens)) expect(["listed", "clear", "unknown"]).toContain(s);
      const ev = universePolicyEvidence(item); expect(ev.facets).toBeUndefined();
      for (const key of ALLERGEN_KEYS) {
        if (key !== "crustacean") {
          const states = [item.allergens[key], ...(key === "shellfish" ? [item.allergens.crustacean] : [])];
          const worst = states.sort((a, b) => rank[b] - rank[a])[0];
          expect([entry.id, key, evaluatePolicy({ ...EMPTY_PROFILE, avoid_allergens: [key] }, ev).verdict])
            .toEqual([entry.id, key, verdictOf[worst]]);
        }
        const byName = deriveEvidence(key, { ingredientsText: null, labelComplete: false, foodName: row.name });
        const bySr = deriveEvidence(key, { ingredientsText: null, labelComplete: false, foodName: row.sr });
        if (byName.level === "listed") expect([entry.id, key, bySr.level]).toEqual([entry.id, key, "listed"]);
      }
    }
  });
  it("checks cuisine packs, MATRIX_SPLIT, and D4 matrix admission", () => {
    const universe = new Set(derived.map((i) => i.entry.id));
    for (const c of CUISINES) {
      const listed = TIERS.flatMap((t) => PACKS[c][t]);
      expect([c, new Set(listed).size, listed.length >= 30 && listed.length <= 60]).toEqual([c, listed.length, true]);
      for (const id of listed) expect([c, id, universe.has(id)]).toEqual([c, id, true]);
    }
    for (const e of UNIVERSE.filter((r) => r.layer === "pack")) expect([e.id, Object.keys(e.tiers).length > 0]).toEqual([e.id, true]);
    expect([...MATRIX_SPLIT.flat()].sort()).toEqual([...CUISINES].sort());
    for (const rules of RULE_PROFILES) {
      const keys = rules.profile.avoid_allergens.flatMap((k) => (k === "shellfish" ? [k, "crustacean"] : [k]));
      for (const item of derived.filter((r) => universeVerdict(rules, r) === "allowed")) {
        expect([rules.key, item.entry.id, evaluatePolicy(rules.profile,
          { ...admissionEvidence(item), preferenceFlags: rules.flags }).verdict]).toEqual([rules.key, item.entry.id, "allowed"]);
        for (const k of keys) expect([rules.key, item.entry.id, k, item.allergens[k]]).toEqual([rules.key, item.entry.id, k, "clear"]);
      }
    }
  });
  it("restricts universe imports to allowlisted readers and keeps W5b/W3 off generating paths", () => {
    const j = (...p: string[]) => path.join(...p), norm = (arr: string[]) => arr.map((f) => f.replaceAll("/", path.sep));
    const VOCAB = ["lib/profile/cuisines.ts", "lib/profile/taste.ts"], FAMILY = j("lib", "profile", "taste-families.ts");
    const EXCL = new Set(norm(["lib/meals/taste-identity.ts", "lib/server/taste-admission.ts", "lib/server/taste-favor.ts",
      "lib/foods/pairing/artifacts.ts", "lib/foods/pairing/gate.ts", "lib/foods/pairing/schema.ts", ...VOCAB,
      "lib/profile/taste-families.ts"]));
    const ALLOWED = norm(["lib/foods/world/admission.ts", "lib/server/candidate-foods.ts", "lib/foods/world/plate-evidence.ts",
      "lib/foods/world/snapshot-foods.ts", "lib/foods/world/taste-inputs.ts", "lib/meals/open-world.ts",
      "lib/server/meal-snapshot-v3.ts", "lib/meals/snapshot-v3.ts", "lib/server/universe-refs.ts", "lib/server/recipe-swaps.ts"]);
    const GENS = ["lib/meals/plate.ts", "lib/meals/size.ts", "lib/meals/day.ts", "lib/meals/pool.ts", "lib/resolve.ts",
      "lib/server/eligible-foods.ts", "lib/server/meal-snapshot.ts", "lib/coach/suggest.ts"];
    const allFiles = ["app", "components", "lib"].flatMap((d) => walkFiles(d, undefined, (n) => /\.(ts|tsx)$/.test(n)));
    const uImp = (f: string) => [...readFileSync(f, "utf8").matchAll(/["']@\/lib\/foods\/universe\/([^"']+)["']/g)].map((m) => m[1]);
    for (const f of norm(VOCAB)) expect([uImp(f).length > 0, [...new Set(uImp(f))]]).toEqual([true, ["vocabulary"]]);
    expect(allFiles.filter((f) => !f.startsWith(j("lib", "foods", "universe")) && !EXCL.has(f)
      && readFileSync(f, "utf8").includes("lib/foods/universe")).sort()).toEqual(ALLOWED.sort());
    expect(uImp(FAMILY)).toEqual(["manifest"]);
    for (const f of allFiles.filter((x) => readFileSync(x, "utf8").includes("profile/taste-families"))) {
      expect([f, /^(app|components)/.test(f)]).toEqual([f, false]);
    }
    for (const f of [...GENS, "lib/server/candidate-foods.ts", "lib/foods/world/admission.ts"]) {
      expect([f, readFileSync(f, "utf8").includes("taste-families")]).toEqual([f, false]);
    }
    for (const f of GENS) expect(readFileSync(f, "utf8")).not.toMatch(/meals\/taste|server\/taste-/);
  });
});
