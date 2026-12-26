import type { SupabaseClient } from "@supabase/supabase-js";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import type { Food } from "@/lib/foods";
import { isIanaTimeZone } from "@/lib/health/contract";
import { parseFoodKey } from "@/lib/meals/food-key";
import { mixedDishItems, tasteWindowStart, type ChoiceEvent, type EatenItem } from "@/lib/meals/taste";
import { exactName } from "@/lib/meals/taste-identity";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, addIsoDays, isoDateIn, readAccountZone } from "@/lib/server/account-day";
import { readByDateChunks, readByIdBatches } from "@/lib/server/date-chunks";
import { fetchAllRows } from "@/lib/server/paged-read";
import { Resolver, resolveRowIdentity, type RowResolution } from "@/lib/server/taste-resolve";
import { select } from "@/lib/server/taste-shared";

type Row = Record<string, unknown>;
type Component = { name?: unknown; qty?: unknown; unit?: unknown; foodKey?: unknown };
export type MixedDishInput = Record<string, unknown> & { gramsPerGram: number };
export type MixedDishInputs = (catalogFoodIds: number[], client: SupabaseClient) => Promise<Map<number, MixedDishInput[]>>;
export type IdentityReps = { refIds: Set<string>; favoredRefIds: Set<string>; universeId: string | null; names: Set<string> };
export type Vouched = { resolution: "resolved" | "ref_free"; refIds: string[]; dishRefIds?: string[]; gates?: string[] };
export type HistoryItem = EatenItem & Vouched;
export type HistoryChoice = ChoiceEvent & Vouched;
export type TasteHistory = { items: HistoryItem[]; choices: HistoryChoice[]; reps: Map<string, IdentityReps>; favored: Set<string> };

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v
  : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
const rec = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? v as Row : {});
const componentGrams = (c: Component): number | null => {
  const qty = num(c.qty), name = str(c.name);
  if (qty === null || !name) return null;
  const unit = c.unit === "g" ? 1 : accountUnitGrams({ name, unit: c.unit as Food["unit"] });
  return unit === null ? null : qty * unit;
};

/** Reads 180-day account-scoped eaten history and manual shopping choices via caller RLS + owner filters. */
export async function readTasteHistory(
  client: SupabaseClient, userId: string, today: string, mixedDishInputs: MixedDishInputs = async () => new Map(),
): Promise<TasteHistory> {
  const start = tasteWindowStart(today);
  const owned = (table: string, cols: string) => client.from(table).select(cols).eq("user_id", userId);
  const dateRows = <T>(from: string, to: string, q: (a: string, b: string) => PromiseLike<{ data: unknown; error: unknown }>) =>
    readByDateChunks(from, to, (a, b) => select<T>(q(a, b)));
  // Date manual shopping lines by the account's stored zone (UTC fallback), never by UTC instant date.
  const zone = readAccountZone(client, userId);
  const [entries, days, selections, shoppingRows, favoredPrefs] = await Promise.all([
    dateRows<{ id: string; local_date: string; slot: string }>(start, today, (a, b) =>
      owned("log_entries", "id,local_date,slot").is("deleted_at", null).gte("local_date", a).lte("local_date", b)),
    dateRows<{ local_date: string; item_overrides: unknown; eaten_slots: unknown }>(start, today, (a, b) =>
      owned("plan_days", "local_date,item_overrides,eaten_slots").gte("local_date", a).lte("local_date", b)),
    dateRows<{ local_date: string; slot_id: string; recipe_revision_id: string; serving_fraction: unknown; ingredient_snapshot: unknown }>(
      start, today, (a, b) => owned("recipe_plan_selections", "local_date,slot_id,recipe_revision_id,serving_fraction,ingredient_snapshot")
        .gte("local_date", a).lte("local_date", b)),
    // Pad one UTC day each side to cover every timezone before filtering by local date below.
    dateRows<{ name: string; identity: unknown; updated_at: string; rev: unknown; period_id: string; purchase_conversion_status?: unknown }>(
      addIsoDays(start, -1), addIsoDays(today, 1), (a, b) =>
        owned("shopping_lines", "name,identity,updated_at,rev,period_id,purchase_conversion_status").eq("origin", "manual").is("deleted_at", null)
          .gte("updated_at", `${a}T00:00:00Z`).lte("updated_at", `${b}T23:59:59.999Z`)),
    fetchAllRows<{ food_ref_id: string }>((from, to) => client.from("user_food_prefs").select("food_ref_id")
      .eq("user_id", userId).eq("status", "eats").order("food_ref_id").range(from, to)),
  ]);
  // Read live lists after lines so a list soft-deleted concurrently cannot leak its lines into history.
  const liveLists = new Set((await readByIdBatches(shoppingRows.map((l) => l.period_id), (b) =>
    select<{ id: string }>(owned("shopping_periods", "id").is("deleted_at", null).in("id", b)))).map((r) => r.id));
  const shopping = shoppingRows.filter((l) => liveLists.has(l.period_id)), entryById = new Map(entries.map((e) => [e.id, e]));
  const logItems = await readByIdBatches(entries.map((e) => e.id), (b) =>
    select<{ entry_id: string; food_ref_id: string; grams: unknown }>(client.from("log_items").select("entry_id,food_ref_id,grams").in("entry_id", b)));
  const ticks: { date: string; slot: string; components: Component[] }[] = [];
  const recipes: { date: string; slot: string; qty: number; lines: Row[]; fraction: number }[] = [];
  const selectionAt = new Map(selections.map((r) => [`${r.local_date}\u0000${r.slot_id}`, r]));
  for (const day of days) {
    const overrides = rec(day.item_overrides);
    for (const [slot, raw] of Object.entries(rec(day.eaten_slots))) {
      const mark = rec(raw), consumed = rec(mark.consumed);
      if (!str(mark.eaten_at)) continue;
      if (str(consumed.baseMealId)) {
        const sel = selectionAt.get(`${day.local_date}\u0000${slot}`);
        const qty = num(rec((consumed.components as unknown[] | undefined)?.[0]).qty), fraction = num(sel?.serving_fraction);
        if (sel && consumed.baseMealId === `recipe:${sel.recipe_revision_id}` && qty !== null
          && fraction !== null && fraction > 0 && Array.isArray(sel.ingredient_snapshot)) {
          recipes.push({ date: day.local_date, slot, qty, fraction, lines: sel.ingredient_snapshot.map(rec) });
        }
        continue;
      }
      const override = rec(overrides[slot]);
      if (override.cleared !== true && override.removed !== true && Array.isArray(override.components)) {
        ticks.push({ date: day.local_date, slot, components: override.components.map((c) => rec(c) as Component) });
      }
    }
  }
  const keys = ticks.flatMap((t) => t.components.map((c) => parseFoodKey(c.foodKey))).filter((k) => k !== null);
  const resolver = new Resolver(client, userId);
  await resolver.load(
    [...logItems.map((i) => i.food_ref_id), ...favoredPrefs.map((p) => p.food_ref_id),
      ...[...recipes.flatMap((r) => r.lines), ...shopping.map((l) => rec(l.identity))].map((r) => r.foodRefId)],
    keys.flatMap((k) => k.kind === "food" ? [k.id] : []), keys.flatMap((k) => k.kind === "catalog" ? [k.catalogFoodId] : []),
  );
  const history: TasteHistory = { items: [], choices: [], reps: new Map(), favored: new Set() };
  const vouch = (hit: RowResolution & { kind: "resolved" | "ref_free" }, names: (string | null)[], favored = false): Vouched => {
    const reps = history.reps.get(hit.identity.key) ?? { refIds: new Set<string>(), favoredRefIds: new Set<string>(), universeId: null, names: new Set<string>() };
    for (const refId of hit.refIds) (favored ? reps.favoredRefIds : reps.refIds).add(refId);
    if (hit.identity.match === "universe") reps.universeId = hit.identity.key.slice(2);
    for (const name of [...names, hit.name]) if (name) reps.names.add(name);
    history.reps.set(hit.identity.key, reps);
    return { resolution: hit.kind, refIds: [...hit.refIds] };
  };
  const push = (source: EatenItem["source"], localDate: string, slot: string,
    hit: RowResolution & { kind: "resolved" | "ref_free" }, grams: number | null, names: (string | null)[]) =>
    history.items.push({ localDate, slot, source, identity: hit.identity, grams, ...vouch(hit, names) });
  for (const pref of favoredPrefs) {
    const hit = resolveRowIdentity({ source: "log", row: pref }, resolver);
    if (hit.kind !== "resolved") continue;
    history.favored.add(hit.identity.key);
    vouch(hit, [], true);
    if (hit.name && !resolver.favoredByName.has(exactName(hit.name))) resolver.favoredByName.set(exactName(hit.name), hit);
  }
  const dishes: { item: Omit<EatenItem, "source" | "estimated">; catalogId: number | null; hit: Vouched }[] = [];
  for (const row of logItems) {
    const entry = entryById.get(row.entry_id), hit = resolveRowIdentity({ source: "log", row }, resolver);
    if (!entry || hit.kind === "unreadable") continue;
    const v = vouch(hit, []), item = { localDate: entry.local_date, slot: entry.slot, identity: hit.identity, grams: num(row.grams) };
    if (hit.kind === "resolved" && hit.mixed) dishes.push({ item, catalogId: hit.catalogId, hit: v });
    else history.items.push({ ...item, source: "log", ...v });
  }
  for (const r of recipes) for (const line of r.lines) {
    const grams = num(line.grams), hit = resolveRowIdentity({ source: "recipe", row: line }, resolver);
    if (hit.kind !== "unreadable" && grams !== null) push("recipe", r.date, r.slot, hit, grams * r.qty / r.fraction, [str(line.name)]);
  }
  for (const t of ticks) for (const c of t.components) {
    const hit = resolveRowIdentity({ source: "tick", row: c as Row }, resolver);
    if (hit.kind !== "unreadable") push("tick", t.date, t.slot, hit, componentGrams(c), [str(c.name)]);
  }
  const inputs = await mixedDishInputs([...new Set(dishes.flatMap((d) => d.catalogId ?? []))], client);
  const rawInputs = [...inputs.values()].flat();
  await resolver.load(rawInputs.map((i) => i.foodRefId), [],
    rawInputs.flatMap((i) => typeof i.catalogFoodId === "number" ? [i.catalogFoodId] : []));
  for (const dish of dishes) {
    const supplied = dish.catalogId === null ? undefined : inputs.get(dish.catalogId);
    const gate = { dishRefIds: dish.hit.refIds, gates: [dish.item.identity.key] };
    if (!supplied) {
      history.items.push(...mixedDishItems(dish.item, undefined).map((i) => ({ ...i, ...dish.hit, ...gate })));
      continue;
    }
    for (const input of supplied) {
      const hit = resolveRowIdentity({ source: "mixed_input", row: input }, resolver);
      if (hit.kind === "unreadable" || !(Number.isFinite(input.gramsPerGram) && input.gramsPerGram > 0)) continue;
      const v = vouch(hit, []);
      history.items.push(...mixedDishItems(dish.item, [{ identity: hit.identity, gramsPerGram: input.gramsPerGram }])
        .map((i) => ({ ...i, ...v, ...gate })));
    }
  }
  const stored = await zone, lineZone = isIanaTimeZone(stored) ? stored : ACCOUNT_DAY_LAST_RESORT_ZONE;
  for (const line of shopping) {
    // "estimated": the app proposed this food from the plan. Counting it as a choice would teach the app its own guess.
    if (line.purchase_conversion_status === "estimated") continue;
    // Only unedited lines (rev 1) retain creation time in updated_at; edits must not revive old choices.
    const at = Date.parse(str(line.updated_at) ?? ""), date = Number.isFinite(at) ? isoDateIn(lineZone, new Date(at)) : null;
    if (num(line.rev) !== 1 || !date || date < start || date > today) continue;
    const hit = resolveRowIdentity({ source: "shopping", row: { ...rec(line.identity), name: line.name } }, resolver);
    if (hit.kind !== "unreadable") history.choices.push({ localDate: date, kind: "shopping_manual", identity: hit.identity, ...vouch(hit, [line.name]) });
  }
  return history;
}
