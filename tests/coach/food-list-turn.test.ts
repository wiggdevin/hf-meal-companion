import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foodListsAsked } from "@/lib/coach/food-list-ask";
import { basePorts, finalStep, makeDb, noClassify, noVerify, replyOf, uid, type Row } from "@/tests/coach/_w4c3_turn_harness";
import { runTurn } from "@/tests/coach/fixtures/run-turn";

describe("a message that asks for a food list", () => {
  it.each<[string, string[]]>([
    ["avoid", ["What's on my Avoid list?", "What’s on my avoid list right now?", "Can you read me my Avoid list please", "which foods are on my avoid list?", "What do I avoid?", "what foods am I avoiding", "How many foods are on my avoid list?", "my avoid list",
      "What did I put on my avoid list?", "what are the foods that I avoid", "What are my avoided foods?", "Hey coach, what's on my avoid list?",
      "whats on my avoid list", "Whats my avoid list?", "What's currently on my avoid list?", "What's on avoid?", "Do I have anything on my avoid list?", "Is there anything on my avoid list?", "Show me everything on my avoid list", "Tell me what I avoid",
      "Thanks. What's on my avoid list?", "What's on my avoid list? Thanks", "What's on my avoid list, coach?", "Let me see my avoid list", "View my avoid list", "What's on my \"Avoid\" list? 🙏", "Do you know what foods I avoid?"]],
    ["eats", ["What's on my Favored list?", "What are my favorites?", "show my favourite foods", "which foods do I favor", "what's on my eats list", "whats on my favorites list", "Which foods are my favorites?", "my favorites list"]],
    ["avoid,eats", ["Show me my avoid and favored lists", "what's on my Favored list and my Avoid list?", "what are my food lists"]],
    ["", ["What should I avoid?", "What foods should I avoid before a run?", "What are my favorite recipes?", "Add eggs to my avoid list", "Is egg on my avoid list?", "Why is egg on my avoid list?", "Take egg off my avoid list", "clear my avoid list",
      "What's on my shopping list?", "show me a dinner without anything on my avoid list", "what can I eat that's not on my avoid list?", "Avoid peanuts", "What's on my avoid list and what's for lunch?", "What's on my avoid list?\nLog 2 eggs.",
      "My favorite!", "Ok my favourite", "What's the favorite?", "My favorites", "And my food?", "And what's in my food?"]],
  ])("%s", (lists, texts) => { for (const text of texts) expect(foodListsAsked(text).join(), text).toBe(lists); });
});

beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); vi.stubGlobal("fetch", vi.fn()); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const id = (n: number) => uid(String(n).padStart(2, "0"));
/** Foods with a name, or with none that can be read. */
const lists = (avoid: (string | null)[], eats: string[] = []): Record<string, Row[]> => {
  const all = [...avoid.map((name) => ({ name, status: "avoid" })), ...eats.map((name) => ({ name, status: "eats" }))];
  return { user_food_prefs: all.map(({ status }, i) => ({ user_id: "u1", food_ref_id: id(i), status })),
    food_refs: all.map(({ name }, i) => ({ id: id(i), catalog_food_id: null, user_foods: name === null ? null : { name } })) };
};
async function ask(text: string, tables: Record<string, Row[]>, opts: Parameters<typeof makeDb>[1] = {}) {
  const model = vi.fn(), { client } = makeDb(tables, { spend: true, ...opts });
  const result = await runTurn(client, client, "u1", { threadId: null, messageId: uid("90"), text } as never,
    { generate: model as never, ports: basePorts() as never, classifyIntent: noClassify(), verifyReply: noVerify() });
  expect(model).not.toHaveBeenCalled();
  return { said: replyOf(result), blocks: (result as unknown as { messages: { blocks?: unknown[] }[] }).messages.at(-1)!.blocks };
}
it("reads the Avoid list out, with every name on it", async () => {
  const { said, blocks } = await ask("What's on my Avoid list?", lists(["Paella", "Halloumi, fried", "Peanuts", "Shrimp"], ["Rice"]));
  expect(said).toBe("4 foods are on your Avoid list:\n• Halloumi, fried\n• Paella\n• Peanuts\n• Shrimp");
  expect(JSON.stringify(blocks)).toContain('"page":"avoids"');
  expect((await ask("my avoid list", lists(["Paella"]))).said).toBe("1 food is on your Avoid list:\n• Paella");
});
it("reads the Favored list out, or both", async () => {
  const eats = await ask("What are my favorites?", lists(["Paella"], ["Rice"]));
  expect(eats.said).toBe("1 food is on your Favored list:\n• Rice"); expect(JSON.stringify(eats.blocks)).toContain('"page":"foods"');
  expect((await ask("show me my avoid and favored lists", lists([], ["Rice"]))).said).toBe("Nothing is on your Avoid list. Tell me a food to leave out, and I put it there.\n\n1 food is on your Favored list:\n• Rice");
});
it("says how many more there are", async () => {
  const { said } = await ask("What's on my Avoid list?", lists(Array.from({ length: 43 }, (_, i) => `Food ${String(i).padStart(2, "0")}`)));
  expect(said).toMatch(/^43 foods are on your Avoid list:\n• Food 00\n/); expect(said).toMatch(/• Food 39\nAnd 3 more\. Your foods page has them all\.$/);
});
it("never says that a list is empty when it could not be read", async () => {
  expect((await ask("What's on my Avoid list?", lists([null]))).said).toBe("I could not read your Avoid list just now. Try again, or open your foods.");
  expect((await ask("What's on my Avoid list?", lists([null, "Paella"]))).said).toBe("1 food is on your Avoid list:\n• Paella\nI could not read every name, so there can be more.");
  expect((await ask("What's on my Avoid list?", lists(["Paella"]), { onFrom: (table: string) => { if (table === "user_food_prefs") throw new Error("down"); } })).said).toBe("I could not read your food lists just now. Try again, or open your foods.");
});
it("does not call the Favored list cut for a name on Avoid that could not be read", async () => {
  expect((await ask("What are my favorites?", lists([null], ["Rice"]))).said).toBe("1 food is on your Favored list:\n• Rice");
  expect((await ask("What are my favorites?", lists([null]))).said).toMatch(/^Nothing is on your Favored list\./);
});
it("puts the names in the order of the alphabet, one on a line", async () => {
  expect((await ask("my avoid list", lists(["apple", "Zucchini", "Éclair", "Rice\ncake"]))).said).toBe("4 foods are on your Avoid list:\n• apple\n• Éclair\n• Rice cake\n• Zucchini");
});
it.each([["recipes", { surface: "recipes" }], ["a meal", { scope: { kind: "component", slotId: "meal-3", date: "2026-12-31" } }]])("leaves a wish for favorites on %s to the coach", async (_n, over) => {
  const model = vi.fn(async () => finalStep("Here are two.")), { client } = makeDb(lists(["Paella"], ["Rice"]), { spend: true });
  const run = (text: string, id: string) => runTurn(client, client, "u1", { threadId: null, messageId: uid(id), text, ...over } as never,
    { generate: model as never, ports: basePorts() as never, classifyIntent: noClassify(), verifyReply: noVerify() });
  await run("show my favorites", "91"); expect(model).toHaveBeenCalledTimes(1);
  expect(replyOf(await run("What's on my Avoid list?", "92"))).toContain("• Paella"); expect(model).toHaveBeenCalledTimes(1);
});
