// @vitest-environment jsdom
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
import { deferred } from "./_fixtures";

const ACCOUNT = "11111111-1111-4111-8111-111111111111", DAY = "2026-10-06";
const known = (value: number) => ({ value, status: "known", sourceRevisionId: 1 });
const row = (ruleMark: unknown) => ({
  id: "s", localDate: DAY, slotId: "meal-2", recipeId: "bowl", recipeRevisionId: "bowl-v1",
  recipeName: "Chicken bowl", servingFraction: 1,
  ingredientSnapshot: [{ seq: 1, name: "Rice", foodRefId: null, foodDbId: null, foodRevisionId: null,
    quantity: 1, unit: "cup", grams: 150, purchaseGrams: 150, state: "raw" }],
  nutritionSnapshot: { kcal: known(500), protein: known(40), carbs: known(45), fat: known(15) },
  exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1, ruleMark,
});
const BLOCKED = { verdict: "blocked", reason: "Sauce has peanut, which your rules exclude." };
const judged = (mark: unknown) => Response.json({ selections: [row(mark)], ruleFlags: [] });
const read = vi.fn<() => Promise<Response>>();
const settle = () => act(async () => { await new Promise((d) => setTimeout(d, 0)); });
const synced = () => act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); await new Promise((d) => setTimeout(d, 0)); });
const mark = (accepted: ReturnType<typeof useAcceptedRecipes>["accepted"], foods: Record<string, Food> = {}) => {
  const set = new StampedEligibleSet([], new Map(), foodRulesKey(defaultSettings()), foodRulesEpoch(), null, undefined, ACCOUNT);
  return resolveDay(...todayResolveInputs({ ...defaultStore(), foods }, DAY, {
    eligibleFoodIds: set, accepted, recipeAccessEnabled: true, ruleReviewReady: true,
  }).args).slots.find((s) => s.slot === "meal-2")?.ruleMark;
};

beforeEach(() => {
  resetFoodRulesMemoryForTests(); unbindAccount(); bindAccount(ACCOUNT);
  noteRulesToken({ rulesVersion: 7, evidenceVersion: 3 }, ACCOUNT);
  read.mockReset();
  vi.stubGlobal("fetch", vi.fn((url: string) => (url.startsWith("/api/recipes/plan") ? read() : Promise.resolve(new Response("", { status: 404 })))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); localStorage.clear(); });

describe("useAcceptedRecipes rules token, local Avoid, and retries", () => {
  it("drops the old clear immediately when the rules token moves", async () => {
    read.mockResolvedValueOnce(judged(null));
    const seen: unknown[] = [];
    const { result } = renderHook(() => { const v = useAcceptedRecipes(DAY, true); seen.push(v.accepted ? mark(v.accepted) : "none"); return v; });
    await settle();
    expect(seen.at(-1)).toBeNull();
    const before = result.current.accepted;
    const gate = deferred<Response>();
    read.mockImplementationOnce(() => gate.promise);
    act(() => { noteRulesToken({ rulesVersion: 8, evidenceVersion: 3 }, ACCOUNT); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)).toMatchObject({ verdict: "unknown" });
    expect(result.current.accepted).not.toBe(before);
    await act(async () => { gate.resolve(judged(BLOCKED)); await new Promise((d) => setTimeout(d, 0)); });
    expect(seen.at(-1)).toEqual(BLOCKED);
  });

  it.each([
    ["could not be judged", () => Promise.resolve(Response.json({ selections: [row({ verdict: "unknown", reason: "x" })] }))],
    ["failed", () => Promise.resolve(new Response("", { status: 503 }))],
    ["mismatched diet flags", () => Promise.resolve(Response.json({ selections: [row(null)], ruleFlags: ["vegan"] }))],
  ] as const)("retries after sync when answer %s and stops once judged", async (_, bad) => {
    read.mockImplementationOnce(bad);
    const { result } = renderHook(() => useAcceptedRecipes(DAY, true));
    await settle();
    read.mockImplementation(async () => judged(null));
    await synced();
    expect(read).toHaveBeenCalledTimes(2);
    expect(mark(result.current.accepted)).toBeNull();
    expect(result.current.acceptedError).toBeNull();
    await synced();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("holds recipes on local Avoid (cross-variant and recipe-avoid-changed event) and tolerates bad lines", async () => {
    read.mockImplementation(async () => Response.json({ ruleFlags: [], selections: [{ ...row(null), ingredientSnapshot: [
      { seq: 1, name: "Sockeye fillet", foodRefId: null, foodDbId: "salmon-wild-sockeye-cooked", foodRevisionId: null,
        quantity: 1, unit: "piece", grams: 150, purchaseGrams: 150, state: "raw" }] }] }));
    const r1 = renderHook(() => useAcceptedRecipes(DAY, true)); await settle();
    expect(mark(r1.result.current.accepted)).toBeNull();
    expect(mark(r1.result.current.accepted, { x: { id: "x", name: "Salmon, Atlantic farmed, cooked", role: "protein", unit: "g",
      perUnit: { protein: 0.2, carbs: 0, fat: 0.1 }, status: "avoid", updatedAt: "2026-10-05T00:00:00Z" } as Food }))
      .toMatchObject({ verdict: "blocked", reason: "Sockeye fillet is on your Avoid list." });
    cleanup();
    read.mockImplementation(async () => judged(null));
    const r2 = renderHook(() => { const { accepted } = useAcceptedRecipes(DAY, true); return accepted ? mark(accepted) : "loading"; });
    await settle(); expect(r2.result.current).toBeNull();
    localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [ACCOUNT]: { "membership:rice": { status: "avoid", note: null, rev: 1 } } }));
    act(() => { window.dispatchEvent(new CustomEvent("recipe-avoid-changed", { detail: "Rice" })); });
    await settle(); expect(r2.result.current).toMatchObject({ verdict: "blocked" });
    cleanup();
    read.mockImplementation(async () => Response.json({ ruleFlags: [], selections: [{ ...row(BLOCKED), ingredientSnapshot: [{ name: 8 }] }] }));
    const r3 = renderHook(() => useAcceptedRecipes(DAY, true)); await settle();
    expect(mark(r3.result.current.accepted, { x: { id: "x", name: "Beans", status: "avoid" } as Food })).toMatchObject({ verdict: "unknown" });
  });

  it("never re-reads eaten history, bounds sync/timer retries, and resets on online", async () => {
    const { ruleMark: _none, ...eaten } = row(null); void _none;
    read.mockImplementation(async () => Response.json({ selections: [eaten] }));
    renderHook(() => useAcceptedRecipes(DAY, true)); await settle();
    await synced(); await synced(); await synced();
    expect(read).toHaveBeenCalledTimes(1);
    cleanup(); read.mockReset().mockImplementation(async () => Response.json({ selections: [row(null)], ruleFlags: ["vegan"] }));
    renderHook(() => useAcceptedRecipes(DAY, true)); await settle();
    for (let i = 0; i < 10; i += 1) await synced();
    expect(read).toHaveBeenCalledTimes(6);
    cleanup(); read.mockReset();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); vi.spyOn(Math, "random").mockReturnValue(1);
    try {
      const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      read.mockImplementation(async () => new Response("", { status: 503 }));
      const { result } = renderHook(() => useAcceptedRecipes(DAY, true));
      await pass(0); await pass(RECIPE_RETRY_MS[0]); expect(read).toHaveBeenCalledTimes(2);
      for (let m = 0; m < 120; m += 1) await pass(60_000);
      expect(read).toHaveBeenCalledTimes(7); expect(vi.getTimerCount()).toBe(0);
      act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); }); await pass(0); expect(read).toHaveBeenCalledTimes(7);
      read.mockImplementation(async () => judged(null));
      act(() => { window.dispatchEvent(new Event("online")); }); await pass(0);
      expect(read).toHaveBeenCalledTimes(8); expect(mark(result.current.accepted)).toBeNull(); expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
  });
});
