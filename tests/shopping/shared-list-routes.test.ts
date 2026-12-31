/** A list that two people share, through its routes: a guest sees, ticks and adds to the owner's lists of now, and reaches nothing else. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectJson, jsonReq, makeFakeSupabase, type DbRow, type QueryState } from "../server/_helpers";
const now = vi.hoisted(() => ({ who: "", client: null as unknown, admin: null as unknown, nuts: "", real: false }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: async () => ({ client: now.client, userId: now.who }) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => now.admin }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: async () => undefined }));
/** The marks of the one who looks: the guest avoids nuts. `real`: as the app itself marks a list. */
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: async (_c: unknown, who: string, rows: ShoppingLine[]) => (now.real
  ? withShoppingRuleMarks(rows, { profile: { ...EMPTY_PROFILE, avoid_allergens: who === now.nuts ? ["peanut"] : [] }, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() }, evidence: { status: "ready", preferenceFlags: [], facts: new Map() } })
  : rows.map((r) => (who === now.nuts && /nut/i.test(r.name) ? { ...r, ruleMark: { verdict: "blocked", reason: "Nuts." } } : r))) }));
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { withShoppingRuleMarks } from "@/lib/shopping/rule-marks";
import type { ShoppingLine } from "@/lib/shopping/types";
import { GET as list, POST as create } from "@/app/api/shopping/periods/route";
import { DELETE as removeList, GET as read, PATCH as renameList } from "@/app/api/shopping/periods/[id]/route";
import { POST as add } from "@/app/api/shopping/periods/[id]/lines/route";
import { DELETE as takeOff, PATCH as change } from "@/app/api/shopping/periods/[id]/lines/[lineId]/route";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [OWNER, GUEST, OTHER, WEEK, OLD, THEIRS, NUTS, SOAP] = [1, 2, 3, 11, 12, 13, 21, 22].map(uid);
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const period = (id: string, user_id: string, from: number, to: number): DbRow => ({ id, user_id, start_date: day(from), end_date: day(to), timezone: "UTC", people: 2, meal_coverage: ["meal-1"], mode: "simple",
  effort: "none", max_active_minutes: null, variety: "balanced", budget_amount: 80, currency: "USD", locale: null, lock_mode: "none", plan_revision: 1, title: "Ours", meal_people: { dinner: 2 }, rev: 1, deleted_at: null, updated_at: "2027-01-01T00:00:00Z" });
const SOURCE = { localDate: day(0), slotId: "meal-1", recipeId: null, recipeRevisionId: null, ingredientSeq: 1, batchId: null, requiredGrams: 30 };
const line = (id: string, period_id: string, name: string, over: DbRow = {}): DbRow => ({ id, period_id, user_id: OWNER, origin: "manual", name, identity: null, category: "manual", need_grams: null, confirmed_stock_grams: 50, buy_grams: null,
  package_grams: null, purchase_conversion_status: "unknown", sources: [SOURCE], pinned: false, checked: false, note: "2 bags", rev: 1, deleted_at: null, store_place_id: null, ...over });
const store = (user_id: string, place_id: string, name: string): DbRow => ({ user_id, place_id, name, lat: 41, lon: -87, aisle_order: ["frozen"], suggested_order: null, suggested_at: null, rev: 1 });
let db: Record<string, DbRow[]>;
const inserted = (s: QueryState) => {
  // The database takes twelve stores of one person.
  if (s.table === "user_stores" && db.user_stores.filter((r) => r.user_id === (s.payload as DbRow).user_id).length >= 12) return { data: null, error: { message: "user_stores_cap" } };
  const row = { id: crypto.randomUUID(), rev: 1, deleted_at: null, checked: false, title: null, ...(s.payload as DbRow) };
  db[s.table] = [...(db[s.table] ?? []), row];
  return { data: { ...row }, error: null };
};
/** A signed-in person reads and writes only their own rows, as the database has it. */
const session = (who: string) => makeFakeSupabase(db, { onQuery: (s: QueryState) => {
  const own = s.op === "insert" ? (s.payload as DbRow).user_id === who : s.filters.some((f) => f.col === "user_id" && f.val === who);
  if (!own) throw new Error(`${s.op} ${s.table} without the person's own id`);
  return s.op === "insert" ? inserted(s) : undefined;
} });
const as = (who: string) => { now.who = who; now.client = session(who); now.admin = makeFakeSupabase(db, { onQuery: (s) => (s.op === "insert" ? inserted(s) : undefined) }); };
type Period = { id: string; userId: string; shared?: string; budgetAmount: number | null; mealPeople?: unknown; people: number; mealCoverage: string[] };
type Line = { id: string; name: string; checked: boolean; ruleMark?: unknown; sources: unknown[]; identity: unknown; purchaseConversionStatus: string; origin: string; needGrams: number | null; buyGrams: number | null; confirmedStockGrams: number | null; storePlaceId: string | null };
type Whole = { period: Period; lines: Line[]; purchaseWindows: unknown[]; stores?: { name: string; aisleOrder: unknown }[] };
const PATH = "http://test/api/shopping/periods", at = (id: string) => ({ params: Promise.resolve({ id }) }), on = (id: string, lineId: string) => ({ params: Promise.resolve({ id, lineId }) });
const lists = async () => (await expectJson<{ periods: Period[] }>(await list(new Request(PATH)), 200)).periods;
const whole = async (id: string) => expectJson<Whole>(await read(new Request(PATH), at(id)), 200);
const post = (id: string, over: Record<string, unknown> = {}) => add(jsonReq(PATH, { requestId: crypto.randomUUID(), line: { origin: "manual", name: "Walnuts", identity: null, category: "manual", needGrams: null, confirmedStockGrams: null,
  buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, storePlaceId: null, ...over } }), at(id));
const patch = (id: string, lineId: string, body: Record<string, unknown>, expectedRevision = 1) => change(jsonReq(PATH, { expectedRevision, requestId: crypto.randomUUID(), patch: body }, { method: "PATCH" }), on(id, lineId));
const row = (id: string) => db.shopping_lines.find((r) => r.id === id)!;

beforeEach(() => {
  vi.stubEnv("RECIPE_PLANNING_USER_IDS", [OWNER, GUEST, OTHER].join());
  now.nuts = GUEST; now.real = false;
  db = { shopping_periods: [period(WEEK, OWNER, -1, 5), period(OLD, OWNER, -20, -14), period(THEIRS, GUEST, -1, 5)], shopping_purchase_windows: [], food_refs: [],
    shopping_lines: [line(NUTS, WEEK, "Nut mix"), line(SOAP, WEEK, "Dish soap", { store_place_id: "aldi" }), line(uid(23), OLD, "Old bread")], user_stores: [store(OWNER, "aldi", "Aldi"), store(OWNER, "far", "Far shop"), store(GUEST, "lidl", "Lidl")],
    shopping_list_people: [{ user_id: GUEST, owner_id: OWNER, joined_at: new Date().toISOString() }] };
  as(GUEST);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("a list that two people share", () => {
  it("shows a guest the owner's lists from the day they joined, next to their own, without the budget and who eats", async () => {
    expect((await lists()).map((p) => [p.id, p.shared, p.userId, p.budgetAmount, "mealPeople" in p])).toEqual([[WEEK, "theirs", GUEST, null, false], [THEIRS, "aside", GUEST, 80, true]]);
    as(OWNER); expect((await lists()).map((p) => [p.id, p.shared, p.budgetAmount])).toEqual([[WEEK, "mine", 80], [OLD, undefined, 80]]);
    as(OTHER); expect(await lists()).toEqual([]);
  });
  it("shows a guest the foods with their own warnings, and neither the meals, the kitchen nor the other stores of the owner", async () => {
    const seen = await whole(WEEK);
    expect(seen.lines.map((l) => [l.name, l.ruleMark ?? null, l.sources])).toEqual([["Dish soap", null, []], ["Nut mix", { verdict: "blocked", reason: "Nuts." }, []]]);
    expect(seen.stores).toEqual([expect.objectContaining({ name: "Aldi", aisleOrder: null })]);
    expect(JSON.stringify(seen)).not.toMatch(/Far shop|frozen|"confirmedStockGrams":50|slotId/);
    // Nobody checked the food that the owner typed, so a guest is told. Soap is no food.
    expect(seen.lines.map((l) => l.purchaseConversionStatus)).toEqual(["unknown", "estimated"]);
    as(OWNER); const own = await whole(WEEK);
    expect([own.period.shared, own.stores, own.lines[1].ruleMark, own.lines[1].sources]).toEqual(["mine", undefined, undefined, [SOURCE]]);
  });
  it("tells a guest that nobody checked a planned food for them, and what is left to buy without what the owner has at home", async () => {
    const plan = { origin: "plan", category: "core", need_grams: 1000, confirmed_stock_grams: 400, purchase_conversion_status: "known", identity: { foodRefId: null, foodDbId: "no-such-food", catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "default" } };
    db.shopping_lines = [line(NUTS, WEEK, "Pesto sauce", plan), line(SOAP, WEEK, "Dish soap", { ...plan, identity: null })]; now.real = true; as(GUEST);
    const { lines, period: shown } = await whole(WEEK), [soap, pesto] = lines;
    expect([pesto.ruleMark, soap.ruleMark]).toEqual([expect.objectContaining({ verdict: "unknown" }), null]);
    expect(pesto).toMatchObject({ origin: "plan", purchaseConversionStatus: "known", needGrams: 600, buyGrams: 600, confirmedStockGrams: null });
    expect([shown.people, shown.mealCoverage]).toEqual([1, []]);
  });
  it("keeps a month's plan, which is ticked week by week, with its owner, and shares a long list without weeks", async () => {
    const [month, long] = [uid(14), uid(15)]; db.shopping_periods = [...db.shopping_periods, period(month, OWNER, -1, 28), period(long, OWNER, -1, 29)];
    db.shopping_purchase_windows = [{ id: uid(41), user_id: OWNER, period_id: month, line_id: NUTS, deleted_at: null }]; as(GUEST);
    const seen = async () => (await lists()).filter((p) => p.id === month || p.id === long).map((p) => [p.id, p.shared]);
    expect(await seen()).toEqual([[long, "theirs"]]); expect((await read(new Request(PATH), at(month))).status).toBe(404); expect((await post(month)).status).toBe(404);
    as(OWNER); expect((await seen()).sort()).toEqual([[month, undefined], [long, "mine"]]); expect((await whole(month)).period.shared).toBeUndefined();
  });
  it("puts no other name on a planned food, which keeps the record that it was checked by", async () => {
    row(NUTS).origin = "plan"; as(GUEST);
    expect((await patch(WEEK, NUTS, { name: "Oat milk" })).status).toBe(403); expect(row(NUTS)).toMatchObject({ name: "Nut mix", rev: 1 });
    await expectJson(await patch(WEEK, NUTS, { note: "1 bag" }), 200);
  });
  it("lets a guest tick and take off a row of the owner, and the owner sees it", async () => {
    expect(await expectJson(await patch(WEEK, NUTS, { checked: true }), 200)).toMatchObject({ line: { id: NUTS, checked: true, sources: [] } });
    expect(row(NUTS)).toMatchObject({ checked: true, user_id: OWNER, rev: 2 });
    expect((await patch(WEEK, NUTS, { checked: false }, 1)).status).toBe(409);
    expect((await takeOff(jsonReq(PATH, { expectedRevision: 1, requestId: crypto.randomUUID() }, { method: "DELETE" }), on(WEEK, SOAP))).status).toBe(200);
    as(OWNER); expect((await whole(WEEK)).lines.map((l) => [l.name, l.checked])).toEqual([["Nut mix", true]]);
  });
  it("puts a guest's food on the owner's list, says that nobody checked it, and keeps the guest's meals out", async () => {
    const { line: saved } = await expectJson<{ line: Line }>(await post(WEEK, { sources: [SOURCE] }), 201);
    expect([saved.ruleMark, row(saved.id)]).toEqual([{ verdict: "blocked", reason: "Nuts." }, expect.objectContaining({ user_id: OWNER, period_id: WEEK, sources: [], purchase_conversion_status: "estimated" })]);
    expect((await post(WEEK, { origin: "plan", category: "core" })).status).toBe(403);
  });
  it("does not hand over a food that only one of the two has", async () => {
    const mine = uid(31), all = uid(32); db.food_refs = [{ id: mine, kind: "user" }, { id: all, kind: "catalog" }]; as(GUEST);
    const identity = (foodRefId: string) => ({ foodRefId, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "default" }), ids: unknown[] = [];
    for (const ref of [mine, all]) ids.push(row((await expectJson<{ line: Line }>(await post(WEEK, { identity: identity(ref) }), 201)).line.id).identity);
    expect(ids).toEqual([null, expect.objectContaining({ foodRefId: all })]);
    row(NUTS).identity = identity(mine); expect((await whole(WEEK)).lines.find((l) => l.id === NUTS)!.identity).toBeNull();
  });
  it("changes only the name, the amount, the tick and the store for a guest", async () => {
    await expectJson(await patch(WEEK, NUTS, { name: "Oat milk", note: "1 l", needGrams: 900, pinned: true }), 200);
    expect(row(NUTS)).toMatchObject({ name: "Oat milk", note: "1 l", need_grams: null, pinned: false, purchase_conversion_status: "estimated" });
    expect((await patch(WEEK, SOAP, { pinned: true })).status).toBe(403);
  });
  it("keeps a guest's store with the owner, so that their list can name it, and takes no unknown one", async () => {
    await expectJson(await patch(WEEK, NUTS, { storePlaceId: "lidl" }), 200);
    expect(db.user_stores.filter((s) => s.user_id === OWNER).map((s) => s.name)).toEqual(["Aldi", "Far shop", "Lidl"]);
    expect((await whole(WEEK)).stores!.map((s) => s.name).sort()).toEqual(["Aldi", "Lidl"]);
    expect((await patch(WEEK, SOAP, { storePlaceId: "nowhere" })).status).toBe(422);
  });
  it("saves a guest's food without its store when the owner has no place for one more, and says so to who only picks a store", async () => {
    db.user_stores = [...Array.from({ length: 12 }, (_, i) => store(OWNER, `s${i}`, `Shop ${i}`)), store(GUEST, "lidl", "Lidl")]; as(GUEST);
    const { line: saved } = await expectJson<{ line: Line }>(await post(WEEK, { storePlaceId: "lidl" }), 201); expect([saved.name, saved.storePlaceId ?? null]).toEqual(["Walnuts", null]);
    const refused = await patch(WEEK, NUTS, { storePlaceId: "lidl" }); expect([refused.status, await refused.text()]).toEqual([409, expect.stringContaining("has 12 stores already")]);
  });
  it("works for everybody alone before the tables are there", async () => {
    as(OWNER); now.admin = makeFakeSupabase(db, { onQuery: (s) => (s.table === "shopping_list_people" ? { data: null, error: { code: "42P01", message: "no such table" } } : undefined) });
    expect((await lists()).map((p) => [p.id, p.shared])).toEqual([[WEEK, undefined], [OLD, undefined]]); expect((await whole(WEEK)).period.shared).toBeUndefined();
    expect((await read(new Request(PATH), at(THEIRS))).status).toBe(404);
  });
  it("starts a new list of a guest as the owner's, for both", async () => {
    const draft = { startDate: day(6), endDate: day(12), timezone: "UTC", people: 1, mealCoverage: ["meal-1"], mode: "simple", effort: "none", maxActiveMinutes: null, variety: "balanced", budgetAmount: 50, currency: "USD", locale: null, lockMode: "none" };
    const { period: made } = await expectJson<{ period: Period }>(await create(jsonReq(PATH, { requestId: crypto.randomUUID(), period: draft })), 201);
    expect([made.shared, made.userId, db.shopping_periods.at(-1)]).toEqual(["theirs", GUEST, expect.objectContaining({ user_id: OWNER, budget_amount: null, people: 2, meal_people: { dinner: 2 } })]);
    as(OWNER); expect((await lists()).find((p) => p.id === made.id)).toMatchObject({ shared: "mine" });
    // The guest could not open one that is over.
    as(GUEST); const count = db.shopping_periods.length;
    expect((await create(jsonReq(PATH, { requestId: crypto.randomUUID(), period: { ...draft, startDate: day(-20), endDate: day(-14) } }))).status).toBe(403); expect(db.shopping_periods).toHaveLength(count);
  });
  it("lets nobody else in: no old list, no list of a guest for the owner, no renaming, and nothing after they left", async () => {
    const answers = async (id: string, lineId = NUTS) => [(await read(new Request(PATH), at(id))).status, (await post(id)).status, (await patch(id, lineId, { checked: true })).status];
    expect(await answers(OLD, uid(23))).toEqual([404, 404, 404]);
    const edit = { expectedRevision: 1, requestId: crypto.randomUUID() };
    expect([(await renameList(jsonReq(PATH, { ...edit, patch: { title: "Mine" } }, { method: "PATCH" }), at(WEEK))).status, (await removeList(jsonReq(PATH, edit, { method: "DELETE" }), at(WEEK))).status]).toEqual([404, 404]);
    as(OWNER); expect(await answers(THEIRS)).toEqual([404, 404, 404]);
    as(OTHER); expect(await answers(WEEK)).toEqual([404, 404, 404]);
    db.shopping_list_people = []; as(GUEST); expect(await answers(WEEK)).toEqual([404, 404, 404]);
    expect((await lists()).map((p) => p.id)).toEqual([THEIRS]); expect(row(NUTS)).toMatchObject({ checked: false, rev: 1 });
  });
});
