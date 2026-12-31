/** Typing a food into the kitchen: what the words mean, what is written, and what the route takes. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_QUICK_ITEMS, planQuickAdd } from "@/lib/shopping/quick-add";
import { type DbRow, expectJson, jsonReq, makeFakeSupabase } from "../server/_helpers";

const USER = "00000000-0000-4000-8000-000000000001", REQUEST = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), limit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: mocks.limit }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({
  markShoppingItems: async (_client: unknown, _user: string, items: DbRow[]) => items.map((item) => ({ ...item, ruleMark: null })),
}));
const { GET, POST } = await import("@/app/api/shopping/pantry/route");
const { DELETE } = await import("@/app/api/shopping/pantry/[id]/route");
const { addTypedStock } = await import("@/lib/server/kitchen-add");
const { readStock } = await import("@/lib/shopping/kitchen-typed");

const DAY = 86_400_000, YESTERDAY = new Date(Date.now() - DAY).toISOString(), LONG_AGO = new Date(Date.now() - 30 * DAY).toISOString();
const said = (...rows: string[]) => readStock(rows).foods.map((food) => [food.name, food.grams]);
const stock = (id: string, name: string, grams: number | null, over: DbRow = {}): DbRow => ({ id, user_id: USER, name, confirmed_grams: grams, rev: 1,
  confirmed_at: YESTERDAY, source: "manual", deleted_at: null, request_id: id,
  identity: { foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: name.toLowerCase() }, ...over });
/** The kitchen as the database holds it. */
function kitchen(rows: DbRow[] = [], refuse: (row: DbRow) => { code: string } | null = () => null, down?: string) {
  const tables = { shopping_pantry: rows };
  const client = makeFakeSupabase(tables, { onQuery: (query) => {
    if (query.table === down) return { data: null, error: { message: "down" } };
    if (query.op !== "insert") return undefined;
    const error = refuse(query.payload as DbRow);
    if (error) return { data: null, error: { ...error, message: "refused" } };
    Object.assign(query.payload as DbRow, { id: `new-${tables.shopping_pantry.length}`, rev: 1, confirmed_at: "2026-12-31T00:00:00Z", deleted_at: null });
    return undefined;
  } });
  const add = (typed: string[], user = USER) => addTypedStock(client, user, typed, REQUEST);
  return { client, add, now: () => tables.shopping_pantry.map((row) => [row.name, row.confirmed_grams]) };
}

describe("what a typed food says", () => {
  it.each([
    ["2 lb chicken breast", "Chicken breast", 907.2], ["12 eggs", "Eggs", 600], ["rice", "Rice", null], ["1 gallon milk", "Milk", 3899],
    ["3 bananas", "Bananas", 354], ["half an onion", "Onion", 55], ["2 cups cooked rice", "Cooked rice", 316], ["some spinach", "Spinach", null],
    ["I have 500 g oats", "Oats", 500], ["we've got lots of butter", "Butter", null], ["no salt added beans", "No salt added beans", null],
  ])("reads %s", (text, name, grams) => expect(said(text)).toEqual([[name, grams]]));
  it("leaves the amount open where the words do not weigh it", () => {
    // How big the can or the bag is, nobody said. A chicken breast weighs less on the plate than in the fridge.
    expect(said("2 cans black beans", "half a bag of rice", "4 chicken breasts", "1 lb pasta 14 oz"))
      .toEqual([["Black beans, canned", null], ["Rice", null], ["Chicken breasts", null], [expect.stringMatching(/pasta/i), null]]);
  });
  it.each([
    // A comma can stand in a number, and an amount can stand behind its food.
    ["1,5 kg chicken, 0,5 l milk", [["Chicken", 1500], ["Milk", 515]]], ["oats, 1 kg, rice, 1 kg", [["Oats", 1000], ["Rice", 1000]]], ["milk, 1 gallon; eggs, a dozen", [["Milk", 3899], ["Eggs", 600]]], ["rice, 2 bags", [["Rice", null]]],
    ["500 grams rice", [["Rice", 500]]], ["2 kilograms rice", [["Rice", 2000]]], ["ten eggs", [["Eggs", 500]]], ["about 2 lb chicken", [["Chicken", 907.2]]],
    // A slice of what size? A stalk of celery is known, and a whole garlic is not a clove.
    ["1 slice watermelon, 2 slices pizza, 2 stalks broccoli, 1 garlic", [["Watermelon", null], ["Pizza", null], ["Broccoli", null], ["Garlic", null]]], ["2 stalks celery, 3 slices bread, 3 cloves garlic", [["Celery", 80], ["Bread", 87], ["Garlic", 9]]],
    // Oats are weighed dry. The table knows quinoa and rice only from the plate.
    ["2 cups oats, 2 cups rice, 1 cup quinoa, 2 cups cooked oatmeal", [["Oats", 162], ["Rice", null], ["Quinoa", null], ["Cooked oatmeal", 468]]],
    ["2 lb chicken and rice", [["Chicken", 907.2], ["Rice", null]]], ["milk and 12 eggs & half an onion", [["Milk", null], ["Eggs", 600], ["Onion", 55]]],
    ["mac and cheese, half and half, salt and vinegar chips, bread and butter pickles", [["Mac and cheese", null], ["Half and half", null], ["Salt and vinegar chips", null], ["Bread and butter pickles", null]]],
    ["no pulp orange juice, no fat yogurt", [["No pulp orange juice", null], ["No fat yogurt", null]]],
  ] as const)("reads %s as it goes through the box", (text, foods) => expect(said(...planQuickAdd(text).items)).toEqual(foods));
  it("adds up one food that was typed twice, and never guesses the other half", () => {
    expect(said("1 lb rice", "Rice 500 g")).toEqual([["Rice", 953.6]]);
    expect(said("12 eggs", "egg")).toEqual([["Eggs", null]]);
    expect(said("500 g rice", "300 g cooked rice")).toEqual([["Rice", 500], ["Cooked rice", 300]]);
  });
  it("takes no food from words that say there is none, or name none", () => {
    const none = ["no milk", "0 eggs", "out of rice", "no salt", "out of sugar", "we're out of milk", "I ran out of milk", "I don't have milk", "we have no milk", "the milk is gone", "no more eggs"];
    expect(readStock([...none, "2 lb", "12", "a dozen"])).toEqual({ foods: [], refused: [
      ...none.map((name) => ({ name, message: "Type only what you have." })),
      ...["2 lb", "12", "a dozen"].map((name) => ({ name, message: "Type which food it is." }))] });
  });
});

describe("what is written", () => {
  it("adds a new food once, also when the same is typed again", async () => {
    const home = kitchen();
    const { written, failed } = await home.add(["2 lb chicken", "rice"]);
    expect([written.map((item) => [item.name, item.confirmedGrams, item.source]), failed]).toEqual([[["Chicken", 907.2, "manual"], ["Rice", null, "manual"]], []]);
    await home.add(["2 lb chicken", "Rice"]);
    expect(home.now()).toEqual([["Chicken", 907.2], ["Rice", null]]);
  });
  it("gives a food that is there the new amount and today's date, and keeps the one it has when none is typed", async () => {
    const home = kitchen([stock("a", "Egg", 100), stock("b", "Oats", 400), stock("c", "Milk", 0)]);
    const { written } = await home.add(["12 eggs", "oats", "milk"]);
    expect(home.now()).toEqual([["Egg", 600], ["Oats", 400], ["Milk", null]]);
    expect(written.map((item) => [item.id, item.revision, item.confirmedAt > YESTERDAY])).toEqual([["a", 2, true], ["b", 2, true], ["c", 2, true]]);
  });
  it("does not give an amount from a month ago the date of today: nobody knows what was eaten since", async () => {
    const home = kitchen([stock("a", "Oats", 400, { confirmed_at: LONG_AGO }), stock("b", "Rice", 400, { confirmed_at: LONG_AGO })]);
    await home.add(["oats", "1 kg rice"]);
    expect(home.now()).toEqual([["Oats", null], ["Rice", 1000]]);
  });
  it("does not say again how much there was when the meals cannot be read", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {}), home = kitchen([stock("a", "Apples", 1000)], undefined, "log_entries");
    await home.add(["apples"]);
    expect(home.now()).toEqual([["Apples", null]]);
    quiet.mockRestore();
  });
  it("takes the old amount away when the new one cannot be weighed", async () => {
    const home = kitchen([stock("a", "Rice", 5000), stock("b", "Milk", 3899), stock("c", "Butter", 200)]);
    await home.add(["1 bag rice", "a little milk", "butter"]);
    expect(home.now()).toEqual([["Rice", null], ["Milk", null], ["Butter", 200]]);
  });
  it("writes on the row that the week counts as this food, whatever its name says about size", async () => {
    const home = kitchen([stock("a", "Egg, whole, large", 100), stock("b", "Chicken breast, raw", 300), stock("c", "Milk, oat", 1000)]);
    await home.add(["12 eggs", "2 lb chicken breast", "1 gallon milk"]);
    expect(home.now()).toEqual([["Egg, whole, large", 600], ["Chicken breast, raw", 907.2], ["Milk, oat", 1000], ["Milk", 3899]]);
  });
  it("asks when the kitchen has the food twice: writing one row would leave the other beside it", async () => {
    const home = kitchen([stock("a", "Eggs", 100), stock("b", "Egg, whole, large", 300)]);
    const { written, failed } = await home.add(["12 eggs", "oats"]);
    expect([written.map((item) => item.name), failed]).toEqual([["Oats"], [{ name: "12 eggs", message: 'Your kitchen has "Egg, whole, large" and "Eggs". Remove one, then type it again.' }]]);
    expect(home.now()).toEqual([["Eggs", 100], ["Egg, whole, large", 300], ["Oats", null]]);
  });
  it("keeps a cooked food and the raw one apart", async () => {
    const plate = stock("a", "Rice", 300); (plate.identity as DbRow).purchaseState = "cooked";
    const home = kitchen([plate]);
    await home.add(["1 kg rice", "200 g cooked rice"]);
    expect(home.now()).toEqual([["Rice", 200], ["Rice", 1000]]);
  });
  it("never touches the kitchen of another person, or a food that was taken out", async () => {
    const home = kitchen([stock("a", "Rice", 300, { user_id: "someone-else" }), stock("b", "Rice", 200, { deleted_at: "2026-02-01" })]);
    await home.add(["1 kg rice"]);
    expect(home.now()).toEqual([["Rice", 300], ["Rice", 200], ["Rice", 1000]]);
  });
  it("saves the others when one is refused, and names it in the person's own words", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const home = kitchen([], (row) => (row.name === "Eggs" ? { code: "23505" } : row.name === "Milk" ? { code: "XX000" } : null));
    const { written, failed } = await home.add(["12 eggs", "1 gallon milk", "rice", "salt"]);
    expect(written.map((item) => item.name)).toEqual(["Rice", "Salt"]);
    expect(failed).toEqual([{ name: "12 eggs", message: "It changed on another device. Try again." }, { name: "1 gallon milk", message: "It did not save. Try again." }]);
    quiet.mockRestore();
  });
});

describe("POST /api/shopping/pantry", () => {
  const post = (body: unknown) => POST(jsonReq("http://test/api/shopping/pantry", body));
  beforeEach(() => { vi.clearAllMocks(); });
  it("answers with the rows and what did not save, for the signed-in person", async () => {
    mocks.auth.mockResolvedValue({ userId: USER, client: kitchen().client });
    expect(await expectJson(await post({ requestId: REQUEST, typed: ["2 lb chicken", "no milk"] }), 200)).toEqual({
      items: [expect.objectContaining({ name: "Chicken", confirmedGrams: 907.2, ruleMark: null })], failed: [{ name: "no milk", message: "Type only what you have." }] });
    expect(mocks.limit).toHaveBeenCalledWith(`shopping-pantry-typed:${USER}`, 20, 60);
  });
  it.each([
    ["nothing", { requestId: REQUEST, typed: [] }], ["only spaces", { requestId: REQUEST, typed: ["  "] }], ["too long a name", { requestId: REQUEST, typed: ["x".repeat(161)] }],
    ["too many", { requestId: REQUEST, typed: Array.from({ length: MAX_QUICK_ITEMS + 1 }, (_, i) => `food ${i}`) }], ["no request id", { typed: ["rice"] }],
  ])("refuses %s", async (_what, body) => {
    const home = kitchen(); mocks.auth.mockResolvedValue({ userId: USER, client: home.client });
    expect([(await post(body)).status, home.now()]).toEqual([400, []]);
  });
});

it("GET answers with what was ticked too, and DELETE takes such a food out without a revision", async () => {
  const id = "33333333-3333-4333-8333-333333333333", tables = { shopping_pantry: [] as DbRow[], shopping_periods: [],
    shopping_lines: [{ id, user_id: USER, period_id: "p", name: "Rice", note: null, buy_grams: 500, need_grams: null, checked: true, checked_at: new Date().toISOString(), updated_at: new Date().toISOString(), deleted_at: null, identity: null, rev: 4 }] };
  mocks.auth.mockResolvedValue({ userId: USER, client: makeFakeSupabase(tables) });
  const url = "http://test/api/shopping/pantry";
  expect((await expectJson<{ items: DbRow[] }>(await GET(jsonReq(url)), 200)).items).toEqual([expect.objectContaining({ id, name: "Rice", confirmedGrams: 500, bought: true })]);
  const remove = (expectedRevision: unknown) => DELETE(jsonReq(`${url}/${id}`, { expectedRevision, requestId: REQUEST }, { method: "DELETE" }), { params: Promise.resolve({ id }) });
  expect([(await remove("no")).status, (await remove(4)).status, tables.shopping_pantry]).toEqual([400, 404, []]);
  expect((await remove(null)).status).toBe(200);
  expect(tables.shopping_pantry).toEqual([expect.objectContaining({ user_id: USER, name: "Rice", deleted_at: expect.any(String) })]);
  expect((await expectJson<{ items: DbRow[] }>(await GET(jsonReq(url)), 200)).items).toEqual([]);
});
