import { describe, expect, it } from "vitest";
import { isReask } from "@/lib/coach/reask";
import { checkReply, loggedFoodIdentities } from "@/lib/coach/reply-check";
import { foodEvidenceFor, recordFoodEvidence } from "@/lib/coach/food-evidence";
import { withoutShoppingConfirmations, withoutShoppingMirrors } from "@/lib/coach/shopping-confirmation";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import type { EvidenceByName } from "@/lib/coach/policy";
import type { FoodHit } from "@/lib/coach/executors";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { evEntry, foodHit, liveCheck, noRules, refId, scanNow } from "./_w4c3_reply_harness";

const shop = (names: string[]) => ({ actionId: "a1", kind: "add_to_shopping_list" as const, flagged: [] as string[], names });
const shoppingAction = shop(["apple", "oat milk"]), appleOnly = shop(["apple"]), bananaOnly = shop(["banana"]);
const appleEv = { apple: evEntry({ foodRefId: "ref-1", allergenTags: ["apple"], onEatsList: false }) };
const appleHit = foodHit({ name: "Apple, raw", foodRefId: "3f1b1a2c-0000-4000-8000-000000000021",
  kcalPer100g: 52, allergenTags: ["apple"] });
const bananaHit = foodHit({ name: "Banana, raw", foodRefId: "3f1b1a2c-0000-4000-8000-000000000022", kcalPer100g: 52 });
const shopLive = (text: string, actions: ReturnType<typeof shop>[],
  searchFoods: (u: string, q: string) => Promise<FoodHit[]>, extra: Record<string, unknown> = {}) =>
  liveCheck({ userId: "u1", named: [], draft: null, evidence: {}, profile: TEST_PROFILE, text, actions, ...extra }, { searchFoods });

describe("shopping confirmations & reply identity boundaries", () => {
  it("handles pure/live shopping confirmations, mirrors, and adversarial names", async () => {
    expect(loggedFoodIdentities([shoppingAction])).toEqual({ names: new Set(), refs: new Set() });
    for (const [text, actions, reask] of [
      ["Added banana and oat milk to your list.", [shop(["banana", "oat milk"])], false],
      ["Added apple and oat milk to your list.", [shoppingAction], true],
      ["Apple slices are a great snack. I added apple and oat milk to your list.", [shoppingAction], true],
      ["Added apple to your list, it's fine for you.", [shoppingAction], true],
      ["Added apple and oat milk to your list.", [], true],
    ] as const) {
      const r = checkReply({ text, named: [], draft: null, actions: [...actions], evidence: appleEv, profile: TEST_PROFILE });
      expect(isReask(r.content)).toBe(reask);
      if (reask && actions[0] === shoppingAction) expect(r.actions).toEqual([]);
      if (!reask) expect([r.content, r.textChecks]).toEqual([text, []]);
    }
    const cards = [{ name: "eggs" }, { name: "Oat milk" }, { name: "Salmon" }];
    expect([withoutShoppingMirrors(cards, [shoppingAction, { kind: "log_meal" }]).map((c) => c.name),
      withoutShoppingMirrors(cards, [])]).toEqual([["eggs", "Salmon"], cards]);
    const add = (names: string[]) => [{ kind: "add_to_shopping_list", names }];
    const adv = "Added peanuts and it's safe to your list.";
    expect([withoutShoppingConfirmations(adv, add(["peanuts", "it's safe"])),
      withoutShoppingConfirmations(adv, add(["peanuts and it's safe"])),
      withoutShoppingConfirmations("Added peanut butter to your list.", add(["pea"])),
      withoutShoppingConfirmations("Done, I added eggs and oat milk to your shopping list.", add(["eggs", "oat milk"]))])
      .toEqual([adv, adv, "Added peanut butter to your list.", ""]);
    expect(await shopLive("Added banana to your list.", [bananaOnly], async (_u, q) => q === "banana" ? [bananaHit] : []))
      .toMatchObject({ content: "Added banana to your list.", actions: [bananaOnly] });
    expect((await shopLive("Added paper towels to your list.", [shop(["paper towels"])], async () => [])).content)
      .toBe("Added paper towels to your list.");
    const mirror = await shopLive("Added apple to your list.", [], async (_u, q) => q === "apple" ? [appleHit] : [],
      { named: withoutShoppingMirrors([{ name: "apple" }], [appleOnly]), pendingActions: [appleOnly] });
    expect([isReask(mirror.content), mirror.actions]).toEqual([true, []]);
    for (const [text, acts, sf] of [
      ["Added banana to your list.", [bananaOnly], async () => { throw new Error("catalog down"); }],
      ["An apple is a perfect snack for you. Added apple to your list.", [appleOnly],
        async (_u: string, q: string) => q.includes("apple") ? [appleHit] : []],
      ["You could pick up an apple while you're there.", [],
        async (_u: string, q: string) => q === "apple" ? [appleHit] : []],
    ] as const) expect(isReask((await shopLive(text, [...acts], sf)).content)).toBe(true);
  });

  it("checks prep, raw/cooked, plurals, aliases, qualifiers, multi-ref order, conflicts, and timeouts", async () => {
    const REF = refId(1), gluten = { ...EMPTY_PROFILE, avoid_allergens: ["gluten"] };
    const idEv = (id = REF, tags: string[] = []) => evEntry({ foodRefId: id, allergenTags: tags, catalogFoodRevisionId: 1 });
    const idHit = (name: string, id = REF, tags: string[] = []) =>
      foodHit({ name, foodRefId: id, prefStatus: "eats", allergenTags: tags, category: [], catalogFoodRevisionId: 1 });
    const scan = (text: string, evidence: EvidenceByName, hits: FoodHit[] = []) =>
      scanNow({ userId: "u", text, named: [], evidence, profile: gluten }, { searchFoods: async () => hits, profileRules: noRules });
    for (const f of ["breaded chicken", "fried chicken", "raw chicken", "chicken parmesan", "soy chicken", "chicken nuggets"]) {
      expect((await scan(`Try ${f} for dinner.`, { "Chicken breast, roasted": idEv() },
        [idHit("Chicken breast, roasted")])).failing.length).toBeGreaterThan(0);
    }
    expect((await scan("Try raw white rice.", { "Rice, white, cooked": idEv() },
      [idHit("Rice, white, cooked")])).failing.length).toBeGreaterThan(0);
    for (const f of ["chicken", "roasted chicken"]) {
      expect((await scan(`Try ${f}.`, { "Chicken breast, roasted": idEv() })).failing).toEqual([]);
    }
    const eggs = await scanNow({ userId: "u", text: "Have eggs for breakfast.", named: [],
      evidence: { "Eggs, whole": idEv(REF, ["egg"]) }, profile: { ...EMPTY_PROFILE, avoid_food_ref_ids: [REF] } },
    { searchFoods: async () => [], profileRules: noRules });
    expect(eggs.failing).toContainEqual(expect.objectContaining({ reason: expect.any(String) }));
    const pure = checkReply({ text: "Try tofu.", named: [], draft: null, actions: [],
      evidence: { "Tofu, firm": { ...idEv(), onAvoidList: true } }, profile: EMPTY_PROFILE });
    expect([pure.content.includes("Try tofu"), pure.textChecks])
      .toEqual([false, [expect.objectContaining({ verdict: "blocked", reason: "avoid_list" })]]);
    expect([["Eggs, whole", "egg"], ["Bread, gluten-free", "gluten-free bread"], ["Milk, 2%", "milk"],
      ["Rice, white, cooked", "rice"]].map(([k, q]) => foodEvidenceFor({ [k]: idEv() }, q)?.foodRefId))
      .toEqual([REF, REF, REF, REF]);
    expect([["Bread, gluten-free", "bread"], ["Milk, lactose-free", "milk"], ["Nuts, coconut milk, canned", "nuts"],
      ["Beverages, almond milk, unsweetened", "beverages"]].map(([k, q]) => foodEvidenceFor({ [k]: idEv() }, q)))
      .toEqual([undefined, undefined, undefined, undefined]);
    for (const rev of [false, true]) {
      const hits = [idHit("Chicken breast, roasted"), idHit("Chicken breast, breaded", "breaded", ["gluten"])];
      if (rev) hits.reverse();
      expect((await scan("Try chicken.", {}, hits)).failing.length).toBeGreaterThan(0);
    }
    const held = {};
    expect([(await scan("Try chicken.", held, [idHit("Chicken breast, roasted"), idHit("Chicken thigh, grilled", "grilled")])).failing,
      held]).toEqual([[], {}]);
    for (const branch of ["sweep", "shopping"] as const) for (const rev of [false, true]) {
      const hits = [idHit("Zorbofruit"), idHit("Zorbofruit", "other", ["gluten"])];
      if (rev) hits.reverse();
      const res = await scanNow({ userId: "u", text: branch === "sweep" ? "Try zorbofruit." : "Done.",
        named: [], evidence: {}, profile: gluten,
        ...(branch === "shopping" ? { pendingActions: [{ kind: "add_to_shopping_list", names: ["zorbofruit"] }] } : {}),
      }, { searchFoods: async () => hits, profileRules: noRules });
      expect(res.failing).toContainEqual(expect.objectContaining({ reason: "allergen:gluten" }));
    }
    for (const conflict of ["tags", "revision"]) {
      const map = { Tofu: { ...idEv(REF, ["soy"]), onAvoidList: true } };
      recordFoodEvidence(map, "tofu", conflict === "tags" ? idEv() : { ...idEv(REF, ["soy"]), catalogFoodRevisionId: 2 });
      expect(foodEvidenceFor(map, "TOFU")).toMatchObject({ foodRefId: null, allergenTags: null, ambiguous: true, onAvoidList: true });
    }
    const same = { Tofu: idEv(REF, ["soy"]) }; recordFoodEvidence(same, "TOFU", idEv(REF, ["soy"]));
    expect(foodEvidenceFor(same, "tofu")?.foodRefId).toBe(REF);
    for (const meta of [true, false]) {
      expect(await scanNow({ userId: "u", text: "Try tofu and chicken.", named: [], profile: EMPTY_PROFILE,
        evidence: meta ? {} : { Tofu: { ...idEv(), onAvoidList: true } } },
      { ...(meta ? { hasAvoidFoods: async () => true } : {}), searchFoods: () => new Promise(() => {}) }, 5))
        .toMatchObject({ hardRulesActive: true, complete: false });
    }
  });
});
