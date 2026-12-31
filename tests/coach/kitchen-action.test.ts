/** "Put 2 lb of chicken in my kitchen, the milk is gone": what the server reads, which food it finds, and that the words of the answer pass the food check. */
import { describe, expect, it, vi } from "vitest";
import { claimsAction, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { changeKitchen } from "@/lib/coach/actions/change-kitchen";
import { withoutShoppingConfirmations } from "@/lib/coach/shopping-confirmation";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { kitchenNow } from "@/lib/server/coach-shopping";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

vi.mock("@/lib/server/recipe-access", async (o) => ({ ...(await o<object>()), recipeAccessEnabled: (id: string) => id !== "off" }));
const idOf = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const NO_RULES = { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" };
const FOODS = ["Whole milk", "Coconut milk", "Rice", "Rice, cooked", "Egg, whole, large", "Peanut butter"];
const stock = (names: readonly string[], user = "u1") => names.map((name, i) => ({ id: idOf(i + 1), user_id: user, name, identity: { foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: name.toLowerCase() },
  confirmed_grams: 500, confirmed_at: "2027-03-01T12:00:00Z", rev: 1, source: "manual", deleted_at: null }));
const read = (...wishes: string[]) => coachActionWireSchemaFor("2027-03-08").safeParse({ kind: "change_kitchen", stringArgs: wishes });
const ground = async (wishes: string[], names: readonly string[] = FOODS, user = "u1") => {
  const db = makeFakeDb({ tables: { shopping_pantry: stock(names, user) } } as never).client;
  const { actions, clarifications } = await groundActions(user, [read(...wishes).data] as never, NO_RULES, { ...groundPorts(), kitchen: (id: string, typed: readonly string[]) => kitchenNow(db as never, id, typed) } as never);
  const [a] = actions as unknown as { typed: string[]; have: object[]; gone: { name: string }[] }[];
  return { typed: a?.typed ?? [], have: a?.have ?? [], gone: a?.gone.map((g) => g.name) ?? [], said: clarifications };
};
const NOTHING = { typed: [], have: [], gone: [] };

describe("what the server reads", () => {
  it("one string for each food", () => {
    expect(read("have: 2 lb chicken", "Gone: the milk").data).toEqual({ kind: "change_kitchen", wishes: [{ does: "have", name: "2 lb chicken" }, { does: "gone", name: "the milk" }] });
    expect(read("buy milk", "have:").data).toEqual({ kind: "change_kitchen", wishes: [], unread: ["buy milk", "have:"] }); expect([read().success, read(" ").success]).toEqual([false, false]);
  });
  it("amounts as the kitchen of the Shop page reads them", async () => {
    expect(await ground(["have: 2 lb chicken breast", "have: 1 bag rice", "have: oats and 500 g lentils"])).toEqual({ gone: [], said: [], typed: ["2 lb chicken breast", "1 bag rice", "oats and 500 g lentils"],
      have: [{ name: "Chicken breast", grams: 907.2 }, { name: "Rice", grams: null }, { name: "Oats", grams: null }, { name: "Lentils", grams: 500 }] });
    expect(await ground(["have: 2 lb chicken breast, 12 eggs, oats"])).toMatchObject({ typed: ["2 lb chicken breast", "12 eggs", "oats"], have: [{ name: "Chicken breast", grams: 907.2 }, { name: "Eggs" }, { name: "Oats", grams: null }] });
    expect(await ground(["have: 200 g", "have: 1 kg flour"])).toEqual({ gone: [], typed: ["1 kg flour"], have: [{ name: "Flour", grams: 1000 }], said: ["I could not read a food in \"200 g\", so I left that out."] });
  });
});
describe("what is gone", () => {
  it.each([["the milk", "Whole milk"], ["eggs", "Egg, whole, large"], ["peanut butter", "Peanut butter"], ["coconut milk", "Coconut milk"]])("%s is %s", async (said, name) => expect(await ground([`gone: ${said}`])).toEqual({ ...NOTHING, gone: [name], said: [] }));
  it.each<[string, string]>([
    ["butter", "I could not find butter in your kitchen. Do you mean Peanut butter?"], ["bread", "I could not find bread in your kitchen."],
    ["everything", "Tell me which foods are gone. To empty your kitchen, open it on the Shop page."],
  ])("%s is asked back", async (said, line) => expect(await ground([`gone: ${said}`])).toEqual({ ...NOTHING, said: [line] }));
  it.each<[string, string[], string[] | string]>([
    ["the oil", ["Olive oil", "Canola oil"], '"the oil" can be Canola oil or Olive oil. Which one is gone?'], ["flour", ["Whole wheat flour", "Almond flour"], '"flour" can be Almond flour or Whole wheat flour. Which one is gone?'],
    ["olive oil", ["Olive oil", "Canola oil"], ["Olive oil"]], ["the oil", ["Olive oil"], ["Olive oil"]], ["all the eggs", ["Egg, whole, large"], ["Egg, whole, large"]], ["the rest of the milk", ["Whole milk", "Oat milk"], ["Whole milk"]],
  ])("%s with %j at home", async (said, names, out) => expect(await ground([`gone: ${said}`], names)).toEqual(typeof out === "string" ? { ...NOTHING, said: [out] } : { ...NOTHING, gone: out, said: [] }));
  it("a food that was only ticked on a list", async () => {
    const at = new Date().toISOString(), db = makeFakeDb({ tables: { shopping_pantry: [], shopping_periods: [], shopping_lines: [{ id: idOf(9), user_id: "u1", period_id: idOf(8), name: "Halloumi", identity: null, note: null, checked: true, checked_at: at, updated_at: at,
      need_grams: 250, confirmed_stock_grams: null, buy_grams: null, rev: 3, deleted_at: null }] } } as never).client;
    expect((await kitchenNow(db as never, "u1", []))?.rows).toEqual([{ id: idOf(9), name: "Halloumi" }]);
  });
  it("does what it can, and says the rest", async () => {
    expect(await ground(["gone: milk", "gone: bread", "have: 6 eggs"], ["Whole milk"])).toMatchObject({ gone: ["Whole milk"], have: [{ name: "Eggs" }], said: ["I could not find bread in your kitchen."] });
  });
  it("says when the kitchen cannot be read", async () => {
    const unread = { ...NOTHING, said: ["I could not read your kitchen just now, so I changed nothing. Please ask me again."] }, quiet = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await ground(["have: rice"], FOODS, "off")).toEqual(unread);
    const down = await groundActions("u1", [read("gone: rice").data] as never, NO_RULES, { ...groundPorts(), kitchen: async () => { throw new Error("down"); } } as never); quiet.mockRestore();
    expect(down).toMatchObject({ actions: [], clarifications: unread.said });
  });
});
describe("the card", () => {
  const card = (have: { name: string; grams: number | null }[], gone: string[]) => { const a = { have, gone: gone.map((name) => ({ itemId: idOf(1), name })) } as never; return [changeKitchen.card.title(a), changeKitchen.card.lines!(a)]; };
  it("says what comes and what goes", () => {
    expect(card([{ name: "Rice", grams: 500 }], [])).toEqual(["Put Rice in your kitchen", [{ name: "Rice", grams: 500 }]]); expect(card([], ["Milk"])).toEqual(["Took Milk out of your kitchen", []]);
    expect(card([{ name: "Rice", grams: null }], ["Milk"])).toEqual(["Changed 2 foods in your kitchen", [{ name: "Rice", grams: null }, { name: "Milk: gone", grams: null }]]);
  });
});
describe("the words of the answer", () => {
  const input = [{ kind: "change_kitchen", wishes: [{ does: "have", name: "2 lb chicken" }, { does: "have", name: "1 bag rice" }, { does: "gone", name: "milk" }] }], action = [{ kind: "change_kitchen", have: [{ name: "Chicken", grams: 907 }, { name: "Rice", grams: null }], gone: [{ name: "Whole milk" }] }];
  it.each(["Added 2 lb of chicken and a bag of rice to your kitchen.", "Added the chicken and the rice to your kitchen, and took the milk out.", "The milk is gone from your kitchen.", "Done, I\u2019ve updated your kitchen: 2 lb chicken and rice."])(
    "tell only what happened, so a food rule does not hold them: %s", (text) => { for (const all of [input, action]) expect(withoutShoppingConfirmations(text, all)).toBe(""); });
  it.each(["Have the chicken with rice.", "Added the chicken to your kitchen, and it is great with cheese.", "The milk in your kitchen is fine for you.", "Added milk to your kitchen: 1 cup at 8, 1 cup at 12."])("are checked when they say more: %s", (text) => expect(withoutShoppingConfirmations(text, input)).toBe(text));
});
it("never lets a promise about a food through", () => expect(withoutShoppingConfirmations("Added milk to your kitchen. Checked: no milk in it.", [{ kind: "change_kitchen", have: [{ name: "Milk", grams: null }], gone: [] }])).toBe("Checked: no milk in it."));
it("is a claim when nothing is done", () => {
  for (const text of ["I put the rice in your kitchen.", "I've taken the milk out of your kitchen.", "Added rice to your kitchen.", "Took the milk out of your kitchen.", "Done, I put the rice in your kitchen and took the milk out."]) expect(claimsAction(text), text).toBe(true);
  for (const text of ["Put the rice in the fridge.", "I can put the rice in your kitchen.", "What is in your kitchen?", "I took the foods in your kitchen into account. Try fried rice with two eggs.", "I put together a dinner from your kitchen: rice and eggs.",
    "I took a look in your kitchen: there is rice.", "Should I put the rice in your kitchen?", "If I put the rice in your kitchen, I can use it."]) expect(claimsAction(text), text).toBe(false);
});
it("is offered only where Shopping is on", () => {
  const prompt = (shoppingEnabled: boolean) => buildSystemPrompt({ constraints: { ...TEST_PROFILE, conditions: [], notes: null }, today: "2027-03-08", shoppingEnabled });
  expect(prompt(true)).toContain("change_kitchen"); expect(prompt(false)).not.toContain("change_kitchen");
});
it("comes with the answer in a turn, also for somebody who avoids milk, and no other claim stands", async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  const searchFoods = async (_user: string, q: string) => (/milk/i.test(q) ? [{ foodRefId: idOf(90), name: "Milk", brand: null, kcalPer100g: 60, prefStatus: null, allergenTags: ["dairy"], category: null }] : []);
  const turn = async (user: string, text: string, stringArgs: string[]) => {
    const db = makeFakeDb({ tables: { shopping_pantry: stock(["Rice"], user), constraint_profiles: [{ user_id: user, rev: 1, ...NO_RULES, avoid_allergens: ["dairy"] }] } } as never);
    const out = await runFakeTurn(db.client, user, { threadId: null, messageId: crypto.randomUUID(), text: "update my kitchen", now: "2027-03-08T18:00:00.000Z", tz: "UTC" } as never, {
      generate: vi.fn().mockResolvedValue({ kind: "final", text, actions: [{ kind: "change_kitchen", stringArgs }] }) as never,
      ports: { ...emptyCoachPorts, ...groundPorts(), searchFoods, dayTotals: async () => ({ local_date: "2027-03-08", nutrients: [] }) } as never, now: () => 0,
    }) as unknown as { actions: { kind: string; have?: object[] }[]; messages: { role: string; content: string }[] };
    return { kinds: out.actions.map((a) => a.kind), answer: out.messages.findLast((m) => m.role === "assistant")!.content };
  };
  try {
    expect(await turn("u-k1", "Added 1 l of milk to your kitchen.", ["have: 1 l milk"])).toEqual({ kinds: ["change_kitchen"], answer: "Added 1 l of milk to your kitchen." });
    const none = await turn("u-k2", "Took the bread out of your kitchen.", ["gone: bread"]); expect(none.kinds).toEqual([]); expect(none.answer).toContain("I could not find bread in your kitchen."); expect(none.answer).not.toContain("Took");
    expect((await turn("u-k3", "Added milk to your kitchen. Have some milk.", ["have: milk"])).answer).not.toContain("Have some milk");
  } finally { vi.unstubAllEnvs(); }
});
