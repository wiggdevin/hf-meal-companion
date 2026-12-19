/** Save a meal card's plate as a saved meal and mirror cleared foods to Eats (`favorite_meal_marks:<id>`). */
import { assertCurrent, currentAccountOrNull, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { nextSort } from "@/lib/favorites";
import { favoritesTx } from "@/lib/favorites-tx";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { dbFood } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { adoptUserFood, bundledFoodUserId, per100gFromBundled } from "@/lib/foods/adopt-client";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { normalizeFoodName } from "@/lib/foods/normalize";
import {
  foodRefsFor, membershipSeen, readFoodMembership, readPrefRefCache,
  repairFoodMembershipCache, reserveFoodMembershipIntent, setFoodMembership, setFoodMembershipGuarded,
} from "@/lib/foods/prefs-client";
import { componentRuleMark, currentEligibleView, openWorldOf } from "@/lib/foods/rule-marks";
import { SYNCED_EVENT, foodRulesEpoch } from "@/lib/foods/rules-epoch";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { uuidV5 } from "@/lib/foods/uuid5";
import { cachedFoodRef, rememberFoodRef, resolveFoodRef } from "@/lib/log-client";
import { parseFoodKey } from "@/lib/meals/food-key";
import { loadStore, setFoodStatus } from "@/lib/store";
import { META_STORE, getMeta, getRow, openAccountDb } from "@/lib/sync/idb";
import type { FoodComponent, Settings, SlotId } from "@/lib/types";
export type FavoriteMealSource = { date: string; slotId: SlotId; mealId: string | null };
export type FavoriteMealInput = { name: string; components: FoodComponent[]; source: FavoriteMealSource };
export type FavoriteMealFailure = { ok: false; reason: "offline" | "retry" | "refused"; message: string };
export type SaveFavoriteMealOutcome = { ok: true; id: string; newlyFavored: string[]; skipped: string[] } | FavoriteMealFailure;
export type FavoriteMealOutcome = { ok: true; id: string } | FavoriteMealFailure;
export type UndoFavoriteMealOutcome = { ok: true; id: string; cleared: string[]; kept: string[] } | FavoriteMealFailure;
export type FavorVerdict = "allowed" | "avoid" | "blocked" | "unverified";
export type FavorJudge = (food: { name: string }, nameNorm: string) => FavorVerdict;
export type FavoriteMealRefs = {
  account: (food: Food, h: AccountHandle, online: boolean) => Promise<string | null>;
  catalog: (catalogFoodId: number, h: AccountHandle, online: boolean) => Promise<string | null>;
  bundled: (bundledId: string, h: AccountHandle, online: boolean) => Promise<string | null>;
};
export type SaveFavoriteMealOptions = {
  account?: AccountHandle | null; foods?: Record<string, Food>; online?: boolean;
  refs?: Partial<FavoriteMealRefs>; eligible?: ReadonlySet<string>; judge?: FavorJudge;
};
export const FAVORITE_MEAL_SOURCES_KEY = "favorite_meal_sources";
export const FAVORITE_MEAL_MARKS_PREFIX = "favorite_meal_marks:";
type SourceIndex = Record<string, { savedMealId: string; savedAt: string }>;
type PendingMark = { name: string; nameNorm: string };
type DoneMark = { nameNorm: string; rev: number; localId?: string; undone?: true };
type MarkRecord = { pending: PendingMark[]; done: DoneMark[]; skipped: string[] };
type Target = { kind: "account"; food: Food } | { kind: "bundled"; food: Food; bundledId: string } | { kind: "catalog"; food: Food | null; catalogFoodId: number };
const NAMESPACE = "5d7c2f1e-8a4b-4c3d-9e6f-1b2a3c4d5e6f", SAVED_PREFIX = "saved:", NAME_MAX = 120, ITEMS_MAX = 30;
const OFFLINE = "You're offline. Save this meal when you're back online.";
const RETRY = "Couldn't save this meal. Try again.";
const accountFor = (opts: { account?: AccountHandle | null }) => opts.account === undefined ? currentAccountOrNull() : opts.account;
const refused = (message: string): FavoriteMealFailure => ({ ok: false, reason: "refused", message });
const marksKey = (mealId: string) => `${FAVORITE_MEAL_MARKS_PREFIX}${mealId}`;
const mealKey = (h: AccountHandle, mealId: string) => `${h.userId}|${mealId}`;
const isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;
const liveRow = (row: Record<string, unknown> | undefined) => Boolean(row && !row.deleted_at);
const isMealLive = async (h: AccountHandle, mealId: string) => liveRow((await getRow(h, "favorites_meals", mealId)) as Record<string, unknown> | undefined);
const announce = () => globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
const round1 = (n: number) => Math.round(n * 10) / 10;
export const favoriteMealSourceKey = (source: FavoriteMealSource): string => `${source.date}|${source.slotId}|${source.mealId ?? "-"}`;
async function updateMeta<T>(h: AccountHandle, key: string, fn: (current: T | undefined) => T | undefined): Promise<T | undefined> {
  const tx = (await openAccountDb(h)).transaction(META_STORE, "readwrite");
  const store = tx.objectStore(META_STORE);
  const next = fn((await store.get(key)) as T | undefined);
  assertCurrent(h);
  if (next === undefined) await store.delete(key); else await store.put(next, key);
  await tx.done;
  return next;
}
const defaultRefs: FavoriteMealRefs = {
  account: async (food, h, online) => online
    ? (await foodRefsFor(food, h))?.userRefId ?? null : readPrefRefCache(h.userId)[food.id]?.userRefId ?? null,
  catalog: async (id, h, online) => online ? resolveFoodRef(id, undefined, h) : cachedFoodRef(`catalog:${id}`, h),
  bundled: async (bundledId, h, online) => {
    const source = dbFood(bundledId);
    if (!source) return null;
    const id = await bundledFoodUserId(source.id, h.userId);
    const key = `user-food:${id}`;
    const cached = cachedFoodRef(key, h);
    if (cached || !online) return cached;
    const ref = await adoptUserFood({ id, name: source.name, per100g: per100gFromBundled(source) }, { account: h });
    if (ref) rememberFoodRef(key, ref, h);
    return ref;
  },
};
function targetOf(component: FoodComponent, foods: Record<string, Food>): Target | null {
  const parsed = component.foodKeyInvalid ? null : parseFoodKey(component.foodKey);
  if (parsed?.kind === "catalog") {
    const key = `catalog:${parsed.catalogFoodId}`;
    const food = foods[key] ?? Object.values(foods).find((f) => f.catalogFoodId === parsed.catalogFoodId) ?? null;
    return food && food.id !== key ? { kind: "account", food } : { kind: "catalog", food, catalogFoodId: parsed.catalogFoodId };
  }
  if (parsed?.kind === "food") {
    if (foods[parsed.id]) return { kind: "account", food: foods[parsed.id] };
    return foods[`universe:${parsed.id}`] ? { kind: "bundled", food: foods[`universe:${parsed.id}`], bundledId: parsed.id } : null;
  }
  if (component.foodKey !== undefined || component.foodKeyInvalid) return null;
  const want = nameKey(component.name);
  const named = Object.values(foods).filter((f) => nameKey(f.name) === want);
  if (named.length !== 1) return null;
  const [food] = named;
  const universe = /^universe:(.+)$/.exec(food.id);
  if (universe) return { kind: "bundled", food, bundledId: universe[1] };
  const catalog = /^catalog:(\d+)$/.exec(food.id);
  return catalog ? { kind: "catalog", food, catalogFoodId: Number(catalog[1]) } : { kind: "account", food };
}
function gramsOf(component: FoodComponent, food: Food | null): number | null {
  if (!Number.isFinite(component.qty) || component.qty <= 0) return null;
  if (component.unit === "g") return round1(component.qty);
  if (!food || food.unit !== component.unit) return null;
  const unitGrams = accountUnitGrams(food);
  const grams = unitGrams !== null && unitGrams > 0 ? round1(component.qty * unitGrams) : 0;
  return grams > 0 ? grams : null;
}
async function itemsFor(
  components: FoodComponent[], foods: Record<string, Food>, h: AccountHandle, refs: FavoriteMealRefs, online: boolean,
): Promise<{ seq: number; food_ref_id: string; grams: number }[] | FavoriteMealFailure> {
  const targets = components.map((c) => targetOf(c, foods));
  const grams = components.map((c, i) => (targets[i] ? gramsOf(c, targets[i]!.food) : null));
  if (targets.some((t) => t === null) || grams.some((g) => g === null)) {
    return refused("This meal has a food that can't be saved yet. Edit it, then try again.");
  }
  const resolved = await Promise.all((targets as Target[]).map(async (t) => {
    try {
      return t.kind === "account" ? await refs.account(t.food, h, online)
        : t.kind === "bundled" ? await refs.bundled(t.bundledId, h, online) : await refs.catalog(t.catalogFoodId, h, online);
    } catch (e) { rethrowAccountChanged(e); return null; }
  }));
  if (resolved.some((r) => !r)) return online ? { ok: false, reason: "retry", message: RETRY } : { ok: false, reason: "offline", message: OFFLINE };
  return resolved.map((ref, i) => ({ seq: i + 1, food_ref_id: ref as string, grams: grams[i] as number }));
}
export function defaultFavorJudge(
  h: AccountHandle, foods: Record<string, Food>, settings: Pick<Settings, "dietPrefs">, eligible: ReadonlySet<string> | undefined,
): FavorJudge {
  const view = currentEligibleView(foods, settings, eligible);
  const admitted = Object.values(openWorldOf(eligible)?.foods ?? {});
  return (food, nameNorm) => {
    if (readFoodMembership(h.userId, nameNorm)?.status === "avoid") return "avoid";
    if (Object.values(foods).some((f) => f.status === "avoid" && normalizeFoodName(f.name) === nameNorm)) return "avoid";
    return !view ? "unverified" : componentRuleMark(food, foods, view, admitted) === null ? "allowed" : "blocked";
  };
}
const alreadyFavored = (h: AccountHandle, foods: Record<string, Food>, nameNorm: string): boolean => {
  const mark = readFoodMembership(h.userId, nameNorm);
  return mark ? mark.status === "eats" : Object.values(foods).some((f) => f.status === "eats" && normalizeFoodName(f.name) === nameNorm);
};
const dropPending = (h: AccountHandle, mealId: string, nameNorm: string, skipped: boolean) =>
  updateMeta<MarkRecord>(h, marksKey(mealId), (c) => c && {
    ...c, pending: c.pending.filter((p) => p.nameNorm !== nameNorm),
    skipped: skipped && !c.skipped.includes(nameNorm) ? [...c.skipped, nameNorm] : c.skipped,
  });
const runs = new Map<string, Promise<unknown>>();
const removing = new Set<string>();
const inFlight = new Map<string, Promise<SaveFavoriteMealOutcome>>();
function runMarks(h: AccountHandle, mealId: string, judge: FavorJudge): Promise<{ newlyFavored: string[]; skipped: string[] }> {
  const key = mealKey(h, mealId);
  const run = (runs.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => markPending(h, mealId, judge));
  const tracked = run.finally(() => { if (runs.get(key) === tracked) runs.delete(key); });
  runs.set(key, tracked);
  return run;
}
/** Atomically guard meal liveness, pending mark, rules epoch, and prior revision when writing Eats. */
async function writeMark(
  h: AccountHandle, mealId: string, mark: PendingMark, local: Food | undefined, verdictEpoch: number, seenRev: number | null,
): Promise<boolean> {
  const key = marksKey(mealId);
  return (await setFoodMembershipGuarded(mark.name, "eats", {
    seenRev, entity: "favorites_meals", rowKeys: [mealId], metaKeys: [key],
    check: ({ rows: [row], meta: [stored] }, rev) => {
      const record = stored as MarkRecord | undefined;
      if (!liveRow(row) || removing.has(mealKey(h, mealId))) return null;
      if (!record?.pending.some((p) => p.nameNorm === mark.nameNorm) || foodRulesEpoch() !== verdictEpoch) return null;
      const done: DoneMark = { nameNorm: mark.nameNorm, rev, ...(local ? { localId: local.id } : {}) };
      return { meta: [{ key, value: {
        ...record, pending: record.pending.filter((p) => p.nameNorm !== mark.nameNorm),
        done: [...record.done.filter((d) => d.nameNorm !== mark.nameNorm), done],
      } }] };
    },
  }, { account: h })).written;
}
async function markPending(h: AccountHandle, mealId: string, judge: FavorJudge): Promise<{ newlyFavored: string[]; skipped: string[] }> {
  const record = await getMeta<MarkRecord>(h, marksKey(mealId));
  if (!record) return { newlyFavored: [], skipped: [] };
  const foods = loadStore().foods;
  const unfinished: string[] = [];
  for (const mark of record.pending) {
    if (!await isMealLive(h, mealId) || removing.has(mealKey(h, mealId))) {
      await updateMeta<MarkRecord>(h, marksKey(mealId), (c) => c && { ...c, pending: [] });
      break;
    }
    const local = Object.values(foods).find((f) => normalizeFoodName(f.name) === mark.nameNorm);
    if (alreadyFavored(h, foods, mark.nameNorm)) { await dropPending(h, mealId, mark.nameNorm, false); continue; }
    const verdictEpoch = foodRulesEpoch();
    const seenRev = membershipSeen(h, mark.nameNorm);
    const verdict = judge({ name: mark.name }, mark.nameNorm);
    if (verdict === "avoid" || verdict === "blocked") { await dropPending(h, mealId, mark.nameNorm, true); continue; }
    if (verdict === "unverified") { unfinished.push(mark.nameNorm); continue; }
    let written = false;
    try { written = await writeMark(h, mealId, mark, local, verdictEpoch, seenRev); }
    catch (e) { rethrowAccountChanged(e); }
    if (!written) {
      if (readFoodMembership(h.userId, mark.nameNorm)?.status === "avoid") await dropPending(h, mealId, mark.nameNorm, true);
      else unfinished.push(mark.nameNorm);
      continue;
    }
    if (local) setFoodStatus(local.id, "eats");
  }
  const after = (await getMeta<MarkRecord>(h, marksKey(mealId))) ?? record;
  const live = await isMealLive(h, mealId);
  return {
    newlyFavored: after.done.map((d) => d.nameNorm),
    skipped: live ? [...after.skipped, ...unfinished.filter((n) => !after.skipped.includes(n))] : after.skipped,
  };
}
export function saveFavoriteMeal(input: FavoriteMealInput, opts: SaveFavoriteMealOptions = {}): Promise<SaveFavoriteMealOutcome> {
  const h = accountFor(opts);
  if (h === null) return Promise.resolve(refused("Sign in to save meals."));
  const key = `${h.userId}|${favoriteMealSourceKey(input.source)}`;
  const running = inFlight.get(key);
  if (running) return running;
  const run = saveAs(h, input, opts).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}
function pendingFor(components: FoodComponent[]): PendingMark[] {
  const seen = new Set<string>();
  return components.flatMap((c) => {
    const nameNorm = normalizeFoodName(c.name);
    if (!nameNorm || seen.has(nameNorm)) return [];
    seen.add(nameNorm);
    return [{ name: c.name, nameNorm }];
  });
}
async function saveAs(h: AccountHandle, input: FavoriteMealInput, opts: SaveFavoriteMealOptions): Promise<SaveFavoriteMealOutcome> {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, NAME_MAX);
  if (!name) return refused("A saved meal needs a name.");
  if (!input.components.length || input.components.length > ITEMS_MAX) return refused("This meal can't be saved as it is.");
  assertCurrent(h);
  const store = loadStore();
  const judge = () => opts.judge ?? defaultFavorJudge(h, loadStore().foods, store.settings, opts.eligible);
  let existing: string | null;
  try { existing = await favoriteMealFor(input.source, h); }
  catch (e) { rethrowAccountChanged(e); return { ok: false, reason: "retry", message: RETRY }; }
  if (existing) return finish(h, existing, judge());
  const items = await itemsFor(input.components, opts.foods ?? { ...openWorldOf(opts.eligible)?.foods, ...store.foods },
    h, { ...defaultRefs, ...opts.refs }, opts.online ?? isOnline());
  if (!Array.isArray(items)) return items;
  const id = crypto.randomUUID(), sourceKey = favoriteMealSourceKey(input.source), nowMs = Date.now(), now = new Date(nowMs).toISOString();
  const opId = await uuidV5(NAMESPACE, `favorite-meal:create:${h.userId}:${id}`);
  let saved: string;
  try {
    saved = await favoritesTx(h, "favorites_meals", async (tx) => {
      const index = (await tx.getMeta<SourceIndex>(FAVORITE_MEAL_SOURCES_KEY)) ?? {};
      const prior = index[sourceKey]?.savedMealId;
      if (prior && liveRow(await tx.get(prior))) return prior;
      const sort = nextSort((await tx.getAll()).map((row) => ({ sort: Number(row.sort ?? 0) })));
      await tx.put(id, { id, name, sort, rev: 1, deleted_at: null, updated_at: now, items: items.map((item) => ({ meal_id: id, ...item })) });
      await tx.enqueue({ op_id: opId, entity: "favorites_meals", entity_id: id, kind: "create", base_rev: null, payload: { id, name, sort, items }, client_ts: now });
      await tx.putMeta(FAVORITE_MEAL_SOURCES_KEY, { ...index, [sourceKey]: { savedMealId: id, savedAt: now } });
      await tx.putMeta(marksKey(id), { pending: pendingFor(input.components), done: [], skipped: [] } satisfies MarkRecord);
      return id;
    }, nowMs);
  } catch (e) { rethrowAccountChanged(e); return { ok: false, reason: "retry", message: RETRY }; }
  return finish(h, saved, judge());
}
async function finish(h: AccountHandle, id: string, judge: FavorJudge): Promise<SaveFavoriteMealOutcome> {
  let favored: { newlyFavored: string[]; skipped: string[] };
  try { favored = await runMarks(h, id, judge); }
  catch (e) {
    rethrowAccountChanged(e);
    const record = await getMeta<MarkRecord>(h, marksKey(id)).catch(() => undefined);
    favored = {
      newlyFavored: record?.done.map((d) => d.nameNorm) ?? [],
      skipped: [...(record?.skipped ?? []), ...(record?.pending.map((p) => p.nameNorm) ?? [])],
    };
  }
  announce();
  return { ok: true, id, ...favored };
}
/** Post-sync pass: repair membership caches from `done` and finish pending marks under fresh rules. */
export async function resumeFavoriteMealMarks(
  h: AccountHandle, foods: Record<string, Food>,
  loadEligible: (h: AccountHandle, foods: Record<string, Food>) => Promise<ReadonlySet<string>> = loadEligibleLocalFoodIds,
): Promise<void> {
  const keys = (await (await openAccountDb(h)).getAllKeys(META_STORE)).map(String).filter((k) => k.startsWith(FAVORITE_MEAL_MARKS_PREFIX));
  const waiting: string[] = [];
  for (const key of keys) {
    const record = await getMeta<MarkRecord>(h, key);
    for (const done of record?.done ?? []) if (!done.undone) repairFoodMembershipCache(h, done.nameNorm, { status: "eats", rev: done.rev });
    if (!record?.pending.length) continue;
    const mealId = key.slice(FAVORITE_MEAL_MARKS_PREFIX.length);
    if (await isMealLive(h, mealId)) waiting.push(mealId);
  }
  if (!waiting.length) return;
  let eligible: ReadonlySet<string> | null;
  try { eligible = await withinBudget(loadEligible(h, foods), "prefs", null); }
  catch (e) { rethrowAccountChanged(e); return; }
  if (eligible === null) return;
  const judge = defaultFavorJudge(h, foods, loadStore().settings, eligible);
  for (const mealId of waiting) await runMarks(h, mealId, judge);
  announce();
}
export async function removeFavoriteMeal(id: string, opts: { account?: AccountHandle | null } = {}): Promise<FavoriteMealOutcome> {
  const h = accountFor(opts);
  if (h === null) return refused("Sign in to change saved meals.");
  removing.add(mealKey(h, id)); // Flag synchronously before awaiting so an in-flight mark run stops.
  try {
    await favoritesTx(h, "favorites_meals", async (tx) => {
      const row = await tx.get(id);
      if (row && !row.deleted_at) {
        const now = new Date().toISOString();
        await tx.put(id, { ...row, deleted_at: now });
        await tx.enqueue({ op_id: crypto.randomUUID(), entity: "favorites_meals", entity_id: id, kind: "delete",
          base_rev: typeof row.rev === "number" ? row.rev : null, payload: {}, client_ts: now });
      }
      const index = (await tx.getMeta<SourceIndex>(FAVORITE_MEAL_SOURCES_KEY)) ?? {};
      const kept = Object.fromEntries(Object.entries(index).filter(([, v]) => v.savedMealId !== id));
      if (Object.keys(kept).length !== Object.keys(index).length) await tx.putMeta(FAVORITE_MEAL_SOURCES_KEY, kept);
      const record = await tx.getMeta<MarkRecord>(marksKey(id));
      if (record?.pending.length) await tx.putMeta(marksKey(id), { ...record, pending: [] });
    });
  } catch (e) {
    removing.delete(mealKey(h, id));
    rethrowAccountChanged(e);
    return { ok: false, reason: "retry", message: "Couldn't remove this saved meal. Try again." };
  }
  announce();
  return { ok: true, id };
}
export async function favoriteMealSlots(h: AccountHandle | null = currentAccountOrNull()): Promise<Record<string, SlotId>> {
  if (h === null) return {};
  const index = (await getMeta<SourceIndex>(h, FAVORITE_MEAL_SOURCES_KEY)) ?? {};
  const newest: Record<string, string> = {}, out: Record<string, SlotId> = {};
  for (const [key, entry] of Object.entries(index)) {
    const slot = key.split("|")[1];
    if (!slot || !entry?.savedMealId || (newest[entry.savedMealId] ?? "") > entry.savedAt) continue;
    newest[entry.savedMealId] = entry.savedAt;
    out[entry.savedMealId] = slot as SlotId;
  }
  return out;
}
export async function favoriteMealFor(source: FavoriteMealSource, h: AccountHandle | null = currentAccountOrNull()): Promise<string | null> {
  if (h === null) return null;
  const candidates: string[] = [];
  if (source.mealId?.startsWith(SAVED_PREFIX)) candidates.push(source.mealId.slice(SAVED_PREFIX.length));
  const recorded = ((await getMeta<SourceIndex>(h, FAVORITE_MEAL_SOURCES_KEY)) ?? {})[favoriteMealSourceKey(source)]?.savedMealId;
  if (recorded) candidates.push(recorded);
  for (const id of candidates) if (await isMealLive(h, id)) return id;
  return null;
}
/** Remove the meal and revert only Eats marks whose revision still matches this heart's `done` record. */
export async function undoSaveFavoriteMeal(
  id: string, newlyFavored: readonly string[], opts: { account?: AccountHandle | null } = {},
): Promise<UndoFavoriteMealOutcome> {
  const h = accountFor(opts);
  if (h === null) return refused("Sign in to change saved meals.");
  await runs.get(mealKey(h, id))?.catch(() => undefined);
  const removed = await removeFavoriteMeal(id, { account: h });
  if (!removed.ok) return removed;
  const cleared: string[] = [], kept: string[] = [];
  try {
    const record = await getMeta<MarkRecord>(h, marksKey(id));
    const foods = loadStore().foods;
    for (const name of new Set(newlyFavored.map((n) => normalizeFoodName(n)).filter(Boolean))) {
      const done = record?.done.find((d) => d.nameNorm === name);
      if (!done) { kept.push(name); continue; }
      if (done.undone) { cleared.push(name); continue; }
      if (!repairFoodMembershipCache(h, name, { status: "eats", rev: done.rev })) { kept.push(name); continue; }
      const intent = reserveFoodMembershipIntent(name, h);
      await setFoodMembership(name, null, { note: null, account: h, intent });
      assertCurrent(h);
      const after = readFoodMembership(h.userId, name);
      if (after?.status !== null || after.rev !== intent.rev) { kept.push(name); continue; }
      const local = done.localId ? foods[done.localId] : undefined;
      if (local?.status === "eats") setFoodStatus(local.id, "neutral");
      await updateMeta<MarkRecord>(h, marksKey(id), (c) => c && {
        ...c, done: c.done.map((d) => (d.nameNorm === name ? { ...d, undone: true } : d)),
      });
      cleared.push(name);
    }
  } catch (e) {
    rethrowAccountChanged(e);
    return { ok: false, reason: "retry", message: "Couldn't undo all of this. Try again." };
  }
  announce();
  return { ok: true, id, cleared, kept };
}
