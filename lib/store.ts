/** Account-scoped, SSR-safe localStorage persistence (`smc:u:<userId>:store`). */
import { ACCOUNT_KEY_PREFIX, AccountChanged, accountKey, assertCurrent, currentAccountOrNull, type AccountHandle } from "./device/account";
import { writerFenceOk } from "./device/writer-lock";
import { noteDietFlagsChanged, noteFoodStatuses } from "./foods/rules-epoch";
import { scheduleSignature } from "./plan-schedule";
import { MACRO_NUTRIENT_CODES, UNIT_LABELS, type Food, type FoodRole, type FoodStatus, type FoodUnit, type MacroKey } from "./foods";
import { starterForName } from "./foods/starter";
import { inferFoodRole } from "./foods/role";
import { accountFoodKcalPer100g } from "./catalog/account-food-nutrients";
import { macroKcal } from "./scaling";
import type { LoggedFood, LoggedItem, Settings, SlotId, Store, StoredDay } from "./types";
const STORE_NAME = "store";
const NUTRITION_KEYS = ["protein", "carbohydrate", "fat_total", "energy_kcal", "energy_kcal_calc"] as const;
export const defaultSettings = (): Settings => ({
  trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true,
  slotTimes: {}, shiftMinutes: 0, mealsPerDay: null, ruleReviewReady: false,
  changedAt: null, heightCm: null, birthYear: null, sex: null, bodyFatPct: null,
  weightKg: null, activityLevel: null, goal: null, trainingWeekdays: null,
  dietPrefs: null, onboardedAt: null, updatedAt: new Date().toISOString(),
});
export const defaultStore = (): Store => ({
  version: 1, firstOpenedAt: new Date().toISOString(), settings: defaultSettings(), days: {}, foods: {},
});
let migrated = false, persistFailed = false, frozen = false;
let cached: Store | null = null, cachedFor: string | null = null;
let onSave: (() => void) | null = null;
let onScheduleEdit: ((h: AccountHandle, settings: Settings) => void) | null = null;
/** Upgrade legacy logged meal items in place; `food_ref_id` marks migrated entries. */
export function migrateExtraItems(extras: LoggedFood[]): { extras: LoggedFood[]; changed: boolean } {
  let changed = false;
  const next = extras.map((entry) => {
    const items = entry.items;
    if (!items?.length || items.every((i) => typeof i.food_ref_id === "string" && i.food_ref_id.length > 0)) return entry;
    changed = true;
    return {
      ...entry,
      items: items.map((item, i): LoggedItem => {
        const foodId = (item as unknown as { foodId?: string }).foodId ?? item.id;
        return {
          id: item.id, seq: item.seq ?? i + 1, food_ref_id: item.food_ref_id ?? `local:${foodId}`,
          grams: item.grams, qty: item.qty, unit: item.unit ?? "portion", snapshot: item.snapshot ?? {},
          foodId, name: item.name, portionLabel: item.portionLabel, macros: item.macros,
        };
      }),
    };
  });
  return { extras: next, changed };
}
function normalizeStore(raw: unknown): Store {
  const fallback = defaultStore();
  if (typeof raw !== "object" || raw === null) return fallback;
  const partial = raw as Partial<Store>;
  const settings: Settings = { ...fallback.settings, ...(partial.settings ?? {}) };
  settings.updatedAt ??= partial.firstOpenedAt ?? fallback.firstOpenedAt;
  const days: Record<string, StoredDay> = { ...(partial.days ?? {}) };
  for (const [date, day] of Object.entries(days)) {
    if (!day.extras?.length) continue;
    const result = migrateExtraItems(day.extras);
    if (result.changed) { days[date] = { ...day, extras: result.extras }; migrated = true; }
  }
  return { version: 1, firstOpenedAt: partial.firstOpenedAt ?? fallback.firstOpenedAt, settings, days, foods: cached?.foods ?? fallback.foods };
}
export function loadStore(): Store {
  const h = currentAccountOrNull(), id = h?.userId ?? null;
  if (cachedFor !== id) { cached = null; persistFailed = false; }
  cachedFor = id;
  if (typeof window === "undefined" || h === null) { cached ??= defaultStore(); return cached; }
  if (persistFailed && cached) return cached;
  try {
    const raw = window.localStorage.getItem(accountKey(h, STORE_NAME));
    migrated = false;
    cached = raw ? normalizeStore(JSON.parse(raw)) : defaultStore();
    if (migrated) saveStore(cached);
  } catch { cached = defaultStore(); }
  return cached;
}
export const setOnSave = (listener: (() => void) | null): void => { onSave = listener; };
export const setOnScheduleEdit = (listener: ((h: AccountHandle, settings: Settings) => void) | null): void => { onScheduleEdit = listener; };
function dietFlagsSignature(settings: Settings | undefined): string {
  const flags = settings?.dietPrefs?.flags;
  return JSON.stringify(Array.isArray(flags) ? [...flags].filter((f) => typeof f === "string").sort() : []);
}
export function saveStore(store: Store, opts: { silent?: boolean } = {}): void {
  if (frozen || !writerFenceOk()) throw new AccountChanged();
  const h = currentAccountOrNull(), id = h?.userId ?? null;
  if (cachedFor !== id) { cached = null; persistFailed = false; }
  const settingsChanged = cached === null || store.settings !== cached.settings;
  if (cached !== null && settingsChanged && dietFlagsSignature(cached.settings) !== dietFlagsSignature(store.settings)) {
    noteDietFlagsChanged(id);
  }
  if (cached !== null) noteFoodStatuses(cached.foods, store.foods);
  const scheduleEdited = cached !== null && settingsChanged && !opts.silent
    && scheduleSignature(cached.settings) !== scheduleSignature(store.settings);
  const next: Store = settingsChanged && !opts.silent
    ? { ...store, settings: { ...store.settings, updatedAt: new Date().toISOString() } } : store;
  const datesChanged = cached?.days !== next.days;
  cached = next; cachedFor = id;
  if (typeof window === "undefined" || h === null) return;
  try { window.localStorage.setItem(accountKey(h, STORE_NAME), JSON.stringify(next)); persistFailed = false; }
  catch { persistFailed = true; }
  if (datesChanged) window.dispatchEvent(new (window.Event ?? Event)("jados:meals-updated"));
  if (scheduleEdited) onScheduleEdit?.(h, next.settings);
  if (!opts.silent) onSave?.();
}
export const saveStoreFor = (h: AccountHandle, store: Store, opts: { silent?: boolean } = {}): void => {
  assertCurrent(h); saveStore(store, opts);
};
const currentStore = (): Store => cached !== null && cachedFor === (currentAccountOrNull()?.userId ?? null) ? cached : loadStore();
export const getDay = (date: string): StoredDay | undefined => currentStore().days[date];
export function updateDay(date: string, patch: Partial<StoredDay>): Store {
  const store = currentStore();
  const updated: StoredDay = { ...(store.days[date] ?? { date }), ...patch, date, updatedAt: new Date().toISOString() };
  const next: Store = { ...store, days: { ...store.days, [date]: updated } };
  saveStore(next);
  return next;
}
export const addExtra = (date: string, entry: LoggedFood): Store => updateDay(date, { extras: [...(getDay(date)?.extras ?? []), entry] });
export function upsertExtra(date: string, entry: LoggedFood): Store {
  const existing = getDay(date)?.extras ?? [];
  return existing.some((e) => e.id === entry.id)
    ? updateDay(date, { extras: existing.map((e) => (e.id === entry.id ? { ...e, ...entry } : e)) }) : addExtra(date, entry);
}
export const updateExtra = (date: string, entryId: string, patch: Partial<LoggedFood>): Store =>
  updateDay(date, { extras: (getDay(date)?.extras ?? []).map((e) => (e.id === entryId ? { ...e, ...patch } : e)) });
export function setSlotNote(date: string, slot: SlotId, note: string): Store {
  const notes = { ...(getDay(date)?.notes ?? {}) };
  if (note.trim()) notes[slot] = note.trim(); else delete notes[slot];
  return updateDay(date, { notes });
}
export const removeExtra = (date: string, entryId: string): Store =>
  updateDay(date, { extras: (getDay(date)?.extras ?? []).filter((e) => e.id !== entryId) });
export const getFoods = (): Record<string, Food> => currentStore().foods;
type SyncedFoodRow = {
  id?: unknown; name?: unknown; per_100g?: unknown; unit?: unknown; per_unit?: unknown;
  catalog_food_id?: unknown; deleted_at?: unknown; note?: unknown; updated_at?: unknown;
  kind?: unknown; brand?: unknown; ingredients_text?: unknown; allergen_tags?: unknown;
};
type SyncedFoodRefRow = { id?: unknown; user_food_id?: unknown };
type SyncedFoodPrefRow = {
  food_ref_id?: unknown; status?: unknown; role?: unknown; no_cook?: unknown; note?: unknown; updated_at?: unknown;
};
const readNum = (row: Record<string, unknown>, key: string): number | null => {
  const v = row[key];
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const finiteNutrient = (row: Record<string, unknown>, key: string) => (readNum(row, key) ?? 0) / 100;
const hasNutrient = (row: Record<string, unknown>, key: string) => readNum(row, key) !== null;
const unmeasuredOf = (row: Record<string, unknown>): Pick<Food, "unmeasured"> => {
  const unmeasured = (Object.keys(MACRO_NUTRIENT_CODES) as MacroKey[]).filter((k) => !hasNutrient(row, MACRO_NUTRIENT_CODES[k]));
  return unmeasured.length ? { unmeasured } : {};
};
// Treat stored 0 kcal beside non-zero macros as legacy missing energy until backfill finishes.
function measuredKcal(row: Record<string, unknown>): number | undefined {
  const kcal = accountFoodKcalPer100g(row);
  if (kcal === null) return undefined;
  const macros = { protein: finiteNutrient(row, "protein"), carbs: finiteNutrient(row, "carbohydrate"), fat: finiteNutrient(row, "fat_total") };
  return kcal === 0 && macroKcal(macros) > 0 ? undefined : kcal;
}
function perUnitNutrition(row: SyncedFoodRow): { unit: FoodUnit; values: Record<string, unknown> } | null {
  if (typeof row.unit !== "string" || !Object.hasOwn(UNIT_LABELS, row.unit)) return null;
  if (typeof row.per_unit !== "object" || row.per_unit === null || Array.isArray(row.per_unit)) return null;
  const map = row.per_unit as Record<string, unknown>;
  return NUTRITION_KEYS.some((key) => hasNutrient(map, key)) ? { unit: row.unit as FoodUnit, values: map } : null;
}
function catalogLink(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : undefined;
  if (typeof value !== "string" || !/^\s*-?\d+\s*$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}
const hasOwnLabel = (row: SyncedFoodRow): boolean => (typeof row.kind === "string" && row.kind !== "custom")
  || Boolean(row.brand) || Boolean(row.ingredients_text) || (Array.isArray(row.allergen_tags) && row.allergen_tags.length > 0);
export function foodsFromSyncRows(
  foodRows: readonly SyncedFoodRow[], prefRows: readonly SyncedFoodPrefRow[], refRows: readonly SyncedFoodRefRow[] = [],
): Record<string, Food> {
  const prefs = new Map(prefRows.flatMap((r) => (typeof r.food_ref_id === "string" ? [[r.food_ref_id, r] as const] : [])));
  const refByFood = new Map<string, string>(refRows.flatMap((r) =>
    typeof r.id === "string" && typeof r.user_food_id === "string" ? [[r.user_food_id, r.id]] : []));
  const foods: Record<string, Food> = {};
  for (const row of foodRows) {
    if (row.deleted_at != null || typeof row.id !== "string" || typeof row.name !== "string") continue;
    const pref = prefs.get(refByFood.get(row.id) ?? "");
    const starter = starterForName(row.name);
    const status = pref?.status === "eats" || pref?.status === "avoid" ? pref.status : "neutral";
    const nutrients = typeof row.per_100g === "object" && row.per_100g !== null ? row.per_100g as Record<string, unknown> : {};
    const own = starter || NUTRITION_KEYS.some((key) => hasNutrient(nutrients, key)) ? null : perUnitNutrition(row);
    const ownPerUnit = own ? {
      protein: readNum(own.values, "protein") ?? 0, carbs: readNum(own.values, "carbohydrate") ?? 0, fat: readNum(own.values, "fat_total") ?? 0,
    } : null;
    const role: FoodRole = pref?.role === "protein" || pref?.role === "carb" || pref?.role === "fat" ? pref.role
      : starter?.role ?? inferFoodRole(row.name, ownPerUnit ?? {
        protein: finiteNutrient(nutrients, "protein"), carbs: finiteNutrient(nutrients, "carbohydrate"), fat: finiteNutrient(nutrients, "fat_total"),
      });
    const kcalPer100 = measuredKcal(nutrients), ownKcal = own ? measuredKcal(own.values) : undefined;
    const scale = starter?.grams ?? 1, link = catalogLink(row.catalog_food_id);
    const note = typeof pref?.note === "string" && pref.note ? pref.note : typeof row.note === "string" && row.note ? row.note : undefined;
    foods[row.id] = {
      id: row.id, name: row.name, role,
      ...(own && ownPerUnit ? {
        unit: own.unit, perUnit: ownPerUnit, ...(ownKcal === undefined ? {} : { kcalPerUnit: ownKcal }), ...unmeasuredOf(own.values),
      } : {
        unit: starter?.unit ?? "g",
        perUnit: {
          protein: finiteNutrient(nutrients, "protein") * scale,
          carbs: finiteNutrient(nutrients, "carbohydrate") * scale,
          fat: finiteNutrient(nutrients, "fat_total") * scale,
        },
        ...(kcalPer100 === undefined ? {} : { kcalPerUnit: (kcalPer100 / 100) * scale }),
        ...(NUTRITION_KEYS.some((key) => hasNutrient(nutrients, key)) ? unmeasuredOf(nutrients) : { nutritionUnknown: true }),
      }),
      status, noCook: pref?.no_cook === true, ...(note ? { note } : {}),
      updatedAt: typeof pref?.updated_at === "string" ? pref.updated_at : typeof row.updated_at === "string" ? row.updated_at : new Date(0).toISOString(),
      ...(link !== undefined ? { catalogFoodId: link } : {}), ...(hasOwnLabel(row) ? { ownLabel: true as const } : {}),
    };
  }
  return foods;
}
/** Preserve local nutrition only by matching id or derived `rowIds`, never by name. */
export function keepKnownNutrition(
  server: Record<string, Food>, local: Record<string, Food>, rowIds: ReadonlyMap<string, string> = new Map(),
): Record<string, Food> {
  const out: Record<string, Food> = { ...server };
  for (const [id, food] of Object.entries(server)) {
    if (!food.nutritionUnknown) continue;
    const mine = local[id] ?? local[rowIds.get(id) ?? ""];
    if (!mine || mine.nutritionUnknown) continue;
    const { nutritionUnknown: _u, kcalPerUnit: _k, unmeasured: _m, ...rest } = food;
    void _u; void _k; void _m;
    out[id] = {
      ...rest, unit: mine.unit, perUnit: mine.perUnit,
      ...(mine.kcalPerUnit === undefined ? {} : { kcalPerUnit: mine.kcalPerUnit }),
      ...(mine.unmeasured ? { unmeasured: mine.unmeasured } : {}),
    };
  }
  return out;
}
export function replaceFoodsFromSync(
  h: AccountHandle, foodRows: readonly SyncedFoodRow[], prefRows: readonly SyncedFoodPrefRow[], refRows: readonly SyncedFoodRefRow[] = [],
): void {
  assertCurrent(h);
  saveStoreFor(h, { ...currentStore(), foods: foodsFromSyncRows(foodRows, prefRows, refRows) }, { silent: true });
}
export function upsertFood(food: Food): Store {
  const store = currentStore();
  const next: Store = { ...store, foods: { ...store.foods, [food.id]: { ...food, updatedAt: new Date().toISOString() } } };
  saveStore(next);
  return next;
}
export const setFoodStatus = (id: string, status: FoodStatus, note?: string): Store => {
  const existing = currentStore().foods[id];
  return existing ? upsertFood({ ...existing, status, note: note ?? existing.note }) : currentStore();
};
export const setFoodNote = (id: string, note: string): Store => {
  const existing = currentStore().foods[id];
  return existing ? upsertFood({ ...existing, note: note.trim() || undefined }) : currentStore();
};
export const freezeStore = (): void => { frozen = true; };
export const unsavedStoreFor = (userId: string): Store | null => persistFailed && cached !== null && cachedFor === userId ? cached : null;
export function writeDepartingStore(userId: string, store: Store): boolean {
  try { window.localStorage.setItem(`${ACCOUNT_KEY_PREFIX}${userId}:${STORE_NAME}`, JSON.stringify(store)); return true; }
  catch { return false; }
}
export function resetStoreCache(): void { frozen = false; cached = null; cachedFor = null; persistFailed = false; }
export const __resetStoreCache = resetStoreCache;
