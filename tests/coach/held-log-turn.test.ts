import { describe, expect, it, vi } from "vitest";
import { db, finalStep, modelSteps, replyOf, uid, stubCoachEnv } from "./_w4c3_turn_harness";

const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
const ID = uid("1");
stubCoachEnv();

const ask = (text: string, allergens: string[] = []) => {
  const account = () => db({ constraint_profiles: [{ avoid_allergens: allergens, avoid_food_ref_ids: [],
    banned_categories: ["simple_sugars"], custom_rules: [] }] });
  return runTurn(account(), account(), "u", { threadId: null, messageId: ID, text, now: "2026-11-15T09:14:00Z", tz: "America/Los_Angeles" },
    { generate: modelSteps(finalStep("Overnight oats sound good.", { suggestions: [{ name: "overnight oats" }] })) as never,
      ports: { searchFoods: vi.fn(async () => []) } as never, newId: () => ID, now: () => 0,
      replyCheck: { searchFoods: async () => [], profileRules: async () => null } });
};
const stepOf = (res: Awaited<ReturnType<typeof ask>>) => res.messages.at(-1)?.blocks?.find((b) => b.kind === "log_search");

describe("a dish that the coach cannot check", () => {
  it("is held, logs nothing, and leaves the way to the food search with the typed name", async () => {
    const res = await ask("I'm about to have some overnight oats. Could you log that?");
    expect(replyOf(res)).toContain("couldn’t check overnight oats");
    expect(res.actions).toEqual([]);
    expect(stepOf(res)).toMatchObject({ query: "overnight oats" });
  });
  it("gets no step when the person did not ask to log it", async () => {
    expect(stepOf(await ask("What about overnight oats?"))).toBeUndefined();
  });
  it("gets no step when the person tells of an allergy in the same message", async () => {
    expect(stepOf(await ask("I'm allergic to sesame. Log overnight oats", ["sesame"]))).toBeUndefined();
  });
});
