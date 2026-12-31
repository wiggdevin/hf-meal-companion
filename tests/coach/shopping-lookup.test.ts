// The coach looks up the shopping list and the pantry, for the signed-in person only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeExecutors } from "@/lib/coach/executors";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { shoppingReport } from "@/lib/coach/shopping-report";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { newModelState } from "@/lib/server/coach-turn/model-state";
import { modelReply } from "@/lib/server/coach-turn/reply";
import { makeFakeDb, type Row } from "./_w4c1_db";

const access = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/server/recipe-access", () => ({ recipeAccessEnabled: () => access.on }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: async (_c: unknown, _u: string, items: { name: string }[]) =>
  items.map((i) => ({ ...i, ruleMark: i.name === "Peanut butter" ? { verdict: "blocked", reason: "Peanut butter contains peanut." } : null })) }));
const { shopLinesNow, shoppingNow, SHOPPING_OFF } = await import("@/lib/server/coach-shopping");
const { defaultPorts } = await import("@/lib/server/coach-ports");
beforeEach(() => { access.on = true; vi.useFakeTimers({ now: new Date("2026-10-12T17:00:00Z"), toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

const CLOCK = { tz: "America/Chicago", today: "2026-10-12" };
const period = (id: string, user_id: string, start_date: string, end_date: string, over: Row = {}): Row => ({ id, user_id, start_date, end_date, timezone: "UTC", people: 1, meal_people: null, meal_coverage: [],
  mode: "balanced", price_mode: "balanced", effort: "standard", max_active_minutes: null, variety: "balanced", budget_amount: null, currency: null, locale: null, lock_mode: "none", title: null,
  updated_at: "2026-10-01T00:00:00Z", plan_revision: 1, rev: 1, deleted_at: null, ...over });
const line = (id: string, user_id: string, period_id: string, name: string, over: Row = {}): Row => ({ id, user_id, period_id, origin: "manual", name, identity: null, category: "manual", need_grams: null, confirmed_stock_grams: null,
  buy_grams: null, package_grams: null, purchase_conversion_status: "unknown", sources: [], pinned: false, checked: false, note: "for the party", rev: 1, deleted_at: null, ...over });
const food = (id: string, user_id: string, name: string, confirmed_grams: number | null, confirmed_at: string): Row => ({ id, user_id, name, identity: { foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: name.toLowerCase() }, confirmed_grams, confirmed_at, rev: 1, source: "manual", deleted_at: null });
const window = (id: string, line_id: string, window_start_date: string, window_end_date: string, need_grams: number, checked: boolean): Row => ({ id, user_id: "a", period_id: "p1", line_id, window_start_date, window_end_date,
  need_grams, confirmed_stock_grams: 0, buy_grams: null, checked, note: null, rev: 1, deleted_at: null });
const tables = (over: Record<string, Row[]> = {}): Record<string, Row[]> => ({
  shopping_periods: [period("p2", "a", "2026-10-19", "2026-10-25"), period("p1", "a", "2026-10-12", "2026-10-18", { title: "Big shop", budget_amount: 80, currency: "USD" }),
    period("p0", "a", "2026-10-05", "2026-10-11"), period("x1", "b", "2026-10-12", "2026-10-18", { title: "Private list" })],
  shopping_lines: [line("l1", "a", "p1", "Eggs", { origin: "plan", need_grams: 700.4, confirmed_stock_grams: 100 }), line("l2", "a", "p1", "Oat milk", { checked: true }), line("l6", "a", "p1", "Rice", { origin: "plan", need_grams: 500, confirmed_stock_grams: 500, buy_grams: 0 }), line("l3", "a", "p1", "Peanut butter"),
    line("l4", "a", "p0", "Old bread"), line("l5", "b", "x1", "Private food")],
  shopping_purchase_windows: [],
  shopping_pantry: [food("s1", "a", "Rice", 900, "2026-10-11T02:00:00Z"), food("s2", "a", "Oats", null, "2026-09-20T12:00:00Z"), food("s3", "a", "Flour", 0, "2026-10-11T12:00:00Z"), food("s4", "b", "Private spice", 5, "2026-10-11T12:00:00Z")],
  ...over,
});
const read = (over?: Record<string, Row[]>) => shoppingNow(makeFakeDb({ tables: tables(over) }).client, "a", CLOCK);

describe("get_shopping", () => {
  it("says what is left to buy, what is ticked off, and what is at home, without notes", async () => {
    expect(await read()).toEqual({
      list: { name: "Big shop", from: "2026-10-12", to: "2026-10-18", budget: "80 USD",
        to_buy: [{ item: "Eggs", buy_grams: 600 }, { item: "Peanut butter", rule_mark: "Peanut butter contains peanut." }], ticked_off: [{ item: "Oat milk" }], covered_at_home: [{ item: "Rice" }] },
      later_lists: [{ name: "List for 19–25 Oct", from: "2026-10-19", to: "2026-10-25" }],
      pantry: [{ item: "Oats", checked_on: "2026-09-20", may_be_used_up: true }, { item: "Rice", grams: 900, checked_on: "2026-10-10" }],
    });
  });
  it("knows a food at home that was only ticked on a list", async () => {
    const ticked = line("l2", "a", "p1", "Oat milk", { checked: true, need_grams: 1000, checked_at: "2026-10-12T15:00:00Z", updated_at: "2026-10-12T15:00:00Z" });
    expect(await read({ shopping_lines: [ticked], shopping_pantry: [] })).toMatchObject({ pantry: [{ item: "Oat milk", grams: 1000, bought_on: "2026-10-12" }] });
  });
  it("shows the next list when none covers today, and says when there is no list", async () => {
    const [next, , past] = tables().shopping_periods;
    expect(await read({ shopping_periods: [next, past] })).toMatchObject({ list: { from: "2026-10-19", to_buy: [] }, list_starts_later: true });
    const none = await read({ shopping_periods: [past] });
    expect(none).toMatchObject({ list: null });
    expect(none).not.toHaveProperty("list_starts_later");
  });
  it("reads a month's list the way the phone shows it: the ticks and grams of this week", async () => {
    const month = { shopping_periods: [period("p1", "a", "2026-10-05", "2026-11-01")],
      shopping_lines: [line("l1", "a", "p1", "Eggs", { origin: "plan", buy_grams: 2400 }), line("l2", "a", "p1", "Rice", { origin: "plan", buy_grams: 4000 }), line("l3", "a", "p1", "Soap", { checked: true }), line("l7", "a", "p1", "Peanut butter", { checked: true })],
      shopping_purchase_windows: [window("w1", "l1", "2026-10-05", "2026-10-11", 600, true), window("w2", "l1", "2026-10-12", "2026-10-18", 500, false),
        window("w3", "l2", "2026-10-05", "2026-10-11", 1000, false), window("w4", "l2", "2026-10-12", "2026-10-18", 900, true)] };
    expect(await read(month)).toMatchObject({ list: { to_buy: [{ item: "Eggs", buy_grams: 500, week_from: "2026-10-12" }], ticked_off: [{ item: "Peanut butter", rule_mark: "Peanut butter contains peanut." }, { item: "Rice" }, { item: "Soap" }] } });
  });
  it("gives the coach the lines that it can change, ticked as this week is", async () => {
    const lines = (over?: Record<string, Row[]>) => shopLinesNow(makeFakeDb({ tables: tables(over) }).client, "a", CLOCK.today);
    expect(await lines()).toMatchObject({ periodId: "p1", lines: expect.arrayContaining([{ id: "l1", name: "Eggs", manual: false, checked: false }, { id: "l2", name: "Oat milk", manual: true, checked: true }]) });
    expect((await lines())!.lines.map((l) => l.name)).not.toEqual(expect.arrayContaining(["Private food"]));
    const month = { shopping_periods: [period("p1", "a", "2026-10-05", "2026-11-01")], shopping_lines: [line("l1", "a", "p1", "Eggs", { origin: "plan" }), line("l2", "a", "p1", "Rice", { origin: "plan" })],
      shopping_purchase_windows: [window("w2", "l1", "2026-10-12", "2026-10-18", 500, true), window("w3", "l2", "2026-10-19", "2026-10-25", 500, false)] };
    expect(await lines(month)).toEqual({ periodId: "p1", lines: [{ id: "l1", name: "Eggs", manual: false, checked: true }] });
    expect(await lines({ shopping_periods: [] })).toBeNull();
    const down = makeFakeDb({ tables: tables(), readErrors: { shopping_lines: { message: "down" } } });
    await expect(shopLinesNow(down.client, "a", CLOCK.today)).rejects.toBeTruthy();
    access.on = false; expect(await lines()).toBeNull();
  });
  it("fails when a read fails, so an error is never told as an empty list", async () => {
    for (const table of ["shopping_periods", "shopping_lines", "shopping_purchase_windows", "shopping_pantry"]) {
      const db = makeFakeDb({ tables: tables(), readErrors: { [table]: { message: "down" } } });
      await expect(shoppingNow(db.client, "a", CLOCK), table).rejects.toBeTruthy();
    }
  });
  it("counts the lines it leaves out", async () => {
    const many = await read({ shopping_lines: Array.from({ length: 170 }, (_, i) => line(`l${1000 + i}`, "a", "p1", `Food ${i}`)) });
    expect(many).toMatchObject({ list: { to_buy_left_out: 20 } });
    expect((many as { list: { to_buy: unknown[] } }).list.to_buy).toHaveLength(150);
  });
  it("reads nothing for an account without Shopping", async () => {
    access.on = false;
    const db = makeFakeDb({ tables: tables() });
    expect(await shoppingNow(db.client, "a", CLOCK)).toEqual({ note: SHOPPING_OFF });
    expect(db.queries).toEqual([]);
  });
  it("uses the real today of the turn, not the day on screen", async () => {
    const { client } = makeFakeDb({ tables: tables() });
    const ports = defaultPorts(client, client, () => "d", { tz: CLOCK.tz, date: "2026-10-20", now: "2026-10-13T02:00:00Z" });
    expect(await makeExecutors(ports).get_shopping("a", {})).toMatchObject({ list: { name: "Big shop" } });
  });
  it("is in the prompt only when Shopping is set up", () => {
    const prompt = (shoppingEnabled: boolean) => buildSystemPrompt({ constraints: EMPTY_PROFILE as never, today: CLOCK.today, shoppingEnabled });
    expect(prompt(true)).toContain("get_shopping"); expect(prompt(false)).not.toContain("get_shopping");
  });
});

describe("a list that the food check holds back", () => {
  const answer = async (message: string, text: string, over: Record<string, Row[]> = {}, evidence = {}) => {
    vi.stubEnv("TYPESAFE_API_KEY", "");
    const state = newModelState([], 0); state.step = { kind: "final", text }; state.shopping = await read(over);
    const out = await modelReply({ req: { text: message }, question: message, newId: () => "3f1b1a2c-0000-4000-8000-000000000001", userId: "a", client: {}, replyDeadlineAt: Date.now() + 1000, clock: { date: CLOCK.today, now: "2026-10-12T12:00:00Z", tz: "UTC" } } as never,
      { profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] }, profileInstances: [], foodEvidence: evidence, logEntryExists: async () => true, turnAbort: new AbortController(), replyPorts: { searchFoods: async () => [], profileRules: async () => null } } as never,
      { context: null } as never, state, { history: { summary: null }, intentMs: 0 } as never);
    vi.unstubAllEnvs(); return out.content;
  };
  const SAID = "You still need eggs and peanut butter. Your rules mark the peanut butter.", NAMES = "I only matched the names to your food rules, so a food without a note is not checked.";
  const LIST = `Still to buy: Eggs (600 g) and Peanut butter. Peanut butter contains peanut. ${NAMES}`;
  it("is told in the app's own words, with the reason of each marked food", async () => {
    expect(await answer("What is on my shopping list?", SAID)).toBe(LIST);
    expect(await answer("What's in my pantry?", "At home you have peanuts and rice.")).toBe(`At home: Oats and Rice (900 g). I could not check Rice against your food rules. ${NAMES.replace("the names", "the other names")}`);
    expect(await answer("What is on my shopping list?", SAID, { shopping_periods: [] }), "no list").not.toContain("Still to buy");
  });
  it("keeps the reason that the check found by itself", async () => {
    const over = { shopping_pantry: [food("s1", "a", "Satay sauce", null, "2026-10-11T12:00:00Z")] }, peanut = { foodRefId: "r1", allergenTags: ["peanut"], category: null, onEatsList: false, onAvoidList: false };
    expect(await answer("What do I have at home?", "At home you have satay sauce.", over, { "Satay sauce": peanut })).toBe("At home: Satay sauce. Satay sauce has peanut, which your rules exclude.");
  });
  it("still holds back advice", async () => {
    for (const ask of ["What can I make with what is at home?", "What should I eat tonight?", "Any snack ideas from my list?", "Should I buy peanut butter?", "Add peanut butter to my list"]) {
      const said = await answer(ask, "Try peanut butter on toast."); expect(said, ask).not.toMatch(/Still to buy|At home:|Try peanut/);
    }
  });
  it("says which food it could not check, or that it checked none", () => {
    const pantry = [{ item: "Satay sauce" }, { item: "Rice" }, { item: "Peanut butter", rule_mark: "Peanut butter contains peanut." }], home = "At home: Satay sauce, Rice and Peanut butter. Peanut butter contains peanut.";
    const held = (...pairs: [string, string | null][]) => pairs.map(([name, reason]) => ({ name, reason }));
    expect(shoppingReport({ pantry }, "What's at home?", held(["satay sauce", null], ["peanut butter", "allergen:peanut"]))).toBe(`${home} I could not check Satay sauce against your food rules. I only matched the other names to your food rules, so a food without a note is not checked.`);
    for (const none of [held(["reply", "reply_check_incomplete"]), []]) expect(shoppingReport({ pantry }, "What do I have at home?", none)).toBe(`${home} ${NAMES}`);
    const known = "Satay sauce has peanut, which your rules exclude.";
    expect(shoppingReport({ pantry }, "What do I have at home?", held(["satay sauce", "allergen:peanut"], ["rice", "unchecked_id"])), "a reason the check knows").toBe(`${home} ${known} I could not check Rice against your food rules.`);
    const five = Array.from({ length: 7 }, (_, i) => ({ item: `Bar ${i}`, rule_mark: `Bar ${i} is on your Avoid list.` }));
    expect(shoppingReport({ pantry: [...five, ...pantry] }, "What do I have at home?", held(["satay sauce", "allergen:peanut"])), "past the limit of five").toContain(known);
    expect(shoppingReport({ pantry: [{ item: "Almond butter" }] }, "What do I have at home?", held(["butter", "allergen:milk"])), "a part of a name").toMatch(/Butter has milk.* I could not check Almond butter/);
    expect(shoppingReport({ pantry: pantry.slice(2) }, "What is in my pantry?", [])).toBe("At home: Peanut butter. Peanut butter contains peanut.");
  });
  it("never takes the list for the answer to another question", async () => {
    const over = { shopping_pantry: [food("s1", "a", "Satay sauce", null, "2026-10-11T12:00:00Z"), food("s2", "a", "Peanut butter", null, "2026-10-11T12:00:00Z")] };
    for (const ask of ["Which of the things at home are peanut free?", "Is anything at home safe for my peanut allergy?", "Can I have the satay sauce at home?", "Which foods at home fit my rules?", "Does anything on my list have peanuts?",
      "What on my list is ok for my son?", "What has the most protein at home?", "What do I have at home without peanuts?", "What's on my list that I can eat?", "Tell me what is safe on my list", "What is on my list and safe for me?"]) {
      expect(await answer(ask, "The satay sauce and the peanut butter.", over), ask).not.toMatch(/Still to buy|At home:/);
    }
    expect(await answer("What do I have at home?", "The satay sauce and the peanut butter.", over)).toBe(`At home: Peanut butter and Satay sauce. Peanut butter contains peanut. ${NAMES}`);
  });
  it("knows the plain ways to ask for it", () => {
    const read = { list: { to_buy: [{ item: "Eggs" }] }, pantry: [{ item: "Rice" }] };
    for (const ask of ["What’s on my shopping list?", "shopping list", "My list please", "Read me the list", "Can you read out my grocery list?", "Show me what is on the list", "What do I still need to buy?", "What's left to buy?", "What else do I have to get this week?", "whats still on my list"])
      expect(shoppingReport(read, ask, []), ask).toMatch(/^Still to buy: Eggs\. I only/);
    for (const ask of ["What's in the fridge?", "What food do I have at home?", "What do we have in the pantry?", "Show me my pantry", "Hey, what have I got in the freezer?", "pantry?"]) expect(shoppingReport(read, ask, []), ask).toMatch(/^At home: Rice\. I only/);
  });
  it("keeps a long list short and counts the rest", () => {
    const to_buy = Array.from({ length: 34 }, (_, i) => ({ item: `Food ${i}`, rule_mark: `Food ${i} is on your Avoid list.` }));
    const said = shoppingReport({ list: { to_buy, to_buy_left_out: 6 } }, "read me the list", [])!;
    expect(said).toContain("Food 29 and 10 more."); expect(said).toContain("25 more have a mark on the list."); expect(said).not.toContain("Food 30");
    expect(shoppingReport(null, "read me the list", [])).toBeNull();
  });
});
