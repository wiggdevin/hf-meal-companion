// @vitest-environment jsdom
/**
 * Today's planned-recipe reader (components/today/useAcceptedRecipes.ts) when the server's rules token
 * moves (JA-014, Astra verify of b550c1b): the old clear goes at once, not when the next answer
 * lands, and an answer that could not be judged is asked for again after a sync.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import type { Food } from "@/lib/foods";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, noteRulesToken, resetFoodRulesMemoryForTests, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { resolveDay } from "@/lib/resolve";
import { RECIPE_RETRY_MS } from "@/lib/recipes/recipe-freshness";
import { defaultSettings, defaultStore } from "@/lib/store";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const DAY = "2026-10-06";
const known = (value: number) => ({ value, status: "known", sourceRevisionId: 1 });
const row = (ruleMark: unknown) => ({ id: "s", localDate: DAY, slotId: "meal-2", recipeId: "bowl", recipeRevisionId: "bowl-v1",
  recipeName: "Chicken bowl", servingFraction: 1, ingredientSnapshot: [{ seq: 1, name: "Rice", foodRefId: null,
    foodDbId: null, foodRevisionId: null, quantity: 1, unit: "cup", grams: 150, purchaseGrams: 150, state: "raw" }],
  nutritionSnapshot: { kcal: known(500), protein: known(40), carbs: known(45), fat: known(15) },
  exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1, ruleMark });
const BLOCKED = { verdict: "blocked", reason: "Sauce has peanut, which your rules exclude." };
const judged = (mark: unknown) => Response.json({ selections: [row(mark)], ruleFlags: [] });

const read = vi.fn<() => Promise<Response>>();
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
/** What Today's card reads: the resolved slot under the accepted rows the hook holds now. */
const mark = (accepted: ReturnType<typeof useAcceptedRecipes>["accepted"], foods: Record<string, Food> = {}) => {
  const set = new StampedEligibleSet([], new Map(), foodRulesKey(defaultSettings()), foodRulesEpoch(), null, undefined, ACCOUNT);
  const inputs = todayResolveInputs({ ...defaultStore(), foods }, DAY, { eligibleFoodIds: set, accepted, recipeAccessEnabled: true,
    ruleReviewReady: true });
  return resolveDay(...inputs.args).slots.find((slot) => slot.slot === "meal-2")?.ruleMark;
};

beforeEach(() => {
  resetFoodRulesMemoryForTests();
  unbindAccount(); bindAccount(ACCOUNT);
  noteRulesToken({ rulesVersion: 7, evidenceVersion: 3 }, ACCOUNT);
  read.mockReset();
  vi.stubGlobal("fetch", vi.fn((url: string) => (url.startsWith("/api/recipes/plan") ? read()
    : Promise.resolve(new Response("", { status: 404 })))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); localStorage.clear(); });

describe("Today's planned recipes and the server's rules token", () => {
  it("drops the old clear at once, while the new answer is still on its way", async () => {
    read.mockResolvedValueOnce(judged(null));
    const seen: unknown[] = [];
    const { result } = renderHook(() => {
      const value = useAcceptedRecipes(DAY, true);
      seen.push(value.accepted ? mark(value.accepted) : "none");
      return value;
    });
    await settle();
    expect(seen.at(-1)).toBeNull();
    const before = result.current.accepted;
    let answer!: (value: Response) => void;
    read.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    act(() => { noteRulesToken({ rulesVersion: 8, evidenceVersion: 3 }, ACCOUNT); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)).toMatchObject({ verdict: "unknown" });
    // A new object: the calendar strip caches its days by it.
    expect(result.current.accepted).not.toBe(before);
    await act(async () => { answer(judged(BLOCKED)); await new Promise((done) => setTimeout(done, 0)); });
    expect(seen.at(-1)).toEqual(BLOCKED);
  });

  it.each([
    ["could not be judged", () => Promise.resolve(Response.json({ selections: [row({ verdict: "unknown", reason: "x" })] }))],
    ["failed", () => Promise.resolve(new Response("", { status: 503 }))],
  ] as const)("asks again after a sync when the answer %s, and stops once one is judged", async (_, bad) => {
    read.mockImplementationOnce(bad);
    const { result } = renderHook(() => useAcceptedRecipes(DAY, true));
    await settle();
    read.mockImplementation(() => Promise.resolve(judged(null)));
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(mark(result.current.accepted)).toBeNull();
    expect(result.current.acceptedError).toBeNull();
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("a planned recipe and an Avoid made on this phone (B4a)", () => {
  it("a mark on one kind of a food holds the recipe made with another kind, as the server's does", async () => {
    read.mockImplementation(async () => Response.json({ ruleFlags: [], selections: [{ ...row(null), ingredientSnapshot: [
      { seq: 1, name: "Sockeye fillet", foodRefId: null, foodDbId: "salmon-wild-sockeye-cooked", foodRevisionId: null,
        quantity: 1, unit: "piece", grams: 150, purchaseGrams: 150, state: "raw" }] }] }));
    const { result } = renderHook(() => useAcceptedRecipes(DAY, true));
    await settle();
    expect(mark(result.current.accepted)).toBeNull();
    const salmon = { id: "x", name: "Salmon, Atlantic farmed, cooked", role: "protein", unit: "g",
      perUnit: { protein: 0.2, carbs: 0, fat: 0.1 }, status: "avoid", updatedAt: "2026-10-05T00:00:00Z" } as Food;
    expect(mark(result.current.accepted, { x: salmon })).toMatchObject({ verdict: "blocked",
      reason: "Sockeye fillet is on your Avoid list." });
  });

  it("a mark put from an open recipe holds the planned meal at once, before any sync", async () => {
    read.mockImplementation(async () => judged(null));
    const { result } = renderHook(() => {
      const { accepted } = useAcceptedRecipes(DAY, true);
      return accepted ? mark(accepted) : "loading";
    });
    await settle();
    expect(result.current).toBeNull();
    localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [ACCOUNT]: {
      "membership:rice": { status: "avoid", note: null, rev: 1 } } }));
    act(() => { window.dispatchEvent(new CustomEvent("recipe-avoid-changed", { detail: "Rice" })); });
    await settle();
    expect(result.current).toMatchObject({ verdict: "blocked" });
  });

  it("a stored line with no readable name does not break the page", async () => {
    read.mockImplementation(async () => Response.json({ ruleFlags: [],
      selections: [{ ...row(BLOCKED), ingredientSnapshot: [{ name: 8 }] }] }));
    const { result } = renderHook(() => useAcceptedRecipes(DAY, true));
    await settle();
    const beans = { id: "x", name: "Beans", status: "avoid" } as Food;
    expect(mark(result.current.accepted, { x: beans })).toMatchObject({ verdict: "unknown" });
  });
});

describe("which answers are asked for again (W2)", () => {
  const synced = () => act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT));
    await new Promise((done) => setTimeout(done, 0)); });
  // An eaten row is history: the server sends it with no verdict, and then names no diet flags.
  const eaten = () => { const { ruleMark: _none, ...rest } = row(null); void _none; return rest; };

  it("never for a range with nothing to judge, however often the phone syncs", async () => {
    read.mockImplementation(async () => Response.json({ selections: [eaten()] }));
    renderHook(() => useAcceptedRecipes(DAY, true));
    await settle();
    await synced(); await synced(); await synced();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("for a row judged under other diet flags than the phone's, on a sync", async () => {
    read.mockImplementation(async () => Response.json({ selections: [row(null)], ruleFlags: ["vegan"] }));
    const { result } = renderHook(() => useAcceptedRecipes(DAY, true));
    await settle();
    expect(mark(result.current.accepted)).toMatchObject({ verdict: "unknown" });
    read.mockImplementation(async () => judged(null));
    await synced();
    expect(read).toHaveBeenCalledTimes(2);
    expect(mark(result.current.accepted)).toBeNull();
    await synced();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("on a quiet open page too, a bounded number of times", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(Math, "random").mockReturnValue(1);
    try {
      const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      read.mockImplementation(async () => new Response("", { status: 503 }));
      const { result } = renderHook(() => useAcceptedRecipes(DAY, true));
      await pass(0);
      await pass(RECIPE_RETRY_MS[0]);
      expect(read).toHaveBeenCalledTimes(2);
      for (let minute = 0; minute < 120; minute += 1) await pass(60_000);
      expect(read).toHaveBeenCalledTimes(7);
      expect(vi.getTimerCount()).toBe(0);
      // A sync pass does not buy more reads; a phone back online starts over.
      act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
      await pass(0);
      expect(read).toHaveBeenCalledTimes(7);
      read.mockImplementation(async () => judged(null));
      act(() => { window.dispatchEvent(new Event("online")); });
      await pass(0);
      expect(read).toHaveBeenCalledTimes(8);
      expect(result.current.accepted).not.toBeNull();
      expect(mark(result.current.accepted)).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
  });

  it("never more than the bounded number, however many syncs pass over an answer that stays unjudged", async () => {
    read.mockImplementation(async () => Response.json({ selections: [row(null)], ruleFlags: ["vegan"] }));
    renderHook(() => useAcceptedRecipes(DAY, true));
    await settle();
    for (let pass = 0; pass < 10; pass += 1) await synced();
    // The last one still waits on its timer.
    expect(read).toHaveBeenCalledTimes(6);
  });
});
