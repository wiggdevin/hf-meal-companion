// What the own-food answer and log must not do: each case here let a wrong word, log or write through.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isReask } from "@/lib/coach/reask";
import { resetRateLimits } from "@/lib/server/ratelimit";
import type { FoodHit } from "@/lib/coach/executors";
import { baseTurnPorts, fakeTurnDb, foodHit, lastAssistant, noRules, refId, TURN_REQ, type Writes } from "./_w4c3_reply_harness";

const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
afterEach(() => vi.unstubAllEnvs());

const macros = { proteinPer100g: 5, carbsPer100g: 20, fatPer100g: 4 };
const FOODS: [RegExp, FoodHit][] = [
  [/overnight/, foodHit({ foodRefId: refId(1), name: "Overnight oats", kcalPer100g: 140, ...macros })],
  [/oats/, foodHit({ foodRefId: refId(2), name: "Rolled oats, dry", kcalPer100g: 380, ...macros, allergenTags: [] })],
  [/milk/, foodHit({ foodRefId: refId(3), name: "Milk, whole", kcalPer100g: 60, ...macros, allergenTags: ["dairy"] })],
];
const searchFoods = async (_user: string, query: string) => FOODS.filter(([words]) => words.test(query.toLowerCase())).slice(0, 1).map(([, hit]) => hit);
const rule = (allergen: string) => [{ avoid_allergens: [allergen], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }];
const log = (title: string, items: { name: string; grams: number }[]) => ({ kind: "log_meal", date: "2026-09-11", slot: "meal-1", title, stringArgs: ["09:00"], items });
const DISH = log("Overnight oats", [{ name: "rolled oats", grams: 50 }, { name: "milk", grams: 150 }]);
const PARTS = [{ name: "rolled oats", grams: 50 }, { name: "milk", grams: 150 }];
const ASK = "I had overnight oats. Could you log that for me?";
const LEFT_OUT = "I left the additional advice out because I could not verify it against your food rules.";

async function answer(text: string, ask: string, allergen: string, body: Record<string, unknown> = {}) {
  vi.stubEnv("VAPID_PRIVATE_KEY", Buffer.alloc(32, 7).toString("base64url"));
  resetRateLimits();
  const writes: Writes = { rows: [] };
  await runTurn(fakeTurnDb({ constraint_profiles: rule(allergen) }, writes), fakeTurnDb({}, writes), "u1", { ...TURN_REQ, text: ask }, {
    generate: vi.fn().mockResolvedValue({ kind: "final", text, ...body }) as never, ports: { ...baseTurnPorts, searchFoods }, now: () => 0, newId: () => crypto.randomUUID(),
    replyCheck: { searchFoods, profileRules: noRules }, verifyReply: (async () => ({ flagged: false })) as never });
  const row = lastAssistant(writes);
  return { content: row.content, actions: row.tool_calls.actions.map((a) => a.kind) };
}

describe("a shopping write beside their own unchecked food", () => {
  it("does not run", async () => {
    const got = await answer("Your overnight oats are on the list.", "I had overnight oats, add them to my shopping list", "gluten", { actions: [{ kind: "add_to_shopping_list", names: ["overnight oats"] }] });
    expect([got.actions, isReask(got.content)]).toEqual([[], true]);
  });
});
