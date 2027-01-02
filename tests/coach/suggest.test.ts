import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/typesafe", () => ({
  score: (instructions: string, criteria: readonly string[]) => ({ type: "score", instructions, criteria }),
  choice: (instructions: string, criteria: Record<string, string>) => ({ type: "choice", instructions, criteria }),
  systemOne: vi.fn(async () => null),
}));

import { composeMeal } from "@/lib/coach/compose";
import type { FoodHit } from "@/lib/coach/executors";
import { SUGGEST_BUILD_BUDGET_MS, suggestOptions } from "@/lib/coach/suggest";
import { LABELS_HIDDEN_MESSAGE, NO_MEAL_FIT_MESSAGE } from "@/lib/coach/suggest-messages";
import { collectComposed } from "@/lib/coach/turn";
import {
  DAIRY_GLUTEN, facts, jevAll, jsonOf, makePorts, protein, scoreAnswer, slowSearch, TARGET,
  withFakeTimers, withVetoLive,
} from "./_w4c3_suggest_harness";

const TIMEOUT_BUILD_MSG = "I ran out of time building options — ask again in a moment.";
const proteins = (count = 6) => Array.from({ length: count }, (_, i) => protein(i + 1));
const run = (
  args: Parameters<typeof suggestOptions>[0],
  foods: FoodHit[] = proteins(),
  opts: Parameters<typeof makePorts>[1] = {},
) => suggestOptions(args, makePorts(foods, opts));

describe("suggestOptions", () => {
  it("returns five policy-clean target-sized cards with five different protein anchors", async () => {
    const jev = vi.fn(jevAll());
    const cards = await run({ kind: "meal", count: 5 }, proteins(), { jev });
    expect(cards).toHaveLength(5);
    expect(new Set(cards.map((c) => c.anchorProtein))).toHaveLength(5);
    expect(cards.every((c) => c.items.every((i) => i.verdict === "allowed") && c.fitNote === null && !!c.rankNote)).toBe(true);
    expect(cards.every((c) => Math.abs(c.totals.kcal - TARGET.kcal) <= TARGET.kcal * 0.15)).toBe(true);
    expect(jev).toHaveBeenCalledOnce();
    expect((jev.mock.calls[0][0] as { candidates: unknown[] }).candidates).toHaveLength(6);
    expect(Object.keys(jev.mock.calls[0][1])).toHaveLength(6);
  });
  it("keeps two fish that the person names together, though both are one kind of protein", async () => {
    const foods = ["Tuna", "Salmon", "Cod", "Chicken breast", "Ground beef", "Tofu"].map((name, i) => protein(i + 1, { name }));
    const cards = await run({ kind: "meal", count: 3, wish: "tuna or salmon" }, foods);
    expect(cards.map((c) => c.anchorProtein)).toEqual(expect.arrayContaining(["Tuna", "Salmon"]));
  });
  it("says foods were hidden, not that none fits, when the search could not verify any anchor", async () => {
    const cards = await run({ kind: "meal", count: 3 }, proteins().map((food) => ({ ...food, unverified: true })));
    expect(jsonOf(cards)).toEqual({ cards: [], message: LABELS_HIDDEN_MESSAGE });
  });
  it("searches Eats foods concurrently and reuses each query while composing candidates", async () => {
    const ports = makePorts(proteins());
    const baseSearch = ports.searchFoods;
    let [active, maxActive] = [0, 0];
    const calls = new Map<string, number>();
    ports.searchFoods = vi.fn(async (userId, query, limit) => {
      active += 1; maxActive = Math.max(maxActive, active);
      calls.set(query.toLowerCase(), (calls.get(query.toLowerCase()) ?? 0) + 1);
      await new Promise((r) => setTimeout(r, 2));
      try { return await baseSearch(userId, query, limit); } finally { active -= 1; }
    });
    expect(await suggestOptions({ kind: "meal", count: 5 }, ports)).toHaveLength(5);
    expect(maxActive).toBeGreaterThan(1);
    expect([...calls.values()].every((c) => c === 1)).toBe(true);
  });
  it("fills lean Eats-list protein suggestions to the meal target before admission", async () => {
    const row = (i: number, name: string, k: number, p: number, c: number, f: number) =>
      protein(i, { name, kcalPer100g: k, proteinPer100g: p, carbsPer100g: c, fatPer100g: f, portionGrams: null });
    const foods = [
      row(1, "Chicken breast, roasted", 165, 31, 0, 3.6), row(2, "Turkey breast, roasted", 135, 30, 0, 1),
      row(3, "Tuna, light, canned in water", 116, 25.5, 0, 0.8), row(4, "Pork tenderloin, roasted", 143, 26, 0, 3.5),
      row(5, "Beef sirloin, grilled", 217, 27, 0, 12), row(6, "Avocado, raw", 160, 2, 8.5, 14.7),
      row(7, "Olive oil", 884, 0, 0, 100), row(8, "Rice, white, cooked", 130, 2.7, 28, 0.3),
    ];
    const target = { kcal: 522, protein: 37, carbs: 32, fat: 28 };
    const cards = await run({ kind: "meal", count: 5 }, foods, { target });
    expect(cards).toHaveLength(5);
    expect(cards.every((c) => Math.abs(c.totals.kcal - target.kcal) <= target.kcal * 0.15 && c.items.length >= 3)).toBe(true);
  });
  it("caps snacks at 300 kcal, handles remainders, rounding, named slots, and zero left", async () => {
    const base = await run({ kind: "snack", count: 5 });
    expect(base).toHaveLength(5);
    expect(base.every((c) => c.target.kcal === 300 && c.totals.kcal <= 300)).toBe(true);
    const remCards = await run({ kind: "snack", count: 1 },
      [protein(1, { kcalPer100g: 240, proteinPer100g: 20, carbsPer100g: 19, fatPer100g: 7, portionGrams: 100 })],
      { target: { kcal: 240, protein: 20, carbs: 25, fat: 8 } });
    expect(remCards.length).toBeGreaterThanOrEqual(1);
    expect(remCards.every((c) => c.target.kcal === 240 && c.totals.kcal <= 240)).toBe(true);
    const named = await run({ kind: "snack", count: 5, slot: "meal-2" }, proteins(),
      { target: { kcal: 900, protein: 90, carbs: 120, fat: 30 } });
    expect(named).toHaveLength(5);
    expect(named.every((c) => c.target.kcal === 300 && c.totals.kcal <= 300)).toBe(true);
    const rounded = await run({ kind: "snack", count: 1 }, [protein(1, { kcalPer100g: 241 })]);
    expect(rounded).toHaveLength(1);
    expect(rounded[0].totals.kcal).toBeLessThanOrEqual(300);
    const empty = await run({ kind: "snack", count: 3 }, proteins(), { target: { kcal: 0, protein: 0, carbs: 0, fat: 0 } });
    expect(empty).toEqual([]);
    expect(jsonOf(empty)).toEqual({ cards: [], message: "There are no calories left in today's target for a snack." });
  });
  it.each([
    ["a small snack", 200, false], ["a big snack", 300, false], ["30 g protein snack", 300, false],
    ["a 450 kcal snack", 450, false], ["a 150 g snack", TARGET.kcal, true],
  ])("only lifts the snack cap for an explicit portion size: %s", async (wish, expectedTarget, exceeds300) => {
    const cards = await run({ kind: "snack", count: 5, wish });
    expect(cards.every((c) => c.target.kcal === expectedTarget)).toBe(true);
    expect(cards.every((c) => (exceeds300 ? c.totals.kcal > 300 : c.totals.kcal <= expectedTarget))).toBe(true);
  });
  it("recomputes miss line after capping, keeps formula order when all vetoed, and explains all blocked", async () => {
    const capped = await run({ kind: "snack", count: 1 },
      [protein(1, { kcalPer100g: 200, proteinPer100g: 20, carbsPer100g: 20, fatPer100g: 6, portionGrams: 100 })],
      { target: { kcal: 24, protein: 2.4, carbs: 2.4, fat: 0.7 } });
    expect(capped).toHaveLength(1);
    expect([capped[0].fitsTarget, capped[0].fitNote]).toEqual([true, null]);
    for (const kind of ["snack", "meal"] as const) {
      const cards = await run({ kind, count: 3 }, proteins(), { jev: jevAll(() => 0) });
      expect(cards.length).toBeGreaterThanOrEqual(3);
      expect(cards.every((c) => c.rankNote?.startsWith("fits") && !c.rankNote.includes("not a"))).toBe(true);
    }
    const meal = await run({ kind: "meal", count: 3 }, proteins(), { evidence: () => facts({ onEatsList: false, onAvoidList: true }) });
    expect([...meal]).toEqual([]);
    expect(meal.message).toBe(NO_MEAL_FIT_MESSAGE);
  });
  it("drops a Jev-rejected fourth candidate and enforces 0.60 confidence gate once live", () => withVetoLive(true, async () => {
    const cards = await run({ kind: "snack", count: 5 }, proteins(), { jev: jevAll((k) => (k === "plausible_3" ? 0 : 2)) });
    expect(cards.map((c) => c.anchorProtein)).not.toContain("Protein 4");
    expect(cards.at(-1)?.rankNote).toContain("natural snack");
    expect(cards.every((c) => c.provenance?.ai === true && c.provenance.source === "jev")).toBe(true);
    expect(cards[0].provenance).toEqual({ ai: true, source: "jev", purpose: "suggest-options" });
    const conf = (confidence: number) => run({ kind: "meal", count: 5 }, proteins(),
      { jev: jevAll((k) => ({ ...scoreAnswer(k === "plausible_0" ? 0.8 : 2), confidence })) });
    expect((await conf(0.6)).map((c) => c.anchorProtein)).not.toContain("Protein 1");
    expect((await conf(0.59)).map((c) => c.anchorProtein)).toContain("Protein 1");
  }));
  it("ranks by macro fit times plausibility, dedupes anchors, and falls back when Jev is down", async () => {
    const mod = await import("@/lib/coach/suggest") as typeof import("@/lib/coach/suggest") & {
      suggestionRank?: (fit: number, score: number | undefined) => number;
    };
    expect(mod.suggestionRank).toBeTypeOf("function");
    expect(mod.suggestionRank?.(0.8, 1.5)).toBeCloseTo(0.6);
    expect(mod.suggestionRank?.(0.8, undefined)).toBe(0.8);
    const [first, dupRef, dupLabel] = [protein(1, { name: "Chicken" }), protein(2, { name: "Chicken" }),
      protein(1, { name: "Chicken breast" })];
    const deduped = await run({ kind: "meal", count: 5 }, [first], {
      eatsNames: async () => ["Chicken", "Chicken breast"],
      searchFoods: vi.fn(async (_u, q) => (q === "Chicken" ? [first, dupRef] : [dupLabel])),
    });
    expect(deduped.filter((c) => c.anchorProtein === "Chicken")).toHaveLength(1);
    expect(deduped.some((c) => c.anchorProtein === "Chicken breast")).toBe(false);
    const list = [240, 245, 250, 255, 260, 265].map((kcalPer100g, i) => protein(i + 1, { kcalPer100g }));
    const fb = await run({ kind: "meal", count: 5 }, list, { jev: async () => null });
    expect(fb.map((c) => c.anchorProtein)).toEqual(["Protein 1", "Protein 2", "Protein 3", "Protein 4", "Protein 5"]);
    expect(fb.every((c) => /^fits \d+ %$/.test(c.rankNote ?? "") && c.provenance?.ai === false && c.provenance.source === "app"))
      .toBe(true);
  });
  it("reports shortfalls, sizes fit-remaining near next slot, blocks allergens, and collects composed cards", async () => {
    const one = await run({ kind: "recipe", count: 5 }, [protein(1)]);
    expect(one).toHaveLength(1);
    expect(one[0].shortfallNote).toBe("1 of 5 fit your remaining macros");
    const close = await run({ kind: "meal", count: 5 },
      [protein(1), protein(2, { kcalPer100g: 313 }), protein(3), protein(4, { kcalPer100g: 313 }), protein(5)]);
    expect(close.map((c) => c.anchorProtein)).toEqual(["Protein 1", "Protein 3", "Protein 5"]);
    expect(close[0].shortfallNote).toBe("3 of 5 fit your remaining macros");
    const next = await run({ kind: "meal", count: 5, fitRemaining: true }, proteins(),
      { target: { kcal: 600, protein: 60, carbs: 60, fat: 9.6 } });
    expect(next).toHaveLength(5);
    expect(next.every((c) => c.target.kcal === 600 && Math.abs(c.totals.kcal - 600) <= 90 && c.totals.kcal < 1400)).toBe(true);
    const clean = await run({ kind: "meal", count: 5 },
      [protein(1, { name: "Wheat protein", allergenTags: ["gluten"] }), ...Array.from({ length: 5 }, (_, i) => protein(i + 2))]);
    expect(clean.flatMap((c) => c.items).map((i) => i.name)).not.toContain("Wheat protein");
    expect(clean.every((c) => c.flagged.length === 0)).toBe(true);
    const [a, b] = [{ wish: "one" } as never, [{ wish: "two" }, { wish: "three" }] as never];
    expect(collectComposed([], "compose_meal", a)).toEqual([a]);
    expect(collectComposed([a], "suggest_options", b)).toEqual([a, ...b]);
  });
});

describe("anchors, time budget, and shortlist veto", () => {
  it("searches protein anchors first, caps search limit at 3, and handles build/8s timeouts", async () => {
    const turkey = protein(301, { name: "Turkey breast" });
    const search = vi.fn(async (_u: string, q: string) => (q === "Turkey breast" ? [turkey] : []));
    const anchored = await run({ kind: "meal", count: 1 }, [turkey], {
      eatsNames: async () => [...Array.from({ length: 30 }, (_, i) => `Almond butter ${i}`), "Turkey breast"],
      eatsAnchors: async () => ["Turkey breast"], searchFoods: search, jev: async () => null,
    });
    expect(anchored.map((c) => c.anchorProtein)).toEqual(["Turkey breast"]);
    expect(search.mock.calls.map((c) => c[1])).not.toContain("Almond butter 0");
    const limitPorts = makePorts(proteins());
    expect(await suggestOptions({ kind: "meal", count: 5 }, limitPorts)).toHaveLength(5);
    expect(Math.max(...(limitPorts.searchFoods as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[2] as number)))
      .toBeLessThanOrEqual(3);
    const foods = [protein(21), protein(22)];
    const jev = vi.fn(jevAll());
    const partial = await withFakeTimers(SUGGEST_BUILD_BUDGET_MS, () =>
      run({ kind: "meal", count: 3 }, foods, { ...slowSearch(foods, 6), jev }));
    expect(partial.map((c) => c.anchorProtein)).toEqual(["Protein 21", "Protein 22"]);
    expect(jev).not.toHaveBeenCalled();
    expect(partial).toMatchObject({ partial: true, message: "Here are the 2 I could build in time — ask again for more." });
  });
  it.each([
    ["evidence outlasts 8s", () => ({ ...slowSearch([protein(21)], 1), suggestionEvidence: () => new Promise<never>(() => {}) })],
    ["target hangs past 8s", () => ({ target: async () => new Promise<never>(() => {}) })],
  ])("withholds cards with the timeout message when %s", async (_label, over) => {
    const cards = await withFakeTimers(8_000, () => run({ kind: "meal", count: 2 }, [protein(21)], over()));
    expect(cards).toHaveLength(0);
    expect(jsonOf(cards)).toEqual({ cards: [], partial: true, message: TIMEOUT_BUILD_MSG });
  });
  it("caps Jev's shortlist at 8 with noRetry and preserves ordering invariants", async () => {
    const jev = vi.fn(jevAll());
    const cards = await run({ kind: "meal", count: 5 }, proteins(10), {
      systemOne: (p, callOpts) => jev({ ...p.state, __callOptions: callOpts }, p.questions),
    });
    expect(cards.length).toBeGreaterThanOrEqual(3);
    expect(jev).toHaveBeenCalledOnce();
    const state = jev.mock.calls[0][0] as { candidates: unknown[]; __callOptions: { noRetry?: boolean } };
    expect(state.candidates.length).toBeLessThanOrEqual(8);
    expect(state.__callOptions.noRetry).toBe(true);
    const nullCards = await run({ kind: "meal", count: 5 }, proteins(10), { jev: async () => null });
    expect(nullCards.length).toBeGreaterThanOrEqual(3);
    expect(nullCards.every((c) => c.rankNote?.startsWith("fits"))).toBe(true);
    expect((await run({ kind: "meal", count: 5 }, proteins(10), { jev: jevAll(() => 0) })).length).toBeGreaterThanOrEqual(3);
    const fits = (await run({ kind: "meal", count: 10 }, proteins(10), { jev: jevAll((_k, i) => (i < 2 ? 2 : 1)) }))
      .map((c) => c.fitsTarget);
    const firstMiss = fits.indexOf(false);
    if (firstMiss !== -1) expect(fits.slice(firstMiss).every((f) => !f)).toBe(true);
  });
  it.each([[false, 5, true], [true, 3, false]])("applies shortlist veto with SUGGEST_VETO_LIVE=%s", (live, len, fitNote) =>
    withVetoLive(live, async () => {
      const cards = await run({ kind: "meal", count: 5 }, proteins(5), { jev: jevAll((_k, i) => (i < 2 ? 0 : 2)) });
      expect(cards).toHaveLength(len);
      if (fitNote) expect(cards.every((c) => c.rankNote?.startsWith("fits") && !c.rankNote.includes("not a"))).toBe(true);
    }));
});

describe("composition fillers, unchecked labels, and whole-food clearance", () => {
  const FILLER_TARGET = { kcal: 550, protein: 45, carbs: 50, fat: 18 };
  const make = (i: number, name: string, [k, p, c, f]: [number, number, number, number], over: Partial<FoodHit> = {}) =>
    protein(i, { name, kcalPer100g: k, proteinPer100g: p, carbsPer100g: c, fatPer100g: f,
      portionGrams: 100, checkedAllergens: undefined, ...over });
  const AHI = make(101, "Ahi tuna, cooked", [130, 29, 0, 1]);
  const CHICKEN = make(102, "Chicken breast, cooked", [165, 31, 0, 4]);
  const FRIED = make(103, "Chicken breast, fried, coated, from fast food / restaurant", [260, 25, 9, 13], { packaged: true });
  const ALMOND = make(104, "Almond butter", [614, 21, 19, 56], { packaged: true });
  const AVOCADO = make(105, "Avocados, raw", [160, 2, 8.5, 14.7]);
  const RICE = make(106, "Rice, white, cooked", [130, 2.7, 28, 0.3]);
  const EATS = [AHI, CHICKEN, FRIED, ALMOND, AVOCADO, RICE];
  const exactSearch = (list: FoodHit[]) => async (_u: string, q: string) =>
    list.filter((hit) => hit.name.toLowerCase() === q.toLowerCase());
  const fillerRun = (over: Parameters<typeof makePorts>[1] = {}) => run({ kind: "meal", count: 3 }, EATS, {
    profile: DAIRY_GLUTEN, target: FILLER_TARGET, eatsAnchors: async () => [AHI.name, CHICKEN.name],
    searchFoods: exactSearch(EATS), jev: async () => null,
    evidence: (_item, hit) => facts({ checkedAllergens: undefined, foodName: hit?.name ?? null,
      foodBrand: null, packaged: hit?.packaged ?? false, ingredientsText: "" }),
    ...over,
  });
  it("fills only with allowed foods, titles no-wish cards after anchor, and fetches in parallel", async () => {
    let [inFlight, peak] = [0, 0];
    const base = exactSearch(EATS);
    const cards = await fillerRun({ searchFoods: async (u, q) => {
      inFlight += 1; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 30)); inFlight -= 1; return base(u, q);
    } });
    expect(cards.length).toBeGreaterThan(0);
    expect((cards as { message?: string }).message).toBeUndefined();
    const names = cards.flatMap((c) => c.items.map((i) => i.name));
    expect(names).not.toContain(FRIED.name);
    expect(names).not.toContain(ALMOND.name);
    expect(cards.every((c) => c.items.every((i) => i.verdict === "allowed") && c.wish === c.anchorProtein)).toBe(true);
    expect(peak).toBeGreaterThanOrEqual(4);
  });
  it("skips unverified fillers in suggestions, marks direct compose, orders by role, and dedupes bananas", async () => {
    const comp = (list: FoodHit[], wish: string, anchorProtein?: string) => composeMeal(
      "u1", { wish, target: FILLER_TARGET, ...(anchorProtein ? { anchorProtein, exclude: [], fillTarget: true } : {}) },
      DAIRY_GLUTEN, { searchFoods: exactSearch(list), eatsNames: async () => list.map((h) => h.name) },
    );
    const filledNames = (await comp(EATS, "meal", AHI.name)).items.map((i) => i.name);
    expect(filledNames).not.toContain(ALMOND.name);
    expect(filledNames).toContain(AVOCADO.name);
    expect((await comp(EATS, "ahi tuna with almond butter")).items.find((i) => i.name === ALMOND.name)?.verdict)
      .toBe("unverified");
    const fats = Array.from({ length: 9 }, (_, i) =>
      make(110 + i, `Almond butter ${String.fromCharCode(97 + i)}`, [614, 21, 19, 56], { packaged: true }));
    expect((await comp([AHI, AVOCADO, ...fats, RICE], "meal", AHI.name)).items.map((i) => i.name)).toContain(RICE.name);
    const bananas = [make(120, "Banana, medium", [89, 1.1, 23, 0.3], { portionGrams: 40 }),
      make(121, "Banana, raw", [89, 1.1, 23, 0.3], { portionGrams: 40 })];
    expect((await comp([AHI, AVOCADO, ...bananas], "meal", AHI.name)).items
      .filter((i) => i.name.startsWith("Banana")).length).toBeLessThanOrEqual(1);
  });
  it("applies the human-food gate and prefers ownFood over catalog search", async () => {
    const unjudged = (packaged: boolean) => fillerRun({ evidence: (_i, hit) => facts({
      checkedAllergens: undefined, foodName: hit?.name ?? null, foodBrand: null, packaged, ingredientsText: "", facets: {} }) });
    const whole = await unjudged(false);
    expect((whole as { message?: string }).message).toBeUndefined();
    expect(whole.length).toBeGreaterThan(0);
    expect(await unjudged(true)).toHaveLength(0);
    const [searchHit, fallbackSearch] = [vi.fn(exactSearch(EATS)), vi.fn(exactSearch(EATS))];
    const ownHit = vi.fn(async (_u: string, name: string) => EATS.find((h) => h.name.toLowerCase() === name.toLowerCase()) ?? null);
    expect((await fillerRun({ searchFoods: searchHit, ownFood: ownHit })).length).toBeGreaterThan(0);
    expect(ownHit).toHaveBeenCalled();
    expect(searchHit).not.toHaveBeenCalled();
    expect((await fillerRun({ searchFoods: fallbackSearch, ownFood: async () => null })).length).toBeGreaterThan(0);
    expect(fallbackSearch).toHaveBeenCalled();
  });
  it("hides unchecked foods, keeps verified ones, preserves timeout reason, and clears plain whole foods", async () => {
    const f = (i: number, checked: boolean) => protein(10 + i, { checkedAllergens: checked ? ["dairy", "gluten"] : undefined });
    const labelRun = (list: FoodHit[], extra: Parameters<typeof makePorts>[1] = {}) => run({ kind: "meal", count: 3 }, list, {
      profile: DAIRY_GLUTEN, jev: async () => null,
      evidence: (_i, hit) => facts({ checkedAllergens: hit?.checkedAllergens ?? [] }), ...extra,
    });
    const none = await labelRun([f(1, false), f(2, false), f(3, false)]);
    expect(none).toHaveLength(0);
    expect((none as { message?: string }).message).toBe(LABELS_HIDDEN_MESSAGE);
    const partial = await labelRun([f(1, true), f(2, false), f(3, false)]);
    expect(partial.map((c) => c.anchorProtein)).toEqual(["Protein 11"]);
    expect(partial[0].shortfallNote).toBe(LABELS_HIDDEN_MESSAGE);
    expect(JSON.stringify(partial).toLowerCase()).not.toContain("safe");
    const slowFoods = [f(1, false), f(2, false)];
    const timed = await withFakeTimers(SUGGEST_BUILD_BUDGET_MS, () => labelRun(slowFoods, slowSearch(slowFoods, 2)));
    expect(timed).toHaveLength(0);
    expect((timed as { message?: string }).message).toBe(LABELS_HIDDEN_MESSAGE);
    const wf = (i: number, name: string) => protein(200 + i, { name, catalogFoodRevisionId: 1, checkedAllergens: undefined });
    const wfRun = (list: FoodHit[], packagedName?: string) => run({ kind: "meal", count: 3 }, list, {
      profile: DAIRY_GLUTEN, jev: async () => null,
      evidence: (_i, hit) => facts({ checkedAllergens: undefined, foodName: hit?.name ?? null, foodBrand: null,
        ingredientsText: "", ...(packagedName ? { packaged: hit?.name === packagedName } : {}) }),
    });
    const plain = await wfRun([wf(1, "Ahi tuna, cooked"), wf(2, "Chicken breast"), wf(3, "Broccoli")]);
    expect(plain.map((c) => c.anchorProtein)).toEqual(expect.arrayContaining(["Ahi tuna, cooked", "Chicken breast", "Broccoli"]));
    expect((plain as { message?: string }).message).toBeUndefined();
    const whey = await wfRun([wf(4, "Beverages, Protein powder whey based"), wf(5, "Chicken breast")]);
    expect(whey.map((c) => c.anchorProtein)).not.toContain("Beverages, Protein powder whey based");
    expect(whey.map((c) => c.anchorProtein)).toContain("Chicken breast");
    const pkg = await wfRun([wf(6, "Chicken breast"), wf(7, "Broccoli")], "Chicken breast");
    expect(pkg.map((c) => c.anchorProtein)).not.toContain("Chicken breast");
    expect(pkg.map((c) => c.anchorProtein)).toContain("Broccoli");
  });
});
