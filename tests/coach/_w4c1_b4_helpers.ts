import { vi } from "vitest";
import { emptyCoachPorts } from "@/tests/coach/_w4c1_db";

export const fallbackTurnPorts = {
  ...emptyCoachPorts,
  dayTotals: async () => ({ local_date: "2026-09-16", nutrients: [] }),
  activeTargets: async () => ({ kcal_train: 2200 }),
  latestEstimate: async () => ({ status: "burn_in" }),
  dayPlan: async () => ({ slots: [] }),
  dayEntries: async () => [],
  compose: async () => ({
    wish: "", slot: null, items: [], flagged: [], fitsTarget: false,
    totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, target: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  }),
};
export const fallbackReq = (messageId: string) => ({
  threadId: null, messageId, text: "what should I eat", now: "2026-09-16T15:00:00.000Z", tz: "America/Denver",
});
export const stubOpenRouterReady = () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
  vi.stubEnv("OPENROUTER_ATTESTED", "1");
};
export const stubGeminiCoachEnv = () => {
  vi.stubEnv("COACH_ENABLED", "1");
  vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini");
  vi.stubEnv("GEMINI_BILLING_ATTESTED", "1");
};
