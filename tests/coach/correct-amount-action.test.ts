/** The coach corrects the amount of foods in a logged meal: what the server reads, what it asks back, and what the turn keeps. */
import { describe, expect, it, vi } from "vitest";
import { actionSpecFor, coachActionWireSchemaFor, groundActions } from "@/lib/coach/actions";
import { correctAmount } from "@/lib/coach/actions/correct-amount";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { actionsInScope } from "@/lib/coach/scope";
import { foodNamed } from "@/lib/coach/food-names";
import { loggedFoods } from "@/lib/server/logged-foods";
import { groundPorts } from "./action-golden/ground-corpus";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const LUNCH = "3f1b1a2c-0000-4000-8000-0000000000aa", OTHER = "3f1b1a2c-0000-4000-8000-0000000000bb", DAY = "2027-03-08";
const [CHICKEN, RICE, SALT] = ["3f1b1a2c-0000-4000-8000-0000000000c1", "3f1b1a2c-0000-4000-8000-0000000000c2", "3f1b1a2c-0000-4000-8000-0000000000c3"];
const MEAL = { title: "Lunch", foods: [{ itemId: CHICKEN, name: "Chicken breast", grams: 150 }, { itemId: RICE, name: "Rice, white, cooked", grams: 200.04 }, { itemId: SALT, name: "Salt", grams: 1 }] };
const known = async () => new Map([[LUNCH, "Lunch at 12:30"]]), LISTED = "Lunch at 12:30 has Chicken breast (150 g), Rice, white, cooked (200.04 g), Salt (1 g). Which one do you mean?";
const ground = (input: object, over: object = {}) => groundActions("u1", [{ kind: "correct_amount", entryId: LUNCH, ...input }] as never, {} as never, groundPorts({ knownEntries: known, loggedFoods: async () => MEAL, ...over } as never));
const asks = async (input: object, over?: object) => { const out = await ground(input, over); expect(out.actions, JSON.stringify(input)).toEqual([]); return out.clarifications.join(" "); };

describe("on the server", () => {
  it("finds the foods in the meal, with their new grams to a tenth and the amounts that they correct", async () => {
    const loggedFoods = vi.fn(async () => MEAL), { actions, clarifications } = await ground({ items: [{ name: "chicken breast", grams: 200 }, { name: "rice", grams: 75.46 }, { name: "salt", grams: 0.02 }] }, { loggedFoods }); expect(clarifications).toEqual([]); expect(loggedFoods).toHaveBeenCalledWith("u1", LUNCH);
    expect(actions).toEqual([{ actionId: "g1", flagged: [], kind: "correct_amount", entryId: LUNCH, what: "Lunch at 12:30", foods: [{ name: "Chicken breast", grams: 200, itemId: CHICKEN, was: 150 }, { name: "Rice, white, cooked", grams: 75.5, itemId: RICE, was: 200.04 }, { name: "Salt", grams: 0.1, itemId: SALT, was: 1 }] }]);
    expect((await ground({ items: [{ name: "rice", grams: 200 }, { name: "salt", grams: 2 }] })).actions, "one of them has that amount").toMatchObject([{ foods: [{ name: "Salt", grams: 2 }] }]);
    expect((await ground({ items: [{ name: "lunch", grams: 30 }] }, { loggedFoods: async () => ({ ...MEAL, foods: MEAL.foods.slice(0, 1) }) })).actions, "a meal of one food, by its own name").toMatchObject([{ foods: [{ name: "Chicken breast" }] }]);
  });
  it("asks back, and corrects nothing, when it cannot know", async () => {
    for (const items of [undefined, []]) expect(await asks({ items })).toBe("Which food in Lunch at 12:30 was it, and how much?");
    for (const grams of [undefined, 0]) expect(await asks({ items: [{ name: "rice", grams: 80 }, { name: "Chicken", grams }] })).toBe("How much Chicken was it? I cannot take a food out of a logged meal: for that, delete Lunch at 12:30 and log it again without it.");
    expect(await asks({ entryId: OTHER, items: [{ name: "rice", grams: 80 }] })).toContain("which one do you mean?"); expect(await asks({ items: [{ name: "rice", grams: 80 }] }, { knownEntries: undefined })).toContain("could not check your entries");
  });
  it("asks which food it is, and says it when there is nothing that it can correct", async () => {
    expect(await asks({ items: [{ name: "salt", grams: 50 }, { name: "bread", grams: 20 }] })).toBe(`I could not tell which food is "bread". ${LISTED}`); expect(await asks({ items: [{ name: "salt", grams: 50 }, { name: "Salt", grams: 60 }] }), "one food twice").toBe(`I could not tell which food is "Salt". ${LISTED}`);
    expect(await asks({ items: [{ name: "rice", grams: 200 }] })).toBe("Lunch at 12:30 has that already: Rice, white, cooked 200 g."); const items = [{ name: "rice", grams: 80 }], fixed = (why: unknown) => asks({ items }, { loggedFoods: async () => ({ ...MEAL, fixed: why }) });
    expect(await fixed("logged_by")).toBe("Lunch at 12:30 was logged from a photo, a label or by voice, so I cannot correct the amounts in it. To change it, delete it and log it again.");
    expect(await fixed({ food: "Salt" })).toBe("I cannot correct the amounts in Lunch at 12:30, because the data of Salt is not complete. To change it, delete it and log it again.");
  });
  it("changes nothing in a meal that it cannot read, or that is not saved yet", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {}), items = [{ name: "rice", grams: 80 }]; expect(await asks({ items }, { loggedFoods: async () => null })).toBe("Lunch at 12:30 is still being saved, so I changed nothing. Please ask me again in a moment.");
    for (const loggedFoods of [undefined, async () => { throw new Error("down"); }]) expect(await asks({ items }, { loggedFoods })).toBe("I could not read the foods of Lunch at 12:30 just now, so I changed nothing. Please ask me again.");
    expect(warned).toHaveBeenCalledOnce(); warned.mockRestore();
  });
  it("reads the foods of a meal of this person only, in their order, and why they cannot be corrected", async () => {
    const chicken = { id: CHICKEN, seq: 1, grams: 100, food_ref_id: "r1", food_revision_id: 7 }, rice = { ...chicken, id: RICE, seq: 2, grams: 200, food_ref_id: "r2" };
    const row = (over: object = {}) => ({ id: LUNCH, user_id: "u1", title: null, method: "text", media_ref: null, deleted_at: null, log_items: [rice, chicken], ...over });
    const read = (over?: object, user = "u1") => loggedFoods(makeFakeDb({ tables: { log_entries: [row({ id: OTHER, title: "Dinner" }), row(over)], food_refs: [{ id: "r1", catalog_food_id: null, user_foods: { name: "My chicken" } }] } } as never).client, user, LUNCH);
    expect(await read()).toEqual({ title: "", foods: [{ itemId: CHICKEN, name: "My chicken", grams: 100 }, { itemId: RICE, name: "(unknown food)", grams: 200 }] }); expect(await read({ method: "barcode", title: "Toast" })).toMatchObject({ title: "Toast" });
    for (const over of [{ method: "photo" }, { method: "voice" }, { media_ref: "x.jpg" }]) expect(await read(over)).toMatchObject({ fixed: "logged_by" });
    for (const part of [{ grams: null }, { nutrition_partial: true }, { recipe_rev: 3 }, { food_revision_id: null }]) expect((await read({ log_items: [rice, { ...chicken, ...part }] }))!.fixed, JSON.stringify(part)).toEqual({ food: "My chicken" });
    expect([await read({}, "u2"), await read({ deleted_at: "2027-03-08T13:00:00Z" })]).toEqual([null, null]);
  });
  it("reads the provider's shape, and no meal without its id", () => {
    const read = (over: object) => coachActionWireSchemaFor(DAY).safeParse({ kind: "correct_amount", entryId: LUNCH, items: [{ name: "Rice", grams: 80 }], ...over });
    expect(read({}).data).toEqual({ kind: "correct_amount", entryId: LUNCH, items: [{ name: "Rice", grams: 80 }] });
    for (const bad of [{ entryId: undefined }, { entryId: "lunch" }, { items: [{ name: "Rice", grams: -5 }] }, { items: Array.from({ length: 9 }, () => ({ name: "Rice", grams: 80 })) }]) expect(read(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("replays only what the server made, and says on the card and in the history what changed", async () => {
    const a = (await ground({ items: [{ name: "chicken breast", grams: 200 }] })).actions[0] as never, { card, history, replay } = correctAmount;
    expect(replay!.safeParse(a).success).toBe(true); for (const foods of [[], [{ name: "Chicken breast", grams: 200 }]]) expect(replay!.safeParse({ ...(a as object), foods }).success).toBe(false); expect(actionSpecFor("correct_amount")).toBe(correctAmount);
    expect([card.title(a), card.pending!(a), card.lines!(a)]).toEqual(["Corrected Lunch at 12:30", "Correcting Lunch at 12:30", [{ name: "Chicken breast", grams: 200 }]]); expect(history(a)).toBe(` ${LUNCH} Lunch at 12:30 → Chicken breast 200 g`);
  });
  it("belongs to the main coach and to the Today page, and tells the model how", () => {
    expect([undefined, "today", "body", "foods"].map((page) => actionsInScope([{ kind: "correct_amount" as const }], (page && { kind: "page", page }) as never).length)).toEqual([1, 1, 0, 0]);
    expect(buildSystemPrompt({ today: DAY, constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } })).toMatch(/correct_amount \{ entryId, items \}[\s\S]*Never delete the meal and log\s+it again for this/);
  });
});

describe("in a turn", () => {
  const turn = async (text: string, action: object, user: string, tables: object = {}) => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    try {
      const out = await runFakeTurn(makeFakeDb({ tables } as never).client, user, { threadId: null, messageId: crypto.randomUUID(), text: "the chicken at lunch was 200 g", now: `${DAY}T18:00:00.000Z`, tz: "UTC", recentEntries: [{ entryId: LUNCH, what: "Lunch at 12:30" }] } as never,
        { generate: vi.fn().mockResolvedValue({ kind: "final", text, actions: [action] }) as never, ports: { ...emptyCoachPorts, dayTotals: async () => ({ local_date: DAY, nutrients: [] }) } as never, now: () => 0 }) as unknown as { actions: object[]; messages: { role: string; content: string }[] };
      return { actions: out.actions, answer: out.messages.findLast((x) => x.role === "assistant")!.content };
    } finally { vi.unstubAllEnvs(); }
  };
  const items = [{ name: "Chicken breast", grams: 200 }], said = "Corrected the chicken to 200 g.", action = { kind: "correct_amount", entryId: LUNCH, items };
  const lunch = (user: string, method = "text") => ({ log_entries: [{ id: LUNCH, user_id: user, title: "Lunch", method, media_ref: null, deleted_at: null, log_items: [{ id: CHICKEN, seq: 1, grams: 100, food_ref_id: "r1", food_revision_id: 7 }] }], food_refs: [{ id: "r1", catalog_food_id: null, user_foods: { name: "Chicken breast" } }] });
  it("hands the correction to the phone, and keeps the words of the answer", async () => {
    expect(await turn(said, action, "u-c1", lunch("u-c1"))).toEqual({ actions: [expect.objectContaining({ kind: "correct_amount", entryId: LUNCH, what: "Lunch at 12:30", foods: [{ name: "Chicken breast", grams: 200, itemId: CHICKEN, was: 100 }] })], answer: said });
  });
  it("says why not, in place of any words that sound as if it was done", async () => {
    const words = [said, "The chicken is 200 g now. Want me to check your protein?"], cases = [[{ ...action, entryId: OTHER }, "which one do you mean?", "text"], [{ ...action, items: [{ name: "Chicken breast", grams: 0 }] }, "How much Chicken breast was it?", "text"],
      [{ ...action, items: [{ name: "Tofu", grams: 90 }] }, 'I could not tell which food is "Tofu"', "text"], [action, "logged from a photo", "photo"]] as const;
    for (const [i, text] of words.entries()) for (const [k, [asked, why, method]] of cases.entries()) {
      const user = `u-c2-${i}${k}`, { actions, answer } = await turn(text, asked, user, lunch(user, method)); expect(actions).toEqual([]); expect(answer).toContain(why); expect(answer).not.toContain("Corrected"); expect(answer).not.toContain("200 g now");
    }
  });
});

it("finds the one food that they mean", () => {
  const named = (names: readonly string[], said: string, meal = "Lunch") => foodNamed(names.map((name, i) => ({ i, name })), said, meal)?.name ?? null;
  for (const [names, said, name] of [[["Rice, white, cooked", "Rice vinegar"], "rice", "Rice, white, cooked"], [["Rolled oats", "Milk"], "oats", "Rolled oats"], [["Rolled oats", "Milk"], "oat", "Rolled oats"], [["Rice", "Rice, white, cooked"], "rice", "Rice"], [["Chicken breast", "Rice"], "chicken", "Chicken breast"], [["Eggs"], "egg", "Eggs"],
    [["Greek yogurt, plain", "Yogurt drink"], "yogurt", "Greek yogurt, plain"], [["Bread"], "my toast", "Bread"], [["Jalapeño", "Rice"], "jalapeno", "Jalapeño"], [["Nuts, almonds", "Rice"], "almonds", "Nuts, almonds"], [["Nuts, almonds", "Nuts, walnuts"], "walnuts", "Nuts, walnuts"], [["Fish, salmon, Atlantic, cooked", "Rice"], "salmon", "Fish, salmon, Atlantic, cooked"], [["Peanut butter", "Bread"], "butter", "Peanut butter"]] as const) expect(named(names, said, "My toast"), `${said} in ${names}`).toBe(name);
  for (const [names, said] of [[["Rice vinegar"], "rice"], [["Rice", "Rice"], "Rice"], [["White rice", "Brown rice"], "rice"], [["Bread", "Butter"], "Lunch"], [["Bread"], "chicken"], [["Nuts, almonds", "Nuts, walnuts"], "nuts"], [["Cookies, oatmeal, with raisins", "Cereals, oats, cooked"], "oatmeal"], [["Oil, olive", "Bread"], "olives"], [["Rolls, hamburger or hotdog, plain", "Frankfurter, beef"], "hotdog"], [["White rice", "Beans"], "brown rice"], [["Bread"], "?"]] as const) expect(named(names, said), `${said} in ${names}`).toBeNull();
});
