import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SuggestionFoodEvidence } from "@/lib/coach/suggest-evidence-types";
import { dbFood } from "@/lib/food-db";
import { profileDefinition } from "@/lib/policy/profiles/catalog";
import { legacyInstanceFromCatalog, profileInstancesForLegacyFlags as flagInsts } from "@/lib/policy/profiles/legacy-flags";
import { buildProfileInstance } from "@/lib/policy/profiles/loader";
import type { ProfileInstance, RuleId } from "@/lib/policy/profiles/types";
import { gramsPerUnit, perUnitTo100g } from "@/lib/units";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import * as S from "./starter";
import { repairableLegacyStarterNutrition as repairable, verifiedStarterForUserFood as verify } from "./starter-attestation";
import { starterReadiness } from "./starter-availability";
import { starterSuggestionEvidence as evidence } from "./starter-evidence";
import { repairLegacyWheyNutrition } from "./starter-nutrition-repair";
import { accountUnitGrams, legacyWriterUnitGrams } from "./unit-grams";
import { uuidV5 } from "./uuid5";
import { EMPTY_RULES } from "@/tests/helpers/coloc/lib/foods/_harness";

const [AT, DNS_NS, OTHER] = ["2026-09-01", "6ba7b810-9dad-11d1-80b4-00c04fd430c8", "22222222-2222-4222-8222-222222222222"];
const [WB, WWB, WP, CT, PB] = ["white-bread", "whole-wheat-bread", "whey-protein-powder", "corn-tortilla", "peanut-butter"];
const [CB, GB, WR, EW, TF] = ["chicken-breast-roasted", "ground-beef-90-10-cooked", "white-rice-cooked", "egg-white", "tofu-firm"];
const [BREADS, BREAD_WHEY] = [[WB, WWB], [WB, WWB, WP]];
const FORMULATED = ["tuna-canned-in-water-light", WP, "greek-yogurt-plain-nonfat", "tempeh", WB, CT, WWB, PB];
const blank: SuggestionFoodEvidence = { allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null,
  ingredientsTextIsLabel: false, foodName: "x", foodBrand: null, packaged: false, policyCategories: null, facets: {},
  noCook: null, onEatsList: false, onAvoidList: false, role: "carb" };
const ids = (list: readonly S.Starter[]) => list.map((i) => i.id);
const st = (id: string) => S.STARTERS.find((i) => i.id === id)!;
const sc = (flags: string[] = [], rules = EMPTY_RULES, insts: ProfileInstance[] = []) => S.starterChoices(flags, rules, insts);
const off = (insts: ProfileInstance[] = [], flags: string[] = [], rules = EMPTY_RULES) => ids(sc(flags, rules, insts));
const wr = (patch: Partial<typeof EMPTY_RULES>) => ({ ...EMPTY_RULES, ...patch });
const inst = (profileId: string, facet: string, extra: Partial<ProfileInstance["rules"][number]> = {}): ProfileInstance =>
  ({ profileId, source: "user_stated", confirmedAt: AT, options: {}, rules: [{ id: `${profileId}::${facet}` as RuleId, profileId,
    facet, strength: "never", hardBasis: "user_rule", evidenceStrength: null, confirmation: "confirmed", expiresAt: null, ...extra }] });
const stored = (id: string): ProfileInstance[] => {
  const def = profileDefinition(id)!; expect(def, id).toBeDefined();
  return [buildProfileInstance(def, { source: "user_stated", confirmedAt: AT,
    confirmations: def.templates.filter((t) => t.strength === "never").map((t) => ({ facet: t.facet, confirmed: true })) })];
};
async function seededRow(owner: string, id: string, writer: "legacy" | "current" = "legacy") {
  const f = S.starterFood(id, "eats");
  const g = writer === "current" ? accountUnitGrams(f) : f.unit === "ml" ? 1
    : gramsPerUnit(f.name, f.unit) ?? S.starterPortionGrams(f.name, f.unit);
  if (g === null) throw new Error(`Missing starter portion: ${id}`);
  return { id: await uuidV5(DNS_NS, `legacy-food:${owner}:${f.id}`), kind: "custom", name: f.name, brand: null,
    ingredients_text: null, allergen_tags: [], catalog_food_id: null, deleted_at: null, per_100g: perUnitTo100g(f.perUnit, g) };
}
describe("starter catalog, filtering, mentions, and validation", () => {
  it.each([
    ["has a real bundled catalog per role without original-client bans", () => {
      const c = sc();
      expect([["protein", 8], ["carb", 8], ["fat", 6]].every(([r, m]) => c.filter((i) => i.role === r).length >= (m as number)))
        .toBe(true);
      for (const id of ["apple-with-skin", WB, WP]) expect(ids(c)).toContain(id); }],
    ["filters explicit diet, allergens, and category rules", () => {
      const has = (list: string[], w: string[]) => list.some((id) => w.includes(id));
      const restr = off([], [], wr({ avoid_allergens: ["dairy", "peanuts"], banned_categories: ["apple", "gluten"] }));
      expect([has(off([], ["vegan"]), [CB, EW, WP]), has(restr, ["apple-with-skin", ...BREAD_WHEY, PB]),
        has(off([], ["no_soy"]), [TF]), has(off([], [], wr({ avoid_allergens: ["soy"] })), [TF]),
        has(off([], [], wr({ avoid_allergens: ["tree nuts", "milk"] })), ["almonds", WP]),
        off([], [], wr({ avoid_food_ref_ids: ["unmapped-ref"] }))]).toEqual([false, false, false, false, false, []]); }],
    ["keeps reviewed diet choices when saved flags arrive as profile rules", () => {
      for (const flags of [["vegetarian", "no_pork", "no_beef"], ["vegan"], ["pescatarian"]] as const) {
        expect(off(flagInsts(flags, AT), [...flags])).toEqual(off([], [...flags])); } }],
    ["excludes only carriers of a confirmed allergy", () => {
      const all = off();
      const carriers: Record<string, string[]> = { no_soy: [TF, "tempeh"], no_eggs: [EW],
        no_peanuts: [PB, "almonds", "pumpkin-seeds"], no_shellfish: [] };
      for (const flag of ["no_soy", "no_eggs", "no_peanuts", "no_shellfish"] as const) {
        const list = off(flagInsts([flag], AT), [flag]); expect(list.length).toBeGreaterThanOrEqual(all.length - 10);
        for (const out of carriers[flag]) expect(list).not.toContain(out);
        for (const p of [WR, "banana", "olive-oil", "lentils-cooked"]) if (!carriers[flag].includes(p)) expect(list).toContain(p); } }],
    ["peanut allergy keeps non-empty list with no peanut starter", () => {
      const c = sc([], EMPTY_RULES, [legacyInstanceFromCatalog("allergy_peanut", AT)!]); const list = ids(c);
      expect(list.length).toBeGreaterThan(20);
      for (const item of S.STARTERS.filter((x) => list.includes(x.id))) {
        expect([...(item.allergens ?? []), ...(item.mayContain ?? [])].join(" ")).not.toMatch(/peanut/); }
      expect([list.includes(PB), list.includes("almonds"), S.starterShortRoles(c)]).toEqual([false, false, []]); }],
    ["stored halal withholds chicken/beef and allows a starter-free save", () => {
      const [halal, noBeef] = [legacyInstanceFromCatalog("halal", AT)!, flagInsts(["no_beef"], AT)];
      const held = off([halal]), c = sc(["halal", "no_beef"], EMPTY_RULES, [halal, ...noBeef]);
      expect([held.includes(CB), held.includes(GB), ids(c).includes("pork-tenderloin-roasted"),
        S.starterRoleRequirement("protein", c), S.starterSelectionValid([], c),
        S.starterSelectionProblem([], ["halal", "no_beef"], EMPTY_RULES, [halal, ...noBeef])])
        .toEqual([false, false, false, 0, true, null]); }],
    ["excludes an uncurated rule facet per starter, not as a blanket", () => {
      const list = off([inst("legacy_no_beef", "contains_ingredient:beef")]);
      expect([off([inst("texture", "contains_ingredient:zzz-unknown-term")]), list.includes(GB), list.length])
        .toEqual([[], false, S.STARTERS.length - 1 - FORMULATED.length]);
      for (const id of FORMULATED) expect(list).not.toContain(id); }],
    ["withholds every formulated starter from a category rule its curated list does not answer", () => {
      for (const list of [off([], ["low_fodmap"]), ...["onion_garlic", "beans", "simple_sugars", "raw_cruciferous", "raw_leafy_greens"]
        .map((key) => off([], [], wr({ banned_categories: [key] })))]) {
        for (const id of FORMULATED) expect(list).not.toContain(id);
        expect(list).toEqual(expect.arrayContaining([CB, GB, "salmon-wild-sockeye-cooked", "cod-cooked"]));
      }
      expect(S.starterRuleHits([], wr({ banned_categories: ["beans"] })).get("lentils-cooked")).toMatchObject({ verdict: "violates" }); }],
    ["a ban on a category the starter's own list names says so, also for a formulated starter", () => {
      const hits = S.starterRuleHits([], wr({ banned_categories: ["Gluten "] }));
      expect(["white-bread", "whole-wheat-bread", "white-rice-cooked"].map((id) => hits.get(id)?.verdict)).toEqual(["violates", "violates", "unverified"]); }],
    ["lowers role floor to available items and names rule problems", () => {
      const [beanRules, bf] = [wr({ banned_categories: ["beans"] }), sc([], wr({ banned_categories: ["beans"] }))];
      expect([S.starterRoleRequirement("protein", bf), S.starterRoleRequirement("protein",
        bf.filter((i) => i.role === "protein").slice(0, 1)), S.starterRoleRequirement("fat", [])]).toEqual([2, 1, 0]);
      const prob = S.starterSelectionProblem(["lentils-cooked"], [], beanRules);
      expect(prob).toMatchObject({ kind: "rule", foodName: expect.stringMatching(/^Lentils/) });
      expect(S.starterProblemMessage(prob!)).toMatch(/doesn't fit your .*Go back to Foods/); }],
    ["preserves saved Avoid/neutral marks when setup is reopened", () => {
      const m = S.initialStarterSelection(["vegetarian"], EMPTY_RULES, "I love tofu", [],
        [S.starterFood(WP, "avoid"), S.starterFood(TF, "neutral")]);
      expect([m[WP], m[TF], m[EW], S.initialStarterSelection(["vegan"], EMPTY_RULES, "", [], [S.starterFood(EW, "eats")])[EW] === "eats"])
        .toEqual(["avoid", "neutral", "eats", false]); }],
    ["holds starters for an active clinical hard rule", () => expect(off([inst("medical", "high_sodium",
      { hardBasis: "user_confirmed_safety", evidenceStrength: "strong" })])).toEqual([])],
    ["marks food mentions from nearby words with avoid taking precedence", () => {
      const c = sc();
      const m = S.mentionedFoodChoices("I love tofu, want more apples, avoid egg whites and don't eat peanut butter", c);
      expect([m.get(TF), m.get("apple-with-skin"), m.get(EW), m.get(PB),
        S.mentionedFoodChoices("I know tofu exists", c).has(TF), S.mentionedFoodChoices("I love tofu no problem", c).get(TF),
        S.mentionedFoodChoices("I eat salmon, no complaints", c).get("salmon-wild-sockeye-cooked")])
        .toEqual(["eats", "eats", "avoid", "avoid", false, "eats", "eats"]); }],
    ["requires two selected foods per role and converts to household portions", () => {
      const [c, tofu] = [sc(["vegan"]), S.starterFood(TF, "eats")];
      expect([S.starterSelectionValid(c.slice(0, 2).map((i) => i.id), c),
        S.starterSelectionValid([TF, "edamame-cooked", WR, "quinoa-cooked", "olive-oil", "avocado"], c),
        tofu.unit, tofu.perUnit.protein > 0]).toEqual([false, true, "oz", true]); }],
  ])("%s", (_n, fn) => { fn(); });
});
describe("wheat/gluten, attestation, nutrition repair, and uuidV5", () => {
  const breads = (avoid: string[]) => off([], [], wr({ avoid_allergens: avoid })).filter((id) => BREADS.includes(id));
  it.each([["legacy"], ["current"]] as const)("attests every starter (%s writer)", async (writer) => {
    for (const item of S.STARTERS) expect((await verify(TEST_USER, await seededRow(TEST_USER, item.id, writer)))?.id).toBe(item.id);
  });
  it.each([
    ["keeps bread out for wheat/gluten", () => expect([breads([]), breads(["wheat"]), breads(["Wheat "]), breads(["gluten"])])
      .toEqual([BREADS, [], [], []])],
    ["pre-write recheck excludes bread for wheat", () => BREADS.forEach((id) =>
      expect(S.starterExcludedByCurrentRules(st(id), wr({ avoid_allergens: ["wheat"] }), []), id).toBe(true))],
    ["leaves wheat-free starter alone", () => expect(off([], [], wr({ avoid_allergens: ["wheat"] }))).toContain(WR)],
    ["recognizes only exact account-owned bundled starter row", async () => {
      const row = await seededRow(TEST_USER, TF);
      expect([(await verify(TEST_USER, row))?.id, await verify(OTHER, row)]).toEqual([TF, null]);
      for (const patch of [{ name: "Unknown protein" }, { per_100g: { ...row.per_100g, protein: 200 } },
        { ingredients_text: "may contain milk" }, { allergen_tags: ["dairy"] }, { deleted_at: "2026-09-27" }]) {
        expect(await verify(TEST_USER, { ...row, ...patch })).toBeNull(); } }],
    ["stores banana's true per-100 g (118 g, not 81 g)", async () => {
      const [legacy, cur] = [await seededRow(TEST_USER, "banana", "legacy"), await seededRow(TEST_USER, "banana", "current")];
      expect([cur.per_100g.carbohydrate, legacy.per_100g.carbohydrate !== cur.per_100g.carbohydrate,
        await verify(TEST_USER, { ...cur, per_100g: (await seededRow(TEST_USER, TF, "current")).per_100g })])
        .toEqual([Math.round(dbFood("banana")!.per100g.carbs * 10) / 10, true, null]); }],
    ["repairs only the old deterministic empty whey row", async () => {
      const row = { ...await seededRow(TEST_USER, WP), per_100g: {} }; const m = await repairable(TEST_USER, row);
      expect([(m?.energy_kcal ?? 0) > 0, (m?.protein ?? 0) > 0, await repairable(OTHER, row)]).toEqual([true, true, null]);
      for (const bad of [{ ...row, brand: "Other" }, { ...row, per_100g: { protein: 1 } },
        { ...await seededRow(TEST_USER, TF), per_100g: {} }]) expect(await repairable(TEST_USER, bad)).toBeNull(); }],
    ["legacyWriterUnitGrams counts ml as 1 g and never answers 0/NaN", () => expect([
      ...["Grandma's tonic", "Olive oil"].map((name) => legacyWriterUnitGrams({ name, unit: "ml" })),
      legacyWriterUnitGrams({ name: "Banana", unit: "whole" }), legacyWriterUnitGrams({ name: "Grandma's stew", unit: "cup" }),
    ]).toEqual([1, 1, 81, null])],
    ["updates only attested empty whey row at current revision", async () => {
      const acct = await resetTestAccount(); const row = { ...await seededRow(acct.userId, WP), per_100g: {}, rev: 1 };
      const [filters, holder] = [[] as unknown[][], { updated: {} as Record<string, unknown> }];
      const q = { update: vi.fn((v: Record<string, unknown>) => { holder.updated = v; return q; }),
        eq: vi.fn((...a: unknown[]) => { filters.push(a); return q; }), is: vi.fn((...a: unknown[]) => { filters.push(a); return q; }),
        select: vi.fn(() => q), maybeSingle: vi.fn(async () => ({ data: { id: row.id, rev: 2 }, error: null })) };
      const client = { from: vi.fn(() => q) } as unknown as SupabaseClient;
      const res = await repairLegacyWheyNutrition(acct, row, client);
      expect(res?.energy_kcal).toBeGreaterThan(0); expect(holder.updated).toMatchObject({ rev: 2, per_100g: res });
      for (const p of [["user_id", acct.userId], ["id", row.id], ["rev", 1], ["per_100g", "{}"], ["allergen_tags", "{}"]]) {
        expect(filters).toContainEqual(p); }
      q.update.mockClear();
      expect([await repairLegacyWheyNutrition(acct, { ...row, brand: "edited" }, client), q.update.mock.calls.length])
        .toEqual([null, 0]); }],
    ["uuidV5 DNS vectors", async () => expect([await uuidV5(DNS_NS, "www.example.com"), await uuidV5(DNS_NS, "onion")])
      .toEqual(["2ed6657d-e927-568b-95e1-2665a8aea6a2", "394f0588-0b3b-5240-83c1-e559a643db81"])],
    ["uuidV5 v5 and RFC 4122 variant", async () => {
      const id = await uuidV5(DNS_NS, "anything at all"); expect([id[14], "89ab".includes(id[19])]).toEqual(["5", true]); }],
    ["uuidV5 deterministic and namespace-scoped", async () => expect([await uuidV5(DNS_NS, "onion") === await uuidV5(DNS_NS, "onion"),
      await uuidV5("6ba7b811-9dad-11d1-80b4-00c04fd430c8", "onion")]).toEqual([true, "ed171e2d-51a7-5c93-9f42-fccaa6ce962e"])],
    ["uuidV5 refuses non-uuid namespace", () => expect(uuidV5("not-a-uuid", "x")).rejects.toThrow(/not a uuid/)],
  ])("%s", async (_n, fn) => { await fn(); });
});
describe("starter policy evaluator and deny-only evidence", () => {
  it.each([
    ["pregnancy", [EW, "egg-whole-large"], []], ["paleo", ["green-beans-cooked"], []], ["allergy_sesame", BREAD_WHEY, []],
    ["allergy_crustacean", BREAD_WHEY, []], ["halal", [CB, GB], []], ["allergy_egg", [...BREAD_WHEY, CT, PB, EW], [WR]],
    ["allergy_peanut", [WB, CT], []], ["allergy_tree_nut", [WB, CT], []], ["allergy_milk", [WB, CT], []],
    ["allergy_soy", [WB, CT], []], ["celiac", [WB, CT], []],
  ])("stored %s withholds expected starters", (p, excl, kept) => {
    const l = off(stored(p));
    for (const id of excl) expect(l, id).not.toContain(id); for (const id of kept) expect(l, id).toContain(id);
  });
  it.each([["allergy_crustacean", BREAD_WHEY], ["allergy_mollusc", [WB]]])("no_shellfish + stored %s", (p, excl) => {
    const l = off(stored(p), ["no_shellfish"]); for (const id of excl) expect(l, id).not.toContain(id);
  });
  it.each([
    ["offers broad list with no rules", () => expect(off().length).toBeGreaterThan(30)],
    ["custom ingredient rule withholds peanut butter", () => expect(off([], [], { ...EMPTY_RULES,
      custom_rules: [{ id: "0b6f2d1c-4a53-4e0a-9b7a-2f1f5d9c8a11", kind: "ingredient" as const, text: "peanut butter" }] } as never))
      .not.toContain(PB)],
    ["avoid ref with cold ref cache fails closed", () => {
      const r = wr({ avoid_food_ref_ids: ["ref-chicken"] });
      for (const hit of S.starterRuleHits([], r).values()) expect(hit).not.toBeNull();
      expect(off([], [], r)).toEqual([]);
    }],
    ["withholds one starter for no_beef", () => {
      const b = off([], ["no_beef"]); expect([b.includes(GB), b.length > 30]).toEqual([false, true]);
    }],
    ["names food and rule when a picked starter is withheld", () => expect(S.starterSelectionProblem(
      [CB, "turkey-breast-roasted", WR, "brown-rice-cooked", "olive-oil", PB], [], wr({ avoid_allergens: ["peanuts"] })))
      .toMatchObject({ kind: "rule", foodName: expect.stringMatching(/^Peanut butter/) })],
    ["synthesized flag instance is not added twice", () => {
      const syn = flagInsts(["no_shellfish"], AT);
      expect([syn.length > 0, syn.every((i) => i.derivedFromFlag === true),
        S.starterPolicyInputs(["no_shellfish"], EMPTY_RULES, syn, new Date(AT)).profile.profileRules?.items]).toEqual([true, true, []]);
    }],
    ["stored vegan keeps honey facet next to vegan flag", () => expect(
      (S.starterPolicyInputs(["vegan"], EMPTY_RULES, stored("vegan"), new Date(AT)).profile.profileRules?.items ?? [])
        .map((i) => i.facet)).toContain("honey")],
    ["onboarding evidence has no absent attestation", () => {
      for (const item of S.STARTERS) {
        const ev = evidence(item, blank, { denyOnly: true });
        expect(Object.values(ev.attestedFacets ?? {}), item.id).not.toContain("absent");
        for (const [f, j] of Object.entries(ev.facets)) if (f !== "human_food") expect(j?.p, `${item.id} ${f}`).toBe(1);
      }
    }],
    ["coach default evidence still attests absence", () =>
      expect(Object.values(evidence(st(WB), blank).attestedFacets ?? {})).toContain("absent")],
    ["banned category finds curated category", () => {
      const [b, p] = [off([], [], wr({ banned_categories: ["beans"] })), off([], [], wr({ banned_categories: ["poultry"] }))];
      expect([b.includes("lentils-cooked"), b.includes(WR), p.includes(CB), p.includes(WR)]).toEqual([false, true, false, false]);
    }],
    ["zero eligible proteins on legacy 3-meal account is ready", () => {
      const halal = sc([], EMPTY_RULES, stored("halal"));
      expect([halal.filter((i) => i.role === "protein"), starterReadiness({}, halal, 3)])
        .toMatchObject([[], { ready: true, starterFree: true, proteins: { eligible: 0, required: 0 } }]);
    }],
    ["legacy account with two eligible proteins needs only what exists", () => {
      const two = S.STARTERS.filter((i) => [TF, "tempeh", WR, "quinoa-cooked", "olive-oil", "avocado-oil"].includes(i.id));
      expect([starterReadiness(Object.fromEntries(two.map((i) => [i.id, "eats" as const])), two, 3).ready,
        starterReadiness({ [TF]: "eats" }, two, 3).ready]).toEqual([true, false]);
    }],
    ["never attests absence of an allergen the starter may carry", () => {
      const withMay = S.STARTERS.filter((i) => (i.mayContain ?? []).length > 0); expect(withMay.length).toBeGreaterThan(3);
      const map: Record<string, string> = { soy: "contains_soy", dairy: "contains_dairy", "tree-nut": "contains_tree_nut",
        peanut: "contains_peanut", gluten: "contains_gluten", wheat: "contains_gluten" };
      for (const item of withMay) {
        const ev = evidence(item, blank);
        for (const a of item.mayContain ?? []) if (map[a]) {
          expect(ev.attestedFacets?.[map[a] as keyof typeof ev.attestedFacets], `${item.id} ${a}`).toBe("present");
        }
      }
    }],
    ["ships no curated facet table or allergen attestation list", async () => {
      const src = await import("node:fs").then((fs) => fs.readFileSync(new URL("./starter-evidence.ts", import.meta.url), "utf8"));
      for (const name of ["CURATED_FACETS", "ALLERGENS_NO_STARTER_HAS", "ingredientTermNamed"]) expect(src).not.toContain(name);
    }],
  ])("%s", async (_n, fn) => { await fn(); });
});
