/**
 * The server's real answers that offer Favored for a food it cleared: Dash's own final step, the fast
 * path with no model, and the food search card. Same stand-ins and mocks as confirmed-skip.ts.
 */
import { vi } from "vitest";
import { serverTurn, turnDb } from "./confirmed-skip";

const ID = "3f1b1a2c-0000-4000-8000-000000000001";
export const SALMON = "Salmon, cooked";
const salmon = { name: SALMON, foodRefId: "11111111-1111-4111-8111-111111111111", brand: null, kcalPer100g: 200,
  proteinPer100g: 22, carbsPer100g: 0, fatPer100g: 12, prefStatus: null, allergenTags: [], category: [],
  catalogFoodRevisionId: 1, checkedAllergens: [], portionGrams: 150 };

async function ask(text: string, replies: object[], intent: object | null = null) {
  const runTurn = await serverTurn();
  const generate = vi.fn();
  for (const reply of replies) generate.mockResolvedValueOnce(reply);
  return { generate, result: await runTurn(turnDb(), turnDb(), "u1", { threadId: null, messageId: ID, text,
    now: "2026-10-12T10:00:00Z", tz: "UTC" }, { generate: generate as never,
    classifyIntent: vi.fn().mockResolvedValue(intent) as never, ports: { searchFoods: async () => [salmon] } as never,
    newId: () => ID, now: () => 0, replyCheck: { searchFoods: async () => [], profileRules: async () => null } }) };
}

export const finalStepFavor = () => ask("please put salmon with my favorite foods",
  [{ kind: "final", text: "Added salmon.", actions: [{ kind: "add_to_eats", name: "salmon" }] }]);
export const fastPathFavor = () => ask("add salmon to favorites", [],
  { intent: "add_to_eats", confidence: 1, args: { name: "salmon" }, argConfidence: { name: 1 }, raw: {} });
export const searchCardFavor = () => ask("find salmon so I can favor it", [
  { kind: "tool", calls: [{ name: "search_foods", args: { query: "salmon", intent: "eats" } }] },
  { kind: "final", text: "Here are the catalog results." }]);
/** A plan write through the same stand-ins, for which the server does send a stamp. */
export const planWrite = () => ask("make my first meal today salmon", [{ kind: "final", text: "Meal 1 is salmon.",
  actions: [{ kind: "set_slot_meal", date: "2026-10-12", slot: "meal-1", title: "Salmon",
    items: [{ name: "salmon", grams: 150 }] }] }]);
