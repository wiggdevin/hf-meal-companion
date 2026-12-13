// @vitest-environment jsdom
/**
 * JA-014: every server answer that carries a rules token reports it, whatever the answer is for. One
 * that raises a counter revokes the recipe verdicts held before it; a repeated one does nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postTurn } from "@/lib/coach-client";
import { accountHandle, bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { favorTasteKey } from "@/lib/foods/favor-client";
import { noteRulesToken, recipeVerdictEpoch, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { readPlanDocument } from "@/lib/plan/document-client";
import { requestPlanIdeas } from "@/lib/plan/ideas-client";
import { TEST_USER } from "@/tests/helpers/account";

const stamp = (rulesVersion: number) => ({ rulesVersion, evidenceVersion: 3, ruleBoundaryAt: null });
const answer = (body: unknown, status = 200) => {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify(body),
    { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchImpl);
  return fetchImpl as unknown as typeof fetch;
};

const READERS: Record<string, (rulesVersion: number) => Promise<unknown>> = {
  "a coach turn": (v) => postTurn({ threadId: null, messageId: "44444444-4444-4444-8444-444444444444", text: "dinner" },
    { fetchImpl: answer({ threadId: "t", suggestions: [], actions: [], messages: [], draft: null, rules: stamp(v) }) }),
  "the Plan sheet's ideas": (v) => {
    answer({ cards: [], rules: stamp(v) });
    return requestPlanIdeas(accountHandle(), { chip: "quick" } as never);
  },
  "a document's matched meal": (v) => {
    answer({ kind: "meal_plan", title: null, days: [], match: { day: 0, meal: 0, title: "Lunch", items: [],
      left: [], totals: { kcal: 1, protein: 1, carbs: 1, fat: 1 }, rules: stamp(v) } });
    return readPlanDocument(accountHandle(), new File(["Lunch: rice"], "plan.txt", { type: "text/plain" }),
      { localDate: "2026-10-05", slot: "meal-2", slotTime: "12:00" });
  },
  "a refused favor, which names the rules counter only": (v) => favorTasteKey("salmon",
    { fetchImpl: answer({ error: "rules_changed", rulesVersion: v }, 409) }),
};

beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount(TEST_USER)); resetFoodRulesMemoryForTests();
  noteRulesToken(stamp(7), TEST_USER);
});
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("every answer that carries a rules token reports it", () => {
  for (const [name, read] of Object.entries(READERS)) it(name, async () => {
    const before = recipeVerdictEpoch();
    await read(7);
    expect(recipeVerdictEpoch()).toBe(before);
    await read(8);
    expect(recipeVerdictEpoch()).toBe(before + 1);
  });
});

it("a document's matched meal that names no rule boundary still reports its token, and cannot be placed", async () => {
  const before = recipeVerdictEpoch();
  answer({ kind: "meal_plan", title: null, days: [], match: { day: 0, meal: 0, title: "Lunch", items: [],
    left: [], totals: { kcal: 1, protein: 1, carbs: 1, fat: 1 }, rules: { rulesVersion: 8, evidenceVersion: 3 } } });
  const read = await readPlanDocument(accountHandle(), new File(["Lunch: rice"], "plan.txt", { type: "text/plain" }),
    { localDate: "2026-10-05", slot: "meal-2", slotTime: "12:00" });
  expect(recipeVerdictEpoch()).toBe(before + 1);
  expect(read.kind === "meal_plan" && read.match?.rules).toBeFalsy();
});
