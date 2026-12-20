import { describe, expect, it, vi } from "vitest";
import { isReask } from "@/lib/coach/reask";
import { checkItem } from "@/lib/coach/policy";
import { checkReply } from "@/lib/coach/reply-check";
import { hasActiveHardRules } from "@/lib/server/reply-check";
import { candidatePhrases, hitNamesPhrase, lexiconMentions } from "@/lib/coach/reply-mentions";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import type { FoodHit } from "@/lib/coach/executors";
import type { ProfileRuleSet } from "@/lib/policy/profiles/hard-rules";
import { ruleId, type RuleItem } from "@/lib/policy/profiles/types";
import { allowedHit, evEntry, foodHit, liveCheck, noAvoid, noRules, refId, scanNow,
  type LiveCheckInput } from "./_w4c3_reply_harness";

const base = (over: Partial<LiveCheckInput> = {}): LiveCheckInput => ({
  userId: "u1", text: "How about that for today?", named: [], draft: null, actions: [], evidence: {}, profile: EMPTY_PROFILE, ...over,
});
const live = (over: Partial<LiveCheckInput>, ports: Parameters<typeof liveCheck>[1], ms?: number) => liveCheck(base(over), ports, ms);
const FISH = { ...EMPTY_PROFILE, avoid_allergens: ["fish"] };
const DAIRY = { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] };
const PREGNANT = { ...EMPTY_PROFILE, conditions: ["pregnant"] };
const PREG_ID = { ...EMPTY_PROFILE, profileIds: ["pregnancy"] };
const ruleProf = (kind: "ingredient" | "guidance", text: string) => ({
  ...EMPTY_PROFILE, custom_rules: [{ id: "11111111-1111-4111-8111-111111111111", kind, text }] });
const CILANTRO = ruleProf("ingredient", "cilantro"), GUIDANCE = ruleProf("guidance", "smaller dinners");
const noSearch = () => vi.fn(async () => [] as FoodHit[]);
const ports = (searchFoods: (u: string, q: string) => Promise<FoodHit[]>) =>
  ({ searchFoods: vi.fn(searchFoods), hasAvoidFoods: noAvoid, profileRules: noRules });
const tuna = () => [foodHit({ name: "Tuna, light, canned", allergenTags: ["fish"], checkedAllergens: ["fish"] })];

describe("hasActiveHardRules & condition / custom / guidance rules", () => {
  it.each<[string, ConstraintProfile, boolean]>([
    ["empty", EMPTY_PROFILE, false], ["TEST_PROFILE", TEST_PROFILE, true],
    ["avoid_food_ref_ids", { ...EMPTY_PROFILE, avoid_food_ref_ids: ["x"] }, true],
    ["banned_categories", { ...EMPTY_PROFILE, banned_categories: ["simple_sugars"] }, true],
    ["condition", PREGNANT, true], ["ingredient rule", CILANTRO, true],
    ["blank condition", { ...EMPTY_PROFILE, conditions: ["  "] }, false],
    ["pregnancy profileId", PREG_ID, true], ["guidance rule", GUIDANCE, false],
  ])("%s -> %s", (_l, p, exp) => expect(hasActiveHardRules(p)).toBe(exp));

  it("replaces unverified advice for conditions/custom rules, holds #303, fails open on guidance", async () => {
    for (const [profile, text, impl] of [
      [PREGNANT, "Try canned tuna for lunch today.", async () => tuna()],
      [PREG_ID, "Try canned tuna for lunch today.", async () => tuna()],
      [CILANTRO, "Try grilled chicken with fresh cilantro salsa.", async () => []],
    ] as const) {
      const p = ports(impl); const r = await live({ text, profile }, p);
      expect([p.searchFoods.mock.calls.length > 0, r.replaced !== undefined, r.content !== text]).toEqual([true, true, true]);
    }
    const cil = await live({ text: "Try grilled chicken with fresh cilantro.", profile: CILANTRO },
      ports(async (_u, q) => /cilantro/i.test(q)
        ? [allowedHit("Cilantro, fresh", { prefStatus: null, checkedAllergens: [] })]
        : [allowedHit("Chicken breast, grilled", { foodRefId: refId(2), prefStatus: null, checkedAllergens: [] })]));
    expect([cil.replaced !== undefined, cil.content.includes("matches your rule")]).toEqual([true, true]);
    const oatP = ports(async () => [allowedHit("Oats, rolled", { prefStatus: null, checkedAllergens: [] })]);
    const oatText = "Try rolled oats for breakfast.";
    const custom = await live({ text: oatText, profile: CILANTRO }, oatP);
    expect([custom.replaced?.by, custom.replaced?.held?.every((h) => h.offerEats)]).toEqual(["reply_scan", true]);
    const cond = await live({ text: oatText, profile: PREGNANT }, oatP);
    expect([cond.replaced, cond.content]).toEqual([undefined, oatText]);
    const g = await live({ text: "Thanks.", profile: GUIDANCE }, ports(async () => { throw new Error("catalog unavailable"); }));
    expect([g.replaced, g.content]).toEqual([undefined, "Thanks."]);
  });
});

describe("reply mentions & live scan core", () => {
  it("finds lexicon foods anywhere, bounds sweep, and matches hits by head only", () => {
    const filler = Array.from({ length: 30 }, (_, i) => `wordnum${i}`).join(" ");
    expect(lexiconMentions(`${filler} and then grilled salmon with chicken breast.`))
      .toEqual(expect.arrayContaining(["grilled salmon", "chicken breast"]));
    expect([lexiconMentions("Two eggs"), lexiconMentions("Drink some water on those dates.")]).toEqual([["egg"], []]);
    const words = Array.from({ length: 40 }, (_, i) => `wordnum${i}`).join(" ");
    expect(candidatePhrases(words, new Set()).length).toBeLessThanOrEqual(6);
    expect(candidatePhrases("You could try some natto with lunch.", new Set())).toContain("natto");
    expect(candidatePhrases("You could try some natto.", new Set())).not.toContain("you");
    expect([["Salmon, Atlantic, farmed, cooked", "salmon"], ["Eggs, whole, raw", "egg"], ["Breakfast burrito", "breakfast"],
      ["rice", "rice pudding"], ["Yogurt bowl", "yogurt"], ["Rice, white, cooked", "rice"]]
      .map(([a, b]) => hitNamesPhrase(a, b))).toEqual([true, true, false, false, false, true]);
  });

  it("skips search with no rules and re-asks on unreadable rules, error, or deadline", async () => {
    const sf = vi.fn(), pr = vi.fn(noRules), t = "Salmon would be a great choice for dinner tonight.";
    expect((await live({ text: t }, { searchFoods: sf, profileRules: pr })).content).toBe(t);
    expect([pr.mock.calls, sf.mock.calls.length]).toEqual([[["u1"]], 0]);
    expect((await live({ text: "Try salmon." },
      { searchFoods: vi.fn(async () => { throw new Error("catalog 503"); }) })).content).toBe("Try salmon.");
    for (const [fn, ms] of [[() => Promise.reject(new Error("db down")), 1_000],
      [() => new Promise<null>(() => {}), 50]] as const) {
      expect(isReask((await live({ text: t }, { searchFoods: vi.fn(), profileRules: fn }, ms)).content)).toBe(true);
    }
    const err = await live({ text: "Try salmon.", profile: FISH },
      { searchFoods: vi.fn(async () => { throw new Error("catalog 503"); }) });
    expect([isReask(err.content), err.textChecks]).toEqual([true, [expect.objectContaining({ reason: "reply_check_incomplete" })]]);
    const started = Date.now();
    const slow = await live({ text: "Try salmon.", profile: FISH },
      { searchFoods: vi.fn(() => new Promise<FoodHit[]>(() => undefined)) }, 50);
    expect([Date.now() - started < 500, isReask(slow.content)]).toEqual([true, true]);
  });

  const longSalmon = "Great work staying consistent this week with breakfast lunch snacks timing "
    + "hydration sleep and walking, and for dinner tonight try salmon.";
  it.each<[string, string, ConstraintProfile, FoodHit[], boolean, unknown]>([
    ["blocked head", "Salmon tonight.", FISH, [foodHit({ name: "Salmon, Atlantic, farmed, cooked", allergenTags: ["fish"] })],
      true, [expect.objectContaining({ name: "salmon", verdict: "blocked" })]],
    ["no match", "A bit of arugula on the side.", TEST_PROFILE, [], true, [expect.objectContaining({ name: "arugula" })]],
    ["null ref", "Quinoa works well.", TEST_PROFILE, [foodHit({ name: "Quinoa, cooked", foodRefId: null })], true, null],
    ["late food", longSalmon, FISH, [foodHit({ name: "Salmon, raw", allergenTags: ["fish"] })], true, null],
    ["allowed rice", "Some plain rice with dinner tonight.", TEST_PROFILE, [allowedHit("Rice, white, cooked")], false, []],
    ["ordinary prose", "That sounds like a solid plan for today, let's keep going.", TEST_PROFILE, [], false, null],
  ])("free-text R7: %s", async (_l, text, profile, hits, reask, expChecks) => {
    const r = await live({ text, profile },
      { searchFoods: vi.fn(async (_u, q) => hits.filter((h) => h.name.toLowerCase().includes(q.toLowerCase()))) });
    expect(isReask(r.content)).toBe(reask);
    if (!reask) expect(r.content).toBe(text);
    if (expChecks !== null) expect(r.textChecks).toEqual(expChecks);
  });

  it("handles mixed blocks, reused/model-only ids, offerEats, and already-blocked cards", async () => {
    const p = { searchFoods: noSearch() };
    const pizzaEv = { pizza: evEntry({ foodRefId: refId(2), allergenTags: ["dairy"], onEatsList: false }) };
    const mixed = await live({ text: "Pizza tonight, and maybe a little arugula on the side.",
      evidence: pizzaEv, profile: TEST_PROFILE }, p);
    expect([isReask(mixed.content), mixed.textChecks.map((c) => c.name).sort()]).toEqual([true, ["arugula", "pizza"]]);
    const sf = noSearch(), okText = "Chicken breast fits your targets well today.";
    expect((await live({ text: okText, profile: TEST_PROFILE, named: [{ name: "chicken breast", foodRefId: refId(3) }],
      evidence: { "chicken breast": evEntry({ foodRefId: refId(3), checkedAllergens: ["gluten", "dairy", "apple"] }) },
    }, { searchFoods: sf })).content).toBe(okText);
    expect(sf).not.toHaveBeenCalledWith("u1", "chicken breast", expect.anything());
    const modelOnly = await live({ text: "Here is an idea.", profile: TEST_PROFILE,
      named: [{ name: "chicken breast", foodRefId: refId(3) }] }, p);
    expect([isReask(modelOnly.content), modelOnly.textChecks]).toEqual([true, [expect.objectContaining({ reason: "unchecked_id" })]]);
    expect((await scanNow(base({ text: "Here is an idea.", profile: FISH,
      named: [{ name: "watermelon", foodRefId: refId(3) }] }), p)).failing)
      .toEqual([{ name: "watermelon", reason: "unchecked_id", offerEats: true }]);
    expect((await scanNow(base({ text: "Here is an idea.", profile: FISH,
      named: [{ name: "salmon", foodRefId: refId(3) }] }), p)).failing.some((f) => f.offerEats)).toBe(false);
    const inc = await scanNow(base({ text: "Have some natto and watermelon.", profile: FISH,
      named: [{ name: "watermelon", foodRefId: refId(3) }] }),
    { searchFoods: vi.fn(async () => { throw new Error("down"); }) });
    expect([inc.complete, inc.failing.some((f) => f.offerEats)]).toEqual([false, false]);
    const NO_DAIRY = { ...EMPTY_PROFILE, avoid_allergens: ["dairy"], avoid_food_ref_ids: [refId(5)] };
    const yoghurt = { name: "yoghurt", foodRefId: refId(5), grams: 200 };
    const viaBlock = await live({ text: "Here is what I found.", profile: NO_DAIRY,
      named: [yoghurt], blockFoods: [{ name: "yoghurt", foodRefId: refId(5) }] }, p);
    expect([viaBlock.content, viaBlock.textChecks, viaBlock.suggestions]).toEqual([
      "Here is what I found.", [], [expect.objectContaining({ name: "yoghurt", verdict: "blocked" })]]);
    const viaPol = await live({ text: "Here is what I found.", profile: NO_DAIRY, named: [yoghurt] }, p);
    expect([viaPol.content, viaPol.textChecks]).toEqual(["Here is what I found.", []]);
    const reask = await live({ text: "Yoghurt is not one for today.", profile: NO_DAIRY,
      named: [yoghurt], blockFoods: [{ name: "yoghurt", foodRefId: refId(5) }] }, p);
    expect([isReask(reask.content), Boolean(reask.suggestions[0]?.reason), reask.textChecks.map((c) => c.reason)])
      .toEqual([true, true, expect.not.arrayContaining(["unchecked_id"])]);
    expect(reask.suggestions).toMatchObject([{ name: "yoghurt", verdict: "blocked" }]);
    const drop = await live({ text: "Yoghurt or a little arugula.", profile: NO_DAIRY,
      named: [yoghurt, { name: "rice", foodRefId: null }],
      evidence: { rice: evEntry({ foodRefId: refId(6), checkedAllergens: ["dairy"] }) } }, p);
    expect([isReask(drop.content), drop.suggestions.map((s) => [s.name, s.verdict])]).toEqual([true, [["yoghurt", "blocked"]]]);
  });
});

describe("confirmed profile hard rules & round-4 audit", () => {
  const mkRule = (hardBasis: RuleItem["hardBasis"], confirmation: RuleItem["confirmation"]): RuleItem => ({
    id: ruleId("p", "pork"), profileId: "p", facet: "pork", strength: "never", hardBasis, evidenceStrength: null, confirmation,
    expiresAt: null });
  const porkEv = { "Pork chop": evEntry({ foodRefId: "ref-1" }), "House special": evEntry({ foodRefId: "ref-2" }) };
  const verdictFor = (items: RuleItem[], name: keyof typeof porkEv = "Pork chop") => {
    const profile: ConstraintProfile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [],
      profileRules: { items, asOf: new Date("2026-09-25T00:00:00.000Z") } };
    const r = checkReply({ text: `Try the ${name.toLowerCase()}.`, named: [{ name, foodRefId: porkEv[name].foodRefId }],
      draft: null, actions: [], evidence: porkEv, profile });
    return { profile, verdict: r.suggestions[0]?.verdict ?? r.textChecks.find((x) => x.name === name)?.verdict };
  };
  const rules: ProfileRuleSet = { asOf: new Date(), items: [{ ...mkRule("religious", "confirmed"),
    id: ruleId("halal", "pork"), profileId: "halal", evidenceStrength: "user_rule" }] };
  const bacon = foodHit({ name: "Bacon, cooked", foodRefId: refId(4), catalogFoodRevisionId: 44 });
  const banana = foodHit({ name: "Banana, raw", foodRefId: refId(7), catalogFoodRevisionId: 77 });
  const bananaLog = { actionId: "a1", kind: "log_meal" as const, date: "2026-09-20", slot: "snack" as const, flagged: [],
    items: [{ name: "banana", grams: 118, foodRefId: refId(7), catalogFoodRevisionId: 77,
      kcalPer100g: 89, proteinPer100g: 1.1, carbsPer100g: 22.8, fatPer100g: 0.3, verdict: "allowed" as const }] };
  const bananaEv = { [banana.name]: evEntry({ foodRefId: refId(7), catalogFoodRevisionId: 77 }) };

  it("checks pure/live confirmed rules and logged-food exemptions", async () => {
    const conf = verdictFor([mkRule("religious", "confirmed")]);
    expect([conf.verdict, verdictFor([mkRule("religious", "confirmed")], "House special").verdict,
      verdictFor([mkRule("user_confirmed_safety", "unconfirmed")]).verdict,
      checkItem({ ...porkEv["Pork chop"], name: "Pork chop", grams: null }, conf.profile).verdict])
      .toEqual(["blocked", "unverified", "allowed", "allowed"]);
    const fe = vi.fn(async () => new Map([[refId(4), { foodName: "Bacon, cooked" }]]));
    const hitB = await live({ text: "Add bacon to breakfast." },
      { searchFoods: vi.fn(async () => [bacon]), profileRules: async () => rules, foodEvidence: fe });
    expect([isReask(hitB.content), hitB.textChecks]).toEqual([true, [expect.objectContaining({ name: "bacon", reason: "rule:pork" })]]);
    expect(fe).toHaveBeenCalledWith("u1", [{ foodRefId: refId(4), catalogFoodRevisionId: 44 }]);
    const broc = foodHit({ name: "Broccoli, raw", foodRefId: refId(5), catalogFoodRevisionId: 55 });
    const myst = foodHit({ name: "Sausage, cooked", foodRefId: refId(8), catalogFoodRevisionId: 88 });
    expect((await live({ text: "Add broccoli to dinner." }, { searchFoods: vi.fn(async () => [broc]),
      profileRules: async () => rules, foodEvidence: async () => new Map([[refId(5), { foodName: "Broccoli, raw" }]]) })).content)
      .toBe("Add broccoli to dinner.");
    expect(isReask((await live({ text: "Add sausage to breakfast." }, { searchFoods: vi.fn(async () => [myst]),
      profileRules: async () => rules, foodEvidence: async () => new Map([[refId(8), { foodName: "Sausage, cooked" }]]) })).content))
      .toBe(true);
    expect((await live({ text: "Add sausage to breakfast." }, { searchFoods: vi.fn(async () => [myst]),
      profileRules: async () => rules, foodEvidence: async () => { throw new Error("read failed"); } })).content)
      .not.toBe("Add sausage to breakfast.");
    const bP = { searchFoods: vi.fn(async () => [banana]), profileRules: async () => rules, foodEvidence: async () => new Map() };
    const bText = "Logged 118 g of banana as a snack.";
    const logged = await live({ text: bText, actions: [bananaLog], evidence: bananaEv }, bP);
    expect([logged.content, logged.actions]).toEqual([bText, [bananaLog]]);
    for (const card of [{ name: "banana" }, { name: "banana", foodRefId: refId(7) }]) {
      expect((await live({ text: bText, actions: [bananaLog], named: [card], evidence: bananaEv }, bP)).content).toBe(bText);
    }
    expect(isReask((await live({ text: bText, actions: [bananaLog], evidence: bananaEv,
      named: [{ name: "banana", foodRefId: bacon.foodRefId! }] }, bP)).content)).toBe(true);
    const ctrl = await live({ text: "You could also try bacon with that.", actions: [bananaLog] },
      { searchFoods: vi.fn(async (_u, q) => q === "bacon" ? [bacon] : []),
        profileRules: async () => rules, foodEvidence: async () => new Map() });
    expect([isReask(ctrl.content), ctrl.actions]).toEqual([true, []]);
  });

  it("round-4: parallel grounding/search, rejected sweep, word-sharing advice, bound confirmation", async () => {
    const later = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
    const sf = vi.fn(async (_u: string, p: string) => later(350, [allowedHit(p)]));
    const par = await live({ text: "Try rice with lunch.", profile: DAIRY,
      groundedLogged: later(350, { names: new Set<string>(), refs: new Set<string>() }) }, { searchFoods: sf }, 600);
    expect([sf.mock.calls.length > 0, par.content]).toEqual([true, "Try rice with lunch."]);
    const sweepSf = vi.fn(async (_u: string, p: string) => {
      if (p.includes("zorbleberry")) throw new Error("503");
      return [allowedHit(p)];
    });
    const sweep = await live({ text: "You could try zorbleberry with lunch?", profile: DAIRY }, { searchFoods: sweepSf });
    expect([sweepSf.mock.calls.some(([, p]) => String(p).includes("zorbleberry")), isReask(sweep.content)]).toEqual([true, true]);
    const yogSf = (id: string) => vi.fn(async (_u: string, p: string) =>
      [foodHit({ name: p, foodRefId: id, allergenTags: ["dairy"] })]);
    const advSf = yogSf(refId(7));
    expect(isReask((await live({ text: "Try the yogurt bowls again tomorrow.", profile: DAIRY,
      named: [{ name: "Yogurt bowl", foodRefId: refId(8) }],
      groundedLogged: Promise.resolve({ names: new Set(["yogurt bowl"]), refs: new Set([refId(8)]) }) },
    { searchFoods: advSf })).content)).toBe(true);
    expect(advSf).toHaveBeenCalled();
    expect((await scanNow(base({ text: "Logged 150 g of yogurt bowl.", profile: DAIRY,
      named: [{ name: "Yogurt bowl", foodRefId: refId(8) }],
      evidence: { "Yogurt bowl": evEntry({ foodRefId: refId(8), allergenTags: ["dairy"] }) },
      groundedLogged: Promise.resolve({ names: new Set(["yogurt bowl"]), refs: new Set([refId(8)]),
        items: [{ name: "Yogurt bowl", foodRefId: refId(8), grams: 150 }] }) }), { searchFoods: yogSf(refId(8)) })).failing)
      .toEqual([]);
  });
});
