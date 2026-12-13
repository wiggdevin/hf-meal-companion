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
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, noteRulesToken, resetFoodRulesMemoryForTests, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { resolveDay } from "@/lib/resolve";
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
const mark = (accepted: ReturnType<typeof useAcceptedRecipes>["accepted"]) => {
  const set = new StampedEligibleSet([], new Map(), foodRulesKey(defaultSettings()), foodRulesEpoch(), null, undefined, ACCOUNT);
  const inputs = todayResolveInputs(defaultStore(), DAY, { eligibleFoodIds: set, accepted, recipeAccessEnabled: true,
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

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
