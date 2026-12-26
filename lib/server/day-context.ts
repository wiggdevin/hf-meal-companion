import { amountLabel } from "@/lib/log/mass";
import { isCommitSlot } from "@/lib/log/contract";
import { scopeDate } from "@/lib/coach/scope";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_TZ, localDateIn } from "@/lib/server/jobs";
import { activeTargets } from "@/lib/server/targets";
import type { CoachTurnRequest } from "@/lib/coach/types";
import { unpacked, type ShownDay } from "@/lib/coach/shown-day";
import type { TrainingPlan } from "@/lib/coach/training-plan";
import { isSkipped } from "@/lib/plan/skip-override";
import { dayHasPartialNutrition, entryMacros, planningSlotTarget, resolveDay } from "@/lib/resolve";
import { judgePartialItems } from "@/lib/server/log-recipe-coverage";
import { itemKcal } from "@/lib/nutrients/energy";
import { remainingPool } from "@/lib/plan/slot-share";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { defaultSettings, foodsFromSyncRows } from "@/lib/store";
import { planDayFields, planDayProjectionSchema } from "@/lib/sync/plan-days-schema";
import { scheduleFieldsFromRow } from "@/lib/plan-schedule";
import { settingsProfileFromRow, type UserSettingsProfileRow } from "@/lib/sync/user-settings";
import type { Food } from "@/lib/foods";
import { settingsWithTargetRevision } from "@/lib/targets/revision";
import { chunk, fetchAllChunked, fetchAllRows, IN_CHUNK_SIZE } from "@/lib/server/paged-read";
import { withPerUnitFallback } from "@/lib/foods/per-unit-columns";
import { entryMassFields, fetchActiveRevisions, mapLoggedItemRow, sortBySeq, sumMacros,
  type LoggedItemRow } from "@/lib/server/query-helpers";
import type { LoggedFood, LoggedItem, Macros, ResolvedDay, SlotId, Store, StoredDay } from "@/lib/types";

export type ContextSlot = {
  slot: SlotId; label: string; title: string; time: string; state: "empty" | "eaten" | "pending";
  items: string[]; macros: string; note?: string; prepAllowed?: boolean; totals: Macros; skipped?: true; rule_mark?: string;
  /** The phone says what is in this meal, and its copy of the food rules can be old. */
  from_phone?: true;
};
export type ContextEntry = {
  entryId: string; at: string; slot: string; name: string;
  items: string[]; macros: string; note?: string; flags?: string[]; partial?: true;
};
export type DayContext = {
  date: string; dayType: string; targets: Macros | null; slots: ContextSlot[]; entries: ContextEntry[];
  consumed: Macros; remaining: Macros | null; consumedPartial: boolean;
  nutritionUnchecked?: true; planningTarget?: Macros; stillToEat: string; entriesMore?: number;
};
export type LoggedEntry = { entry: LoggedFood; slot: string };
export type ServerDay = {
  store: Store; planRev: number | null; settingsRev: number | null; targetRev: number | null;
  error: unknown; planUnreadable: boolean;
};

export async function foodNamesFor(client: SupabaseClient, refIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!refIds.length) return names;
  if (refIds.length > IN_CHUNK_SIZE) {
    for (const ids of chunk(refIds)) for (const [id, name] of await foodNamesFor(client, ids)) names.set(id, name);
    return names;
  }
  const refs = await client.from("food_refs").select("id, catalog_food_id, user_food_id, user_foods(name)").in("id", refIds);
  if (refs.error) throw refs.error;
  const catalogIds = (refs.data ?? []).flatMap((r) => (r.catalog_food_id == null ? [] : [r.catalog_food_id as number]));
  const byCat = new Map((await fetchActiveRevisions<{ catalog_food_id: number; description: string }>(
    client, catalogIds, "catalog_food_id, description")).map((r) => [r.catalog_food_id, r.description]));
  for (const ref of refs.data ?? []) {
    const own = (ref as unknown as { user_foods?: { name: string } | null }).user_foods;
    names.set(ref.id as string, own?.name ?? (ref.catalog_food_id == null ? undefined : byCat.get(ref.catalog_food_id as number)) ?? "(unknown food)");
  }
  return names;
}

export function clockIn(at: string, tz: string): string {
  try { return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at)); }
  catch { return at.slice(11, 16); }
}

export async function loggedEntries(
  client: SupabaseClient, userId: string, date: string, onUnchecked?: () => void,
): Promise<LoggedEntry[]> {
  const { data, error } = await client.from("log_entries")
    .select("id, eaten_at, slot, note, log_items(seq, qty, unit, grams, food_ref_id, snapshot, nutrition_partial)")
    .eq("user_id", userId).eq("local_date", date).is("deleted_at", null).order("eaten_at", { ascending: true });
  if (error) throw error;
  const entries = (data ?? []) as unknown as { id: string; eaten_at: string; slot: string; note: string | null; log_items: LoggedItemRow[] }[];
  const refIds = [...new Set(entries.flatMap((e) => e.log_items.map((i) => i.food_ref_id)))];
  const [names, judged] = await Promise.all([
    foodNamesFor(client, refIds).catch((err: unknown) => {
      console.error("[day-context] food names unreadable; items shown as unknown foods", { error: err });
      return new Map<string, string>();
    }),
    judgePartialItems(client, entries.flatMap((e) => e.log_items), { onError: "mark", userId, onUnchecked }),
  ]);
  const partialEntries = new Set<string>();
  let index = 0;
  for (const e of entries) for (let i = 0; i < e.log_items.length; i += 1, index += 1) if (judged[index]) partialEntries.add(e.id);
  return entries.map((entry) => {
    const items: LoggedItem[] = sortBySeq(entry.log_items)
      .map((item) => mapLoggedItemRow(entry.id, item, names.get(item.food_ref_id) ?? "(unknown food)"));
    const label = items.length === 1 ? items[0].name : `${items.length} items`;
    return {
      slot: entry.slot,
      entry: {
        ...(isCommitSlot(entry.slot) ? { slot: entry.slot } : {}),
        id: entry.id, foodId: "meal", name: label, qty: 1, ...entryMassFields(items),
        portionLabel: label, macros: sumMacros(items), note: entry.note ?? undefined,
        at: entry.eaten_at, items, ...(partialEntries.has(entry.id) ? { nutritionPartial: true } : {}),
      },
    };
  });
}

const userFoodRows = (admin: SupabaseClient, userId: string, columns: string) =>
  fetchAllRows<Record<string, unknown>>((from, to) => admin.from("user_foods")
    .select<string, Record<string, unknown>>(columns).eq("user_id", userId).is("deleted_at", null).order("id").range(from, to));
const userRefsForIds = (admin: SupabaseClient, ids: string[]) =>
  fetchAllChunked<string, { id: unknown; user_food_id: unknown }>(ids, (batch, from, to) =>
    admin.from("food_refs").select("id,user_food_id").eq("kind", "user").in("user_food_id", batch).order("id").range(from, to));

export async function userFoodRefIds(admin: SupabaseClient, userId: string): Promise<Record<string, string>> {
  const ids = (await userFoodRows(admin, userId, "id")).map((r) => String(r.id));
  if (ids.length === 0) return {};
  return Object.fromEntries((await userRefsForIds(admin, ids))
    .filter((r): r is { id: string; user_food_id: string } => typeof r.id === "string" && typeof r.user_food_id === "string")
    .map((r) => [r.user_food_id, r.id]));
}

export async function foodsFor(admin: SupabaseClient, userId: string): Promise<Record<string, Food>> {
  const cols = "id,name,per_100g,created_at,deleted_at";
  const foods = await withPerUnitFallback(() => userFoodRows(admin, userId, `${cols},unit,per_unit`), () => userFoodRows(admin, userId, cols));
  const ids = foods.map((r) => String(r.id));
  if (ids.length === 0) return {};
  const refs = await userRefsForIds(admin, ids);
  const prefs = await fetchAllChunked<string, Record<string, unknown>>(refs.map((r) => String(r.id)),
    (batch, from, to) => admin.from("user_food_prefs").select("food_ref_id,status,role,no_cook,note,updated_at")
      .eq("user_id", userId).in("food_ref_id", batch).order("food_ref_id").range(from, to));
  return foodsFromSyncRows(foods.map((r) => ({ ...r, updated_at: r.created_at })), prefs, refs);
}

export const serverStoreFor = async (admin: SupabaseClient, userId: string, date: string): Promise<Store> =>
  (await readServerDay(admin, userId, date)).store;

export async function readServerDay(admin: SupabaseClient, userId: string, date: string): Promise<ServerDay> {
  const [userSettings, targets, plan, foods, ruleReview] = await Promise.all([
    admin.from("user_settings").select("*").eq("user_id", userId).maybeSingle(),
    activeTargets(admin, userId, date),
    admin.from("plan_days").select("rev, day_type_override, floor_day, swaps, slot_notes, item_overrides, eaten_slots")
      .eq("user_id", userId).eq("local_date", date).maybeSingle(),
    foodsFor(admin, userId), getRuleReviewStatus(admin, userId),
  ]);
  const parsed = planDayProjectionSchema.safeParse(plan.data ?? {});
  const day: StoredDay = parsed.success ? { date, ...planDayFields(parsed.data) } : { date };
  const norm = (userSettings.data ?? {}) as UserSettingsProfileRow & { training_kcal?: number | null; rest_kcal?: number | null; protein_g?: number | null };
  const baseSettings = {
    ...defaultSettings(), ...settingsProfileFromRow(norm), ...scheduleFieldsFromRow(userSettings.data),
    trainingKcal: norm.training_kcal ?? null, restKcal: norm.rest_kcal ?? null,
    proteinG: norm.protein_g ?? null, ruleReviewReady: !ruleReview.required,
  };
  const revOf = (row: unknown) => { const r = (row as { rev?: unknown } | null)?.rev; return typeof r === "number" ? r : null; };
  return {
    store: { version: 1, firstOpenedAt: new Date(`${date}T00:00:00.000Z`).toISOString(),
      settings: targets?.revision ? settingsWithTargetRevision(baseSettings, targets.revision, date) : baseSettings,
      days: { [date]: day }, foods },
    planRev: revOf(plan.data), settingsRev: revOf(userSettings.data), targetRev: targets?.revision?.revision ?? null,
    error: userSettings.error ?? plan.error ?? null, planUnreadable: !parsed.success,
  };
}

const round = (m: Macros): Macros => ({ kcal: Math.round(m.kcal), protein: Math.round(m.protein), carbs: Math.round(m.carbs), fat: Math.round(m.fat) });
const n0 = (v: number) => String(Math.round(v));
const n1 = (v: number) => String(Math.round(v * 10) / 10);
const macroLine = (m: Macros, kcalUnknown = false) => `${kcalUnknown ? "?" : n0(m.kcal)} kcal ${n1(m.protein)}P ${n1(m.carbs)}C ${n1(m.fat)}F`;
const foodLine = (name: string, m: Macros, kcalUnknown = false) => `${name} - ${macroLine(m, kcalUnknown)}`;
const unmeasured = (item: LoggedItem) => Object.keys(item.snapshot ?? {}).length === 0;
const NUTRITION_UNKNOWN = "nutrition unknown";

function itemLine(item: LoggedItem): string {
  const name = `${item.grams === null ? amountLabel(item) : `${n0(item.grams)} g`} ${item.name}`;
  return unmeasured(item) ? `${name} - ${NUTRITION_UNKNOWN}`
    : foodLine(name, item.macros, Object.keys(item.snapshot ?? {}).length > 0 && itemKcal(item.snapshot) === null);
}

function entryLine(extra: LoggedFood): string {
  const items = extra.items ?? [];
  if (items.length > 0 && items.every(unmeasured)) return NUTRITION_UNKNOWN;
  if (items.length === 0) return macroLine(entryMacros(extra));
  const energies = items.map((item) => itemKcal(item.snapshot));
  const unknown = energies.filter((kcal) => kcal === null).length;
  const known = energies.reduce<number>((sum, kcal) => sum + (kcal ?? 0), 0);
  const line = macroLine({ ...entryMacros(extra), kcal: known }, unknown === items.length);
  return unknown === 0 || unknown === items.length ? line : `${line} + ${unknown} unknown`;
}

export function toDayContext(day: ResolvedDay, tz: string, logged: LoggedEntry[]): DayContext {
  const slots: ContextSlot[] = day.slots.map((slot) => ({
    slot: slot.slot, label: slot.label, title: slot.meal?.name ?? "No meal planned", time: slot.time,
    state: slot.meal === null ? "empty" : slot.eaten ? "eaten" : "pending",
    items: slot.components.map((c) => foodLine(`${c.qty} ${c.unit} ${c.name}`, c.macros)),
    macros: macroLine(slot.macros), totals: round(slot.macros),
    prepAllowed: slot.ruleMark === null && !slot.componentRuleMarks?.some(Boolean),
    ...(slot.note ? { note: slot.note } : {}),
  }));
  const slotOf = new Map(logged.map(({ entry, slot }) => [entry.id, slot]));
  const entries: ContextEntry[] = day.extras.map((extra) => {
    const line = entryLine(extra);
    return {
      entryId: extra.id, at: clockIn(extra.at, tz), slot: slotOf.get(extra.id) ?? "extra",
      name: extra.name, items: (extra.items ?? []).map(itemLine), macros: line,
      ...(extra.note ? { note: extra.note } : {}), ...(extra.flags?.length ? { flags: extra.flags } : {}),
      ...(extra.nutritionPartial ? { partial: true as const,
        macros: line === NUTRITION_UNKNOWN ? line : `at least ${line} (a recipe whose nutrition is partly measured or could not be checked)` } : {}),
    };
  });
  const remaining = day.targets ? round(remainingPool(day.targets, day.consumed)) : null;
  const consumedPartial = dayHasPartialNutrition(day);
  const b = consumedPartial ? "at most " : "";
  return {
    date: day.date, dayType: day.dayType, targets: day.targets ? round(day.targets) : null,
    slots, entries, consumed: round(day.consumed), remaining, consumedPartial,
    stillToEat: remaining
      ? `${b}${n0(remaining.kcal)} kcal left, ${b}${n0(remaining.protein)} g protein, ${b}${n0(remaining.carbs)} g carbs, ${b}${n0(remaining.fat)} g fat`
        + (consumedPartial ? " (some of what was eaten is only partly measured)" : "")
      : "Targets are not set. Ask the user to finish the profile.",
  };
}

export async function buildDayContext(
  admin: SupabaseClient, userId: string, date: string, tz: string, planningSlot?: string,
): Promise<DayContext> {
  let unchecked = false;
  const [store, logged] = await Promise.all([
    serverStoreFor(admin, userId, date), loggedEntries(admin, userId, date, () => { unchecked = true; }),
  ]);
  const withEntries: Store = { ...store, days: { ...store.days, [date]: { ...(store.days[date] ?? { date }), extras: logged.map(({ entry }) => entry) } } };
  const day = resolveDay(withEntries, date);
  const overrides = withEntries.days[date]?.itemOverrides;
  const read = toDayContext(day, tz, logged);
  const judged: DayContext = { ...read, slots: read.slots.map((slot) => slot.state === "empty" && isSkipped(overrides?.[slot.slot])
    ? { ...slot, title: "Skipped", skipped: true } : slot) };
  const context: DayContext = unchecked ? { ...judged, nutritionUnchecked: true } : judged;
  const named = planningSlot ? day.slots.find((slot) => slot.slot === planningSlot && !slot.eaten) : undefined;
  const planningTarget = named ? planningSlotTarget(withEntries, date, day.dayType, named.slot) : undefined;
  return planningTarget ? { ...context, planningTarget } : context;
}

export const RULE_MARK = "Today marks this meal: a food in it is not cleared by their food rules.";
/** Puts the plates that only the person's phone has into the server's day: a meal the app picked, or a planned recipe. What was eaten or
 *  skipped stays as the server holds it, and so does a saved meal, which another device can have changed since. */
export function withShownDay(day: DayContext, shown: ShownDay | undefined): DayContext {
  if (shown?.date !== day.date) return day;
  const plates = new Map<SlotId, ShownDay["slots"][number]>(shown.slots.map((plate) => [plate.slot, plate]));
  return { ...day, slots: day.slots.map((slot) => {
    const plate = plates.get(slot.slot);
    if (!plate || slot.state === "eaten" || slot.skipped || (slot.state === "pending" && !plate.recipe)) return slot;
    const totals = unpacked(plate.macros);
    return { ...slot, title: plate.title, state: "pending", macros: macroLine(totals), totals: round(totals),
      items: [...plate.items.map((item) => foodLine(`${item.qty} ${item.unit} ${item.name}`, unpacked(item.macros))),
        ...(plate.more ? [`and ${plate.more} more, not listed here`] : [])],
      prepAllowed: plate.clear, from_phone: true as const, ...(plate.clear ? {} : { rule_mark: RULE_MARK }) };
  }) };
}
/** The meals the app picks are built on the phone. An open slot that its copy does not fill is unknown, not unplanned (prompt rule 11). */
export const UNSEEN_PLATES = "The app picks the meals of the slots with no meal here on the phone, and this copy does not have them.";
export const unseenPlates = (day: DayContext): boolean => day.slots.some((slot) => slot.state === "empty" && !slot.skipped);

export type AccountClock = { now: string; tz: string; date: string; shown?: ShownDay; training?: TrainingPlan };
export function accountClock(req: CoachTurnRequest, nowMs: number): AccountClock {
  const { shownDay, trainingPlan } = req;
  return { ...clockOf(req, nowMs), ...(shownDay ? { shown: shownDay } : {}), ...(trainingPlan ? { training: trainingPlan } : {}) };
}
function clockOf(req: CoachTurnRequest, nowMs: number): AccountClock {
  const tz = req.tz ?? DEFAULT_TZ;
  const at = req.now ? new Date(req.now) : new Date(nowMs);
  const instant = Number.isNaN(at.getTime()) ? new Date(nowMs) : at;
  const viewed = scopeDate(req.scope);
  try { return { now: instant.toISOString(), tz, date: viewed ?? localDateIn(tz, instant) }; }
  catch { return { now: instant.toISOString(), tz: DEFAULT_TZ, date: viewed ?? localDateIn(DEFAULT_TZ, instant) }; }
}
