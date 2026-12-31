/** The coach takes foods out of a logged meal: which food the server finds, what it asks back, and what an answer may say. */
import { describe, expect, it, vi } from "vitest";
import { actionSpecFor, claimsAction, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { removeLoggedFood } from "@/lib/coach/actions/remove-logged-food";
import { deriveMealTitle } from "@/lib/coach/meal-title";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import { verifyReply } from "@/lib/coach/verify";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const LUNCH = "3f1b1a2c-0000-4000-8000-0000000000aa", OTHER = "3f1b1a2c-0000-4000-8000-0000000000bb", DAY = "2027-03-08";
const [CHICKEN, RICE, SALT] = ["3f1b1a2c-0000-4000-8000-0000000000c1", "3f1b1a2c-0000-4000-8000-0000000000c2", "3f1b1a2c-0000-4000-8000-0000000000c3"];
const FOODS = [{ itemId: CHICKEN, name: "Chicken breast", grams: 150 }, { itemId: RICE, name: "Rice, white, cooked", grams: 200 }, { itemId: SALT, name: "Salt", grams: 1 }], MEAL = { title: "Lunch", foods: FOODS };
const known = async () => new Map([[LUNCH, "Lunch at 12:30"]]);
const ground = (names: string[] | undefined, over: object = {}, input: object = {}) => groundActions("u1", [{ kind: "remove_logged_food", entryId: LUNCH, ...(names ? { items: names.map((name) => ({ name })) } : {}), ...input }] as never, {} as never, groundPorts({ knownEntries: known, loggedFoods: async () => MEAL, ...over } as never));
const asks = async (names: string[] | undefined, over?: object, input?: object) => { const out = await ground(names, over, input); expect(out.actions, String(names)).toEqual([]); return out.clarifications.join(" "); };

describe("on the server", () => {
  it("finds the foods in the meal", async () => {
    const loggedFoods = vi.fn(async () => MEAL), { actions, clarifications } = await ground(["rice"], { loggedFoods }); expect(clarifications).toEqual([]); expect(loggedFoods).toHaveBeenCalledWith("u1", LUNCH);
    expect(actions).toEqual([{ actionId: "g1", flagged: [], kind: "remove_logged_food", entryId: LUNCH, what: "Lunch at 12:30", foods: [{ name: "Rice, white, cooked", itemId: RICE }] }]);
    expect((await ground(["salt", "chicken"])).actions).toMatchObject([{ foods: [{ itemId: SALT }, { itemId: CHICKEN }] }]);
    expect((await ground(undefined, {}, { items: [{ name: "rice", grams: 198 }] })).actions, "its amount beside it").toHaveLength(1);
  });
  it("gives the meal a new name only when the old one tells of the food", async () => {
    const title = async (was: string, names: string[]) => ((await ground(names, { loggedFoods: async () => ({ title: was, foods: FOODS }) })).actions[0] as { title?: object }).title, whole = deriveMealTitle(FOODS)!;
    expect(await title(whole, ["salt"])).toEqual({ was: whole, now: "Chicken breast & Rice, white, cooked" }); expect(await title("Chicken and rice", ["rice"])).toEqual({ was: "Chicken and rice", now: "Chicken breast & Salt" });
    for (const [was, name] of [["Lunch", "rice"], ["Rice bowl at Mum's", "rice"], ["Chicken and rice", "salt"], ["", "rice"], ["Chicken, & rice bowl", "salt"]] as const) expect(await title(was, [name]), was).toBeUndefined();
  });
  it("asks back, and takes nothing out, when it cannot know", async () => {
    for (const names of [undefined, []]) expect(await asks(names)).toBe("Which food in Lunch at 12:30 should I take out?");
    expect(await asks(["bread"])).toBe('I could not tell which food is "bread". Lunch at 12:30 has Chicken breast (150 g), Rice, white, cooked (200 g), Salt (1 g). Which one do you mean?');
    expect(await asks(["rice", "chicken", "salt"])).toBe("That is all there is in Lunch at 12:30. Do you want me to delete the whole entry?"); expect(await asks(["lunch"], { loggedFoods: async () => ({ ...MEAL, foods: FOODS.slice(0, 1) }) }), "a meal of one food").toContain("delete the whole entry?");
    expect(await asks(undefined, {}, { items: [{ name: "rice", grams: 100 }] }), "a part of it").toBe("Lunch at 12:30 has Rice, white, cooked 200 g. Did you eat none of it? If you ate some, tell me how much.");
    expect(await asks(["rice"], {}, { entryId: OTHER })).toContain("which one do you mean?"); expect(await asks(["rice"], { loggedFoods: async () => null })).toContain("still being saved");
  });
  it("asks first when they name a part of a dish", async () => {
    const dish = (name: string) => ({ loggedFoods: async () => ({ title: "Lunch", foods: [{ itemId: RICE, name, grams: 300 }, FOODS[2]] }) });
    for (const [name, said] of [["Chicken with rice", "rice"], ["Macaroni and cheese", "cheese"], ["Toast with butter", "butter"], ["Coffee with cream", "cream"], ["Beans in tomato sauce", "sauce"], ["Rice & beans, cooked", "beans"]] as const) expect(await asks([said], dish(name)), name).toBe(`Lunch at 12:30 has ${name} 300 g. Did you eat none of it? If you ate some, tell me how much.`);
    for (const [name, said] of [["Chicken with rice", "chicken with rice"], ["Macaroni and cheese", "macaroni & cheese"], ["Tuna in water", "tuna in water"], ["Chicken breast with rice, cooked", "chicken with rice"], ["Rice, white, with salt", "rice"]] as const) expect((await ground([said], dish(name))).actions, name).toHaveLength(1);
  });
  it("tells the same food apart by its amount", async () => {
    const twice = { loggedFoods: async () => ({ title: "Lunch", foods: [{ itemId: RICE, name: "Rice", grams: 100 }, { itemId: CHICKEN, name: "Rice", grams: 200 }] }) };
    expect(await asks(["rice"], twice)).toContain("Rice (100 g), Rice (200 g). Which one do you mean?"); expect((await ground(undefined, twice, { items: [{ name: "rice", grams: 200 }] })).actions).toMatchObject([{ foods: [{ itemId: CHICKEN }] }]);
  });
  it("says why it cannot change this meal", async () => {
    const fixed = (why: unknown) => asks(["rice"], { loggedFoods: async () => ({ ...MEAL, fixed: why }) });
    expect(await fixed("logged_by")).toBe("Lunch at 12:30 was logged from a photo, a label or by voice, so I cannot take a food out of it. To change it, delete it and log it again.");
    expect(await fixed({ food: "Salt" })).toBe("I cannot take a food out of Lunch at 12:30, because the data of Salt is not complete. To change it, delete it and log it again.");
  });
  it("reads the provider's shape, and replays only what the server made", async () => {
    const read = (over: object) => coachActionWireSchemaFor(DAY).safeParse({ kind: "remove_logged_food", entryId: LUNCH, items: [{ name: "Rice", grams: 0 }], ...over }); expect(read({}).data).toEqual({ kind: "remove_logged_food", entryId: LUNCH, items: [{ name: "Rice" }] });
    for (const bad of [{ entryId: undefined }, { entryId: "lunch" }, { items: Array.from({ length: 9 }, () => ({ name: "Rice" })) }]) expect(read(bad).success, JSON.stringify(bad)).toBe(false);
    const a = (await ground(["rice"])).actions[0] as never, two = (await ground(["rice", "salt"])).actions[0] as never, { card, history, replay } = removeLoggedFood; expect(actionSpecFor("remove_logged_food")).toBe(removeLoggedFood);
    expect(replay!.safeParse(a).success).toBe(true); for (const foods of [[], [{ name: "Rice" }]]) expect(replay!.safeParse({ ...(a as object), foods }).success).toBe(false);
    expect([card.title(a), card.pending!(a), card.lines!(a), history(a)]).toEqual(["Took Rice, white, cooked out of Lunch at 12:30", "Taking Rice, white, cooked out of Lunch at 12:30", [], ` ${LUNCH} Lunch at 12:30 → without Rice, white, cooked`]);
    expect([card.title(two), card.lines!(two)]).toEqual(["Took 2 foods out of Lunch at 12:30", [{ name: "Rice, white, cooked", grams: null }, { name: "Salt", grams: null }]]);
  });
  it("works from the main coach and from every page, and tells the model how", () => {
    expect([undefined, "today", "body", "foods"].map((page) => actionsInScope([{ kind: "remove_logged_food" as const }], (page && { kind: "page", page }) as never).length)).toEqual([1, 1, 1, 1]);
    expect(buildSystemPrompt({ today: DAY, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/remove_logged_food \{ entryId, items \}[\s\S]*use\s+delete_entry/);
  });
});

describe("in an answer", () => {
  it("takes words that a food left the meal for a claim, and nothing else", () => {
    for (const text of ["Took the rice out of your lunch.", "I took the rice out of your lunch.", "Done! I’ve taken the rice and the salt off your lunch.", "Got it. Took the white rice out of Meal 2.", "I just took the rice out of today’s lunch, so it has 40 g of protein.", "I have now taken the rice out of Friday's lunch.", "The rice is out of your lunch.", "Done. The rice is now off your lunch.", "I took it out of that entry.", "Took the rice out of lunch.", "The rice has been taken out of your lunch.", "The rice was removed from your lunch.", "I took the rice out of your lunch so you have room before dinner."]) expect(claimsAction(text), text).toBe(true);
    for (const text of ["I took the cheese out of the recipe, so it has no dairy.", "Here is a version without dairy: I took the cheese out of the meal.", "I took the cheese out of your dinner ideas.", "I have not taken the rice out of your lunch.", "I can take the rice out of your lunch.", "Do you want me to take the rice out of your lunch?", "If I took the rice out of your lunch, it would have 300 kcal.", "I took the rice out of your lunch earlier today.", "To take a food out of your lunch, tap the meal.", "The rice is not in your lunch.", "Once the rice is out of your lunch, you have 500 kcal left.", "Take the chicken out of the freezer at lunch.", "I took the leftover chicken from lunch and made it a salad for tonight.", "I took these totals from your food log.", "I took the protein from your breakfast and lunch entries: 62 g.", "I took the rice out of your planned dinner.", "I took the rice out of your lunch before."]) expect(claimsAction(text), text).toBe(false);
  });
  const turn = async (text: string, actions: object[], user: string, tables: object) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    try {
      const out = await runFakeTurn(makeFakeDb({ tables } as never).client, user, { threadId: null, messageId: crypto.randomUUID(), text: "I didn't eat the rice at lunch", now: `${DAY}T18:00:00.000Z`, tz: "UTC", recentEntries: [{ entryId: LUNCH, what: "Lunch at 12:30" }] } as never,
        { generate: vi.fn().mockResolvedValue({ kind: "final", text, actions }) as never, verifyReply: verifyReply as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
      return { actions: out.actions, answer: out.messages.findLast((x) => x.role === "assistant")!.content };
    } finally { vi.unstubAllEnvs(); }
  };
  const said = "Took the rice out of your lunch.", action = { kind: "remove_logged_food", entryId: LUNCH, items: [{ name: "Rice" }] };
  const lunch = (user: string, method = "text") => ({ log_entries: [{ id: LUNCH, user_id: user, title: "Lunch", method, media_ref: null, deleted_at: null, log_items: [{ id: CHICKEN, seq: 1, grams: 100, food_ref_id: "r1", food_revision_id: 7 }, { id: RICE, seq: 2, grams: 200, food_ref_id: "r2", food_revision_id: 8 }] }],
    food_refs: [{ id: "r1", catalog_food_id: null, user_foods: { name: "Chicken breast" } }, { id: "r2", catalog_food_id: null, user_foods: { name: "Rice" } }] });
  it("hands it to the phone, and keeps the words of the answer", async () => {
    expect(await turn(said, [action], "u-t1", lunch("u-t1"))).toEqual({ actions: [expect.objectContaining({ kind: "remove_logged_food", entryId: LUNCH, what: "Lunch at 12:30", foods: [{ name: "Rice", itemId: RICE }] })], answer: said });
  });
  it("never says that it did it when it did not", async () => {
    const cases = [[[{ ...action, entryId: OTHER }], "which one do you mean?", "text"], [[{ ...action, items: [{ name: "Tofu" }] }], 'I could not tell which food is "Tofu"', "text"], [[action], "logged from a photo", "photo"], [[], "", "text"]] as const;
    for (const [i, text] of [said, "Your lunch has no rice in it now. Want me to check your protein?"].entries()) for (const [k, [asked, why, method]] of cases.entries()) {
      if (!asked.length && i) continue;
      const user = `u-t2-${i}${k}`, { actions, answer } = await turn(text, [...asked], user, lunch(user, method)); expect(actions).toEqual([]); expect(answer).toContain(why); expect(answer).not.toContain("Took the rice"); expect(answer).not.toContain("no rice in it now");
    }
  });
});
