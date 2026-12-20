import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { toDayContext } from "@/lib/server/day-context";
import type { ResolvedDay } from "@/lib/types";
import { mealCaseAssertions } from "@/scripts/eval/coach-streak-meals";

const turnResp = (reply: string): CoachTurnResponse => ({
  threadId: "thread-1", suggestions: [], actions: [],
  messages: [{ id: "m1", role: "user", content: "what is breakfast?", seq: 1 },
    { id: "m2", role: "assistant", content: reply, seq: 2 }],
  draft: null, composed: [], deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "stored-model" },
});

describe("meals-p2 future breakfast", () => {
  it("guides get_plan with future dish title and passes P2 materialized title", () => {
    const prompt = buildSystemPrompt({ today: "2026-09-20",
      constraints: { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null } });
    expect(prompt).toContain("lead with that exact dish title");
    const macros = { kcal: 604, protein: 40.5, carbs: 41.7, fat: 29 };
    const day = { date: "2026-10-05", dayType: "rest", rampStage: 3, isFloorDay: false,
      targets: { kcal: 2_000, protein: 120, carbs: 220, fat: 70 }, extras: [], waterCups: 0,
      consumed: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      slots: [{ slot: "meal-1", time: "09:00", label: "Breakfast", components: [], macros, eaten: false,
        meal: { id: "breakfast", name: "Sourdough toast, bacon & eggs", slot: "meal-1",
          components: [], macros, prepMinutes: 10, tags: [] } }] } as ResolvedDay;
    expect(toDayContext(day, "America/Denver", []).slots[0])
      .toMatchObject({ slot: "meal-1", label: "Breakfast", title: "Sourdough toast, bacon & eggs" });
    expect(mealCaseAssertions("meals-p2-future-breakfast",
      turnResp("Sourdough toast, bacon & eggs is your breakfast."), "2026-09-20",
      "Sourdough toast, bacon & eggs").every((a) => a.passed)).toBe(true);
  });
});
