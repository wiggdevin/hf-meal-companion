// D9 taste-safety gate: 0 Jev calls on keep-local sentences; commands still classify.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { systemOneMock } = vi.hoisted(() => ({ systemOneMock: vi.fn() }));
vi.mock("@/lib/ai/typesafe", async (o) => ({
  ...(await o<typeof import("@/lib/ai/typesafe")>()), systemOne: (p: { purpose: string }) => systemOneMock(p.purpose) }));
import { classifyIntent } from "@/lib/coach/intent";
import { mayReachJev } from "@/lib/profile/taste-safety";
import { ACCEPTANCE_LOCAL, HEALTH_CORPUS, REDTEAM_CORPUS } from "@/tests/fixtures/taste-safety-corpus";

const COMMANDS = ["16 oz water", "drank 500 ml", "add cheese to my avoid list", "I weigh 128 lb", "avoid cake",
  "put salmon back on eats", "move my meals 30 minutes later", "make me 5 suggestions from my eats list",
  "a chicken wrap that fits my macros", "what should I eat for lunch?", "set kcal to 2300", "I am 34",
  "show my weight trend", "log 2 eggs and toast", "how am I doing this week", "how has my protein been this month",
  "set my breakfast to oatmeal with blueberries every weekday for the next two weeks",
  "show my macros over the last 2 weeks", "calories last 30 days", "protein trend", "calories over the last seven days"];
const corpus = [...ACCEPTANCE_LOCAL.map((c) => c.text), ...HEALTH_CORPUS.map((c) => c.text), ...REDTEAM_CORPUS];
const ctx = { now: "2026-10-06T10:00:00-06:00", userId: "u1" };
beforeEach(() => { vi.stubEnv("TYPESAFE_API_KEY", "test-key"); systemOneMock.mockReset().mockResolvedValue(null); });
afterEach(() => vi.unstubAllEnvs());

describe("intent pre-pass & taste safety", () => {
  it("keeps corpus sentences (alone or combined with commands) off Jev while classifying commands", async () => {
    expect(corpus.length).toBeGreaterThan(600);
    for (const text of corpus) await classifyIntent(text, ctx);
    expect(systemOneMock).not.toHaveBeenCalled();
    const leaks: string[] = [];
    for (const s of corpus) for (const cmd of COMMANDS) {
      for (const t of [`${cmd} ${s}`, `${s} ${cmd}`, `${cmd}. ${s}`, `${s}. ${cmd}`, `${cmd}, ${s}`, `${cmd} because ${s}`]) {
        if (mayReachJev(t)) leaks.push(t);
      }
    }
    expect(leaks).toEqual([]);
    for (const t of ["Add cheese to my avoid list because my face goes red", "Add cheese to my avoid list. I can't handle dairy",
      "put salmon back on eats because it makes me sick", "how has my protein been since my kidney diagnosis",
      "calories last 30 days because i feel sick", "how has my protein been this month, i think i'm allergic to eggs",
      "show my body fat this month", "show my body fat trend", "body fat over the last 30 days"]) {
      expect([t, mayReachJev(t)]).toEqual([t, false]);
    }
    for (const t of ["16 oz water", "drank 500 ml", "add cheese to my avoid list", "put salmon back on eats",
      "how has my protein been this month", "how has my protein been", "my fat intake lately",
      "chart my carbs for the past fortnight", "kcal over the past three weeks", "protein trend", "show my carbs chart",
      "calories over the last seven days", "protein over the past one week", "kcal for the last nine days",
      "my macros for the past fourteen days", "fat over a week", "carbohydrates over the last 120 days",
      "show my calorie trend"]) {
      expect([t, mayReachJev(t)]).toEqual([t, true]);
    }
    for (const t of COMMANDS) await classifyIntent(t, ctx);
    expect(systemOneMock).toHaveBeenCalledTimes(COMMANDS.length);
  });
});
