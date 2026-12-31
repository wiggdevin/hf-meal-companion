import "server-only";
/** Reads what is at home now: the saved kitchen, the foods ticked on a list since, and the meals eaten since. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isHousehold } from "@/lib/foods/aisle";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { storedEatenLines } from "@/lib/plan/eaten-estimate";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { readAccountZone } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { foodNamesFor } from "@/lib/server/day-context";
import { fetchAllRows } from "@/lib/server/paged-read";
import { errMsg } from "@/lib/server/plan-shopping-shared";
import { cancellableWait } from "@/lib/server/query-helpers";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { atHome, type Bought, type Eaten, type Gone, type HomeItem } from "@/lib/shopping/at-home";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { dinersForSlot, normalizeMealPeople } from "@/lib/shopping/diners";
import { dateIn, endOfLocalDay, PANTRY_BOX_DAYS } from "@/lib/shopping/focus";
import { listedIdentity } from "@/lib/shopping/ingredient-identity";
import { readStock } from "@/lib/shopping/kitchen-typed";
import { asKind, needOf, shopShare } from "@/lib/shopping/kroger/amounts";
import { weightsOf } from "@/lib/shopping/kroger/measures";
import { shopAisle } from "@/lib/shopping/kroger/typed";
import { listPantry } from "@/lib/shopping/repository";
import { UNAVAILABLE_CONTEXT, withShoppingRuleMarks, type MarkableItem } from "@/lib/shopping/rule-marks";
import { netGrams } from "@/lib/shopping/shared";
import type { IngredientIdentity, PantryItem } from "@/lib/shopping/types";
import { isCooked, weekKey } from "@/lib/shopping/week/foods";
import { planDayFields, planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import type { LoggedFood, RuleMark, SlotId } from "@/lib/types";

type Row = Record<string, unknown>;
type List = { startDate: string; endDate: string; updatedAt: string; deleted: boolean; people: number; mealPeople: ReturnType<typeof normalizeMealPeople> };
const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const text = (v: unknown) => (typeof v === "string" ? v : "");
/** Nobody eats these as the shop sells them, so without another word they were cooked. */
const COOKED_FIRST = /\b(?:rice|pasta|spaghetti|macaroni|penne|noodles?|quinoa|couscous|barley|bulgur|farro|millet|lentils?)\b/i, AS_SOLD = /\b(?:raw|dry|dried|uncooked|cakes?|crackers?|cereal|milk|flour|vinegar|wine)\b/i;

/** What one ticked line put in the bag. Null grams: nobody said how much, or in a measure that nobody can weigh. */
export function boughtFood(line: { name: string; note: string | null; grams: number | null }): { name: string; grams: number | null } | null {
  if (isHousehold(line.name)) return null;
  const { foods } = readStock([line.name]), one = foods.length === 1 ? foods[0] : null, note = line.note ?? "";
  // "Tortillas (corn, 12 ct)" is one name, and an amount in it is no reason to cut it in the middle.
  const name = one && !/\([^)]*$/.test(one.name) ? one.name : line.name;
  if (line.grams !== null && line.grams > 0) return { name, grams: line.grams };
  if (one?.grams || one?.open) return { name, grams: one.grams };
  const w = weightsOf(name, /\bcooked\b/i.test(note)), need = needOf(null, note, shopAisle(name), { name, w }), grams = need && asKind(need, "g", w);
  // The table knows only what a cup of it weighs cooked.
  const plated = w.mlCooked && !w.liquid && /\b(?:cups?|tbsp|tsp)\b/i.test(note);
  return { name, grams: grams && !grams.cooked && !plated ? grams.n : null };
}
export function eatenFood(name: string, grams: number | null, at: string, cooked = isCooked({ name }) || (COOKED_FIRST.test(name) && !AS_SOLD.test(name))): Eaten {
  return { name, grams, at, cooked, share: shopShare(name, shopAisle(name)) ?? 1 };
}
const componentGrams = (c: { name: string; qty: number; unit: Parameters<typeof accountUnitGrams>[0]["unit"] }) => {
  const each = c.unit === "g" ? 1 : accountUnitGrams(c);
  return each === null ? null : each * c.qty;
};

type Entry = { local_date: string; slot: string; eaten_at: string; log_items: { food_ref_id: string; grams: unknown }[] };
/** The page waits for the kitchen after each tick, and the phone gives up after 6 seconds. The food rules can take 4.5 of them. */
const READ_MS = 1_500;
/** What is bought on the last day of a list is not for that day only. */
const SURE_DAYS = 3;
/** Everything that says what came in and what went out since a day, of this account only. Read at once: the shopping page waits for it. */
const reads = (client: SupabaseClient, userId: string, since: string) => {
  const own = (table: string, columns = "*") => client.from(table).select(columns).eq("user_id", userId), from0 = `${since}T00:00:00Z`;
  const all = <T,>(page: () => ReturnType<typeof own>) => fetchAllRows<T>((from, to) => page().range(from, to) as unknown as PromiseLike<{ data: T[] | null; error: { message: string } | null }>);
  return {
    // A line that was cleared from the list was bought all the same.
    lines: () => all<Row>(() => own("shopping_lines").eq("checked", true).gte("updated_at", from0).order("id")),
    facts: async () => {
      const [zone, periods, removed, days, entries] = await Promise.all([
        readAccountZone(client, userId),
        all<Row>(() => own("shopping_periods").gte("end_date", since).order("id")),
        all<Row>(() => own("shopping_pantry", "id,name,deleted_at").gte("deleted_at", from0).order("id")),
        all<Row>(() => own("plan_days", "local_date,item_overrides,eaten_slots").gte("local_date", since).order("local_date")),
        all<Entry>(() => own("log_entries", "id,local_date,slot,eaten_at,log_items(food_ref_id,grams)").gte("local_date", since).is("deleted_at", null).order("id")),
      ]);
      const lists = new Map(periods.map((r): [string, List] => [text(r.id), { startDate: text(r.start_date), endDate: text(r.end_date), updatedAt: text(r.updated_at),
        deleted: Boolean(r.deleted_at), people: num(r.people) ?? 1, mealPeople: normalizeMealPeople(r.meal_people) }]));
      return { zone: zone ?? (text(periods[0]?.timezone) || null), lists, days, entries, gone: removed.map((r): Gone => ({ name: text(r.name), at: text(r.deleted_at) })) };
    },
  };
};
type Facts = Awaited<ReturnType<ReturnType<typeof reads>["facts"]>>;

const boughtOf = (lines: readonly Row[], { lists, zone }: Facts): Bought[] => lines.flatMap((row): Bought[] => {
  const grams = netGrams({ needGrams: num(row.need_grams), confirmedStockGrams: num(row.confirmed_stock_grams), buyGrams: num(row.buy_grams) });
  const food = boughtFood({ name: text(row.name), note: typeof row.note === "string" ? row.note : null, grams });
  // The kitchen had enough of it: then the tick bought nothing.
  if (!food || grams === 0) return [];
  // `checked_at` is empty on a line that was ticked before the column was there. Of one that was cleared since, nobody knows when.
  const ticked = text(row.checked_at), at = ticked || text(row.updated_at), day = dateIn(at, zone), list = lists.get(text(row.period_id)), few = addDays(day, SURE_DAYS);
  return [{ id: text(row.id), revision: Number(row.rev), ...food, identity: (row.identity as IngredientIdentity | null) ?? listedIdentity(food.name), at,
    // A shop with an old list is a new week of food.
    until: !ticked && row.deleted_at ? addDays(day, -1) : list && day <= list.endDate ? (list.endDate > few ? list.endDate : few) : addDays(day, 6) }];
});

async function eatenOf(client: SupabaseClient, userId: string, { days, entries, lists, zone }: Facts, since: string): Promise<Eaten[]> {
  const all = [...lists.values()], open = all.filter((l) => !l.deleted), out: Eaten[] = [], recipes: { date: string; slot: string; id: string; servings: number; at: string }[] = [];
  // They ate together also when that list is deleted by now.
  const times = (date: string, slotId: string) => { const list = currentShoppingPeriod(open, date) ?? currentShoppingPeriod(all, date); return list ? dinersForSlot(list, { slotId }).diners : 1; };
  /** A meal of yesterday that is ticked off today was eaten yesterday. */
  const eat = (name: string, grams: number | null, date: string, at: string, count: number, cooked?: boolean) => {
    out[out.length] = eatenFood(name, grams === null ? null : grams * count, dateIn(at, zone) > date ? endOfLocalDay(date, zone) : at, cooked);
  };
  for (const row of days) {
    const parsed = planDayProjectionSchema.safeParse(row), date = text(row.local_date);
    if (!parsed.success) continue;
    // A meal with a log of its own was eaten as the log says it.
    const extras = entries.filter((e) => e.local_date === date).map((e) => ({ slot: e.slot }) as LoggedFood), day = { date, ...planDayFields(parsed.data), extras };
    for (const [slot, at] of Object.entries(day.eaten ?? {}) as [SlotId, string][]) {
      const recipe = day.consumedSlots?.[slot], lines = storedEatenLines(day, slot);
      if (recipe && lines) recipes[recipes.length] = { date, slot, id: recipe.baseMealId, servings: lines[0]?.qty ?? 1, at };
      else for (const c of lines ?? []) eat(c.name, componentGrams(c), date, at, times(date, slot));
    }
  }
  const [names, planned] = await Promise.all([foodNamesFor(client, [...new Set(entries.flatMap((e) => e.log_items.map((i) => i.food_ref_id)))]),
    recipes.length ? client.from("recipe_plan_selections").select("local_date,slot_id,recipe_revision_id,serving_fraction,ingredient_snapshot").eq("user_id", userId).gte("local_date", since) : null]);
  if (planned?.error) throw planned.error;
  for (const entry of entries) for (const item of entry.log_items) { const name = names.get(item.food_ref_id); if (name) eat(name, num(item.grams), entry.local_date, entry.eaten_at, 1); }
  const selections = new Map(((planned?.data ?? []) as Row[]).map((r) => [`${r.local_date}:${r.slot_id}:recipe:${r.recipe_revision_id}`, r]));
  for (const { date, slot, id, servings, at } of recipes) {
    const row = selections.get(`${date}:${slot}:${id}`), fraction = num(row?.serving_fraction), lines = Array.isArray(row?.ingredient_snapshot) ? row.ingredient_snapshot as Row[] : [];
    if (fraction) for (const line of lines) {
      const raw = num(line.purchaseGrams), grams = raw ?? num(line.grams);
      eat(text(line.name), grams === null ? null : (grams * servings) / fraction, date, at, times(date, slot), raw === null && line.state === "cooked");
    }
  }
  return out;
}

async function inTime<T>(what: string, work: Promise<T>): Promise<T | null> {
  const timer = cancellableWait(READ_MS);
  try { return await Promise.race([work, timer.done.then(() => { throw new Error("it took too long"); })]); }
  catch (error) { console.error(`kitchen: ${what} could not be read; showing the saved amounts`, { error: errMsg(error) }); return null; } finally { timer.cancel(); }
}
/** The kitchen as it is now. When the lists or the meals cannot be read it is not `whole`: then it is what the person saved, and some of that can be eaten by now.
 * `lines`: the ticked lines, and null when they could not be read. */
export async function readKitchen(client: SupabaseClient, userId: string, now = new Date()): Promise<{ items: HomeItem[]; whole: boolean; lines: readonly Row[] | null }> {
  // A day more: the day of the account can be another one than the day in UTC.
  const since = addDays(now.toISOString().slice(0, 10), -PANTRY_BOX_DAYS - 1), from = `${addDays(since, 1)}T00:00:00Z`;
  const { lines: readLines, facts: readFacts } = reads(client, userId, since), saved = listPantry(client, userId), listed = readLines();
  const read = async () => {
    const [facts, ticked] = await Promise.all([readFacts(), listed]), bought = boughtOf(ticked, facts);
    return { facts, bought, eaten: bought.length || (await saved).length ? await eatenOf(client, userId, facts, since) : [] };
  };
  const [rows, lines, more] = await Promise.all([saved, inTime("the lists", listed), inTime("the meals", read())]);
  const { zone = null, gone = [] } = more?.facts ?? {};
  const items = atHome({ rows, bought: more?.bought ?? [], eaten: more?.eaten ?? [], gone, today: dateIn(now.toISOString(), zone), zone, since: from });
  return { items: items.map((item) => ({ ...item, userId })), whole: more !== null, lines };
}
const plain = ({ lines: _lines, ...item }: HomeItem): PantryItem => { void _lines; return item; };
export const kitchenNow = async (client: SupabaseClient, userId: string, now?: Date): Promise<PantryItem[]> => (await readKitchen(client, userId, now)).items.map(plain);

/** The kitchen with the marks of the food rules. A food keeps the mark that it had on the list: the line knows the product, and what the recipe called it.
 * What stands in one row can come from more than one shop, so the worst of their marks counts. Without the lines nobody can say that a food is fine. */
export async function markedKitchen(client: SupabaseClient, userId: string, now?: Date): Promise<(PantryItem & { ruleMark: RuleMark | null })[]> {
  const { items, lines } = await readKitchen(client, userId, now);
  const from = (lines ?? []).map((r) => ({ id: text(r.id), name: text(r.name), identity: r.identity as IngredientIdentity | null, sources: r.sources, origin: r.origin, purchaseConversionStatus: r.purchase_conversion_status }) as MarkableItem & { id: string });
  const all = await markShoppingItems(client, userId, [...items, ...from]), listed = all.slice(items.length).filter((l) => l.ruleMark);
  const unread = lines ? [] : withShoppingRuleMarks(items, UNAVAILABLE_CONTEXT);
  return items.map((item, i) => {
    const its = listed.filter((l) => item.lines.includes(l.id) || weekKey(l.name) === weekKey(item.name));
    const marks = [all[i], ...its, ...unread.slice(i, i + 1)].flatMap((l) => l.ruleMark ?? []);
    return { ...plain(item), ruleMark: marks.find((m) => m.verdict === "blocked") ?? marks[0] ?? null };
  });
}
/** Takes a food out that only a list knows. The list keeps its tick, and a removed row says that nothing of it is left. */
export async function removeBought(client: SupabaseClient, userId: string, lineId: string, requestId: string): Promise<void> {
  const line = await client.from("shopping_lines").select("name, note, identity").eq("id", lineId).eq("user_id", userId).maybeSingle();
  if (line.error) throw new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.", { cause: line.error });
  if (!line.data) throw new HttpError(404, "not_found", "Shopping item not found.");
  const name = boughtFood({ name: line.data.name, note: null, grams: null })?.name ?? line.data.name;
  const { error } = await client.from("shopping_pantry").insert({ user_id: userId, name, identity: line.data.identity ?? listedIdentity(name), confirmed_grams: 0, request_id: requestId, deleted_at: new Date().toISOString() });
  // The same request a second time: it is out already.
  if (error && error.code !== "23505") throw new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.", { cause: error });
}
