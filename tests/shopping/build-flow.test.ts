// Consolidated build-flow reducer, save runner, AI rank order, and build-candidates deck tests.
import { describe, expect, it, vi } from "vitest";
import { buildCandidates, sourceLabel, type CandidateInput } from "@/lib/shopping/build-candidates";
import { applyRankOrder } from "@/lib/shopping/build-rank-client";
import {
  buildReducer, canSwapMeals, initialBuildState, MAX_MEAL_ROUNDS, newSaveProgress, previewInput,
  planDraftProblem, runSave, SAVE_TARGET_CHANGED, savePlan, saveSummary, saveTarget, swappableRecipeIds,
  type BuildAction, type BuildState, type MealCard, type SaveDeps,
} from "@/lib/shopping/build-flow";
import { DeadlineExceeded } from "@/lib/fetch-with-deadline";
import { defaultShoppingDraft, type ShoppingDraft } from "@/lib/shopping/contracts";

const draft = { ...defaultShoppingDraft("2026-10-20", "UTC"), mealCoverage: ["meal-1", "meal-3"] };
const run = (state: BuildState, ...actions: BuildAction[]) => actions.reduce(buildReducer, state);
const meal = (recipeId: string, slotId = "meal-1", date = "d"): MealCard =>
  ({ key: `${date}|${slotId}|${recipeId}`, recipeId, name: `Recipe ${recipeId}`, date, slotId, kcal: 500, proteinG: 30 });
const row = (name: string, source: CandidateInput["source"], ruleMark: CandidateInput["ruleMark"] = null) =>
  ({ name, source, ruleMark });
const withDeck = (names: string[], extra: Parameters<typeof buildCandidates>[0] = { sources: [], avoid: [], pantry: [], listed: [] }) => {
  const built = buildCandidates({ ...extra, sources: [...extra.sources, ...names.map((n) => row(n, "favored"))] });
  return run(initialBuildState(draft), { type: "next" }, { type: "deck-loaded", cards: built.candidates,
    leftOutByRules: built.leftOutByRules, total: built.total, provenance: { ai: false, source: "app" } });
};
const atMeals = (state: BuildState, cards: MealCard[]) => {
  const moved = run(state, { type: "yes-to-rest" }, { type: "next" });
  return run(moved, { type: "preview-loaded", request: moved.meals.request, previewId: "p1", cards });
};

describe("build candidates and build flow", () => {
  it("orders, dedupes, filters avoid/pantry/listed, drops blocked, and caps deck at 30", () => {
    const basic = buildCandidates({ sources: [row("Lentils", "recipe"), row("Rice", "meal"), row("Eggs", "favored")],
      avoid: [], pantry: [], listed: [] }).candidates;
    expect([basic.map((c) => c.name), sourceLabel(basic[1]), sourceLabel(basic[2])])
      .toEqual([["Eggs", "Rice", "Lentils"], "From a saved meal", "From a saved recipe"]);
    const deduped = buildCandidates({ sources: [row("Eggs, large", "favored"), row("eggs", "starred"),
      row("  EGGS ", "recipe"), row("Crème fraîche", "eaten"), row("Creme fraiche", "meal")],
    avoid: [], pantry: [], listed: [] }).candidates;
    expect([deduped.length, deduped[0], deduped[1].sources]).toEqual([2,
      expect.objectContaining({ name: "Eggs, large", sources: ["favored", "starred", "recipe"] }), ["eaten", "meal"]]);
    const filtered = buildCandidates({ sources: [row("Peanuts", "eaten"), row("Milk", "favored"),
      row("Oats", "starred"), row("Kale", "favored")], avoid: ["Peanuts, roasted"], pantry: ["oats"], listed: ["Milk"] });
    const unknown = { verdict: "unknown" as const, reason: "Tofu could not be checked." };
    const ruled = buildCandidates({ sources: [row("Shrimp", "favored", { verdict: "blocked", reason: "Shellfish allergy." }),
      row("Tofu", "favored", unknown), row("Shrimp", "eaten")], avoid: [], pantry: [], listed: [] });
    const capped = buildCandidates({ sources: Array.from({ length: 40 }, (_, i) => row(`Food ${i}`, "favored")),
      avoid: [], pantry: [], listed: [] });
    expect([filtered.candidates.map((c) => c.name), filtered.leftOutByRules, ruled.leftOutByRules,
      ruled.candidates, capped.candidates.length, capped.total, capped.candidates[0].id])
      .toEqual([["Kale"], 0, 1, [expect.objectContaining({ name: "Tofu", ruleMark: unknown })], 30, 40, "c1"]);
  });

  it("handles rules, navigation, budget/currency replanning, draft/store caps, no pre-save writes, and rank order", () => {
    const ruled = withDeck([], { sources: [row("Peanuts", "favored"), row("Eggs", "favored"),
      row("Shrimp", "eaten", { verdict: "blocked", reason: "Shellfish." })], avoid: ["Peanuts"], pantry: [], listed: [] });
    expect([ruled.ingredients.cards.map((c) => c.name), ruled.ingredients.leftOutByRules]).toEqual([["Eggs"], 1]);
    const [a, b, c] = [run(withDeck(["A", "B", "C", "D"]), { type: "answer", answer: "no" }, { type: "yes-to-rest" }),
      run(withDeck(["A", "B"]), { type: "answer", answer: "yes" }, { type: "back" }),
      atMeals(withDeck(["A"]), [meal("r1", "meal-1", "2026-10-20")])];
    expect([a.ingredients.answers, a.ingredients.index, b.ingredients.index, b.ingredients.answers,
      run(b, { type: "back" }).step, run(c, { type: "back" }).step])
      .toEqual([{ c1: "no", c2: "yes", c3: "yes", c4: "yes" }, 4, 0, {}, "budget", "ingredients"]);
    const set = run(initialBuildState(draft), { type: "budget", amount: 80, currency: "USD" });
    expect(set.draft).toMatchObject({ budgetAmount: 80, currency: "USD" });
    expect(run(set, { type: "skip" })).toMatchObject({ step: "ingredients", draft: { budgetAmount: null, currency: null } });
    expect(run(initialBuildState(draft), { type: "budget", amount: null, currency: "CAD" }))
      .toMatchObject({ step: "budget", draft: { budgetAmount: null, currency: "CAD" } });
    const curr = run(c, { type: "budget", amount: null, currency: "USD" });
    const bud = run(c, { type: "budget", amount: 50, currency: "USD" });
    expect([curr.meals.status, curr.meals.previewId, run(curr, { type: "budget", amount: null, currency: "USD" }).draft.currency,
      bud.meals.status, bud.meals.previewId, bud.meals.request,
      run(c, { type: "budget", amount: null, currency: null }).meals.previewId])
      .toEqual(["idle", null, "USD", "idle", null, c.meals.request + 1, "p1"]);
    expect([planDraftProblem({ ...draft, endDate: "2026-11-19" }), planDraftProblem({ ...draft, endDate: "2026-11-20" })])
      .toEqual([null, "Pick 31 days or fewer."]);
    let stores = initialBuildState(draft);
    for (let i = 0; i < 7; i += 1) {
      stores = run(stores, { type: "toggle-store", store: { id: `s${i}`, name: `Store ${i}`, lat: 0, lon: 0, distanceM: 1 } });
    }
    const deps: SaveDeps = { accept: vi.fn(), create: vi.fn(), rename: vi.fn(), addLine: vi.fn(), newId: () => "id" };
    const ready = run(atMeals(withDeck(["A", "B"]), [meal("r1")]),
      { type: "yes-to-rest" }, { type: "next" }, { type: "skip" }, { type: "title", title: "Big shop" });
    expect([stores.stores.length, ready.step, saveSummary(ready)]).toEqual([5, "save", "2 items · 1 meal"]);
    for (const fn of [deps.accept, deps.create, deps.rename, deps.addLine]) expect(fn).not.toHaveBeenCalled();
    const yesOnly = run(atMeals(withDeck(["Eggs", "Milk"]), []),
      { type: "back" }, { type: "back" }, { type: "back" }, { type: "answer", answer: "yes" }, { type: "answer", answer: "no" });
    expect([savePlan(yesOnly)?.items, applyRankOrder([{ id: "c1" }, { id: "c2" }, { id: "c3" }], ["c3", "x9", "c1", "c3"])
      .map((i) => i.id)]).toEqual([[{ key: "eggs", name: "Eggs" }], ["c3", "c1", "c2"]]);
  });

  it("swaps No meals honoring Yes recipes, enforces 2-round cap, ignores stale previews, and handles foods-only/retry", () => {
    let s = run(atMeals(withDeck(["A"]), [meal("r1", "meal-1", "2026-10-20"), meal("r2", "meal-3", "2026-10-20")]),
      { type: "answer", answer: "yes" }, { type: "answer", answer: "no" });
    expect(canSwapMeals(s)).toBe(true);
    s = run(s, { type: "swap-no-meals" });
    expect([s.meals.status, previewInput(s).excludeRecipeIds]).toEqual(["loading", ["r2"]]);
    s = run(s, { type: "preview-loaded", request: s.meals.request, previewId: "p2",
      cards: [meal("r1", "meal-1", "2026-10-20"), meal("r3", "meal-3", "2026-10-20")] });
    expect([s.meals.index, s.meals.cards[1].recipeId]).toEqual([1, "r3"]);
    let capped = atMeals(withDeck(["A"]), [meal("r0")]);
    for (let r = 1; r <= MAX_MEAL_ROUNDS; r += 1) {
      capped = run(capped, { type: "answer", answer: "no" }, { type: "swap-no-meals" });
      capped = run(capped, { type: "preview-loaded", request: capped.meals.request, previewId: `p${r}`, cards: [meal(`r${r}`)] });
    }
    capped = run(capped, { type: "answer", answer: "no" });
    expect([capped.meals.rounds, canSwapMeals(capped), run(capped, { type: "swap-no-meals" }) === capped,
      run(capped, { type: "next" }).step, run(capped, { type: "keep-these" }).step])
      .toEqual([MAX_MEAL_ROUNDS, false, true, "meals", "stores"]);
    const waiting = run(withDeck(["A"]), { type: "yes-to-rest" }, { type: "next" });
    expect(run(waiting, { type: "preview-loaded", request: waiting.meals.request - 1, previewId: "old", cards: [] })).toBe(waiting);
    const shared = run(atMeals(withDeck(["A"]), [meal("r1", "meal-1", "d1"), meal("r1", "meal-1", "d2"), meal("r2", "meal-3", "d2")]),
      { type: "answer", answer: "yes" }, { type: "answer", answer: "no" }, { type: "answer", answer: "no" });
    expect([swappableRecipeIds(shared), previewInput(run(shared, { type: "swap-no-meals" })).excludeRecipeIds,
      canSwapMeals(run(atMeals(withDeck(["A"]), [meal("r1", "meal-1", "d1"), meal("r1", "meal-1", "d2")]),
        { type: "answer", answer: "yes" }, { type: "answer", answer: "no" }))]).toEqual([["r2"], ["r2"], false]);
    let foods = run(withDeck(["A", "B"]), { type: "yes-to-rest" }, { type: "next" });
    expect(run(foods, { type: "foods-only" }).step).toBe("meals");
    foods = run(foods, { type: "preview-failed", request: foods.meals.request, message: "No recipes fit." },
      { type: "foods-only" }, { type: "skip" }, { type: "title", title: "Foods" });
    expect([saveSummary(foods), savePlan(foods)?.previewId]).toEqual(["2 items · no meals", undefined]);
    expect(savePlan(foods)).toMatchObject({ title: "Foods", draft: { title: "Foods" } });
    expect(run(foods, { type: "edit-plan", draft: { ...draft, endDate: "2026-10-22" } }).meals)
      .toMatchObject({ skipped: false, status: "loading" });
    let retry = run(withDeck(["A"]), { type: "yes-to-rest" }, { type: "next" });
    retry = run(retry, { type: "preview-failed", request: retry.meals.request, message: "Offline." },
      { type: "foods-only" }, { type: "back" }, { type: "retry-preview" });
    expect(retry.meals).toMatchObject({ skipped: false, status: "loading" });
    expect(savePlan(run(retry, { type: "preview-loaded", request: retry.meals.request, previewId: "p9",
      cards: [meal("r1", "meal-1", "2026-10-20")] }))).toMatchObject({ previewId: "p9" });
  });

  it("saves once, retries partial failures with same request ids, guards targets, and handles foods-only", async () => {
    const calls = (f: unknown) => (f as ReturnType<typeof vi.fn>).mock.calls.length;
    const mkDeps = (over: Partial<SaveDeps> = {}): SaveDeps & { periods: string[] } => {
      let next = 0;
      const periods: string[] = [];
      const seen = (id: string) => { if (!periods.includes(id)) periods.push(id); };
      return { periods, newId: () => `req-${++next}`, addLine: vi.fn(async () => ({})),
        accept: vi.fn(async (_p: string, id: string) => {
          seen(id); return { period: { id: "period-1", revision: 1 }, lines: [{ name: "Rice" }] };
        }),
        create: vi.fn(async (_d: ShoppingDraft, id: string) => { seen(id); return { id: "period-2", revision: 1 }; }),
        rename: vi.fn(async (id: string) => ({ id, revision: 2 })), ...over };
    };
    const plan = { previewId: "p1", title: "Big shop", items: [{ key: "eggs", name: "Eggs" }, { key: "rice", name: "Rice" }] };
    const foods = { draft: { ...draft, title: "Big shop" }, title: "Big shop", items: plan.items };
    const clean = mkDeps();
    expect([(await runSave(plan, newSaveProgress(clean.newId), clean)).status, clean.periods.length]).toEqual(["done", 1]);
    expect(clean.rename).toHaveBeenCalledWith("period-1", "Big shop", 1, expect.any(String));
    expect(clean.addLine).toHaveBeenCalledTimes(1);
    expect(clean.addLine).toHaveBeenCalledWith("period-1", "Eggs", expect.any(String));
    const retryCase = async (target: typeof plan | typeof foods, failed: string[],
      make: (isFailing: () => boolean) => Partial<SaveDeps>) => {
      let fail = true;
      const d = mkDeps(make(() => fail));
      const first = await runSave(target, newSaveProgress(d.newId), d);
      expect(first).toMatchObject({ status: "partial", failed });
      fail = false;
      expect((await runSave(target, first.progress, d)).status).toBe("done");
      return { d, first };
    };
    const failAdd = (f: () => boolean) => ({ addLine: vi.fn(async () => { if (f()) throw new Error("offline"); return {}; }) });
    const lr = await retryCase(plan, ["Eggs"], failAdd);
    expect([calls(lr.d.accept), calls(lr.d.rename)]).toEqual([1, 1]);
    expect(lr.d.addLine).toHaveBeenLastCalledWith("period-1", "Eggs", lr.first.progress.lineRequestIds.eggs);
    const rr = await retryCase(plan, ["title"], (f) => ({
      rename: vi.fn(async (id: string) => { if (f()) throw new Error("timeout"); return { id, revision: 2 }; }),
    }));
    const rIds = (rr.d.rename as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[3]);
    expect([rIds.length, rIds[1]]).toEqual([2, rIds[0]]);
    const guard = mkDeps();
    const start = { ...newSaveProgress(guard.newId), sentFor: saveTarget(foods) };
    await expect(runSave(plan, start, guard)).rejects.toThrow(SAVE_TARGET_CHANGED);
    expect([calls(guard.accept), calls(guard.create)]).toEqual([0, 0]);
    expect((await runSave(foods, start, guard)).status).toBe("done");
    const noAnswer = (f: () => boolean) => ({ addLine: vi.fn(async () => { if (f()) throw new DeadlineExceeded("commit", 10_000); return {}; }) });
    const hung = await retryCase(foods, ["Eggs", "Rice"], noAnswer);
    expect((hung.d.addLine as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[1])).toEqual(["Eggs", "Eggs", "Eggs", "Rice"]);
    const stale = mkDeps({ accept: vi.fn(async () => { throw new Error("stale"); }) });
    await expect(runSave(plan, newSaveProgress(stale.newId), stale)).rejects.toThrow("stale");
    expect([calls(stale.rename), calls(stale.addLine)]).toEqual([0, 0]);
    const fd = await retryCase(foods, ["Eggs", "Rice"], failAdd);
    expect(fd.d.create).toHaveBeenCalledWith(foods.draft, fd.first.progress.acceptRequestId);
    expect([calls(fd.d.accept), calls(fd.d.rename), calls(fd.d.create), fd.d.periods.length]).toEqual([0, 0, 1, 1]);
    expect(fd.d.addLine).toHaveBeenLastCalledWith("period-2", "Rice", expect.any(String));
  });
});
