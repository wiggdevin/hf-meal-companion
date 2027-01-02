/**
 * Eats/Avoid marks → normalized-name `food_membership` outbox op (`lib/store.ts` holds the sync legacy map).
 * Keeps `user_foods` and `food_refs` aligned by normalized name; SyncBootstrap pushes queued ops.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountPerUnit, omitUnmeasured, withPerUnit, type Food, type FoodStatus } from "@/lib/foods";
import { normalizeFoodName } from "@/lib/foods/normalize";
import {FOOD_PREF_REFS_KEY, forgetUnsavedPrefRefs, MEMBERSHIP_CACHE_PREFIX, readStoredPrefRefs, writeStoredPrefRefs,
} from "@/lib/foods/pref-ref-store";
import { isMissingPerUnitColumn, withoutPerUnit } from "@/lib/foods/per-unit-columns";
import { isSameFood } from "@/lib/foods/same-food";
import { uuidV5 } from "@/lib/foods/uuid5";
import { accountFetch, accountHandle, assertCurrent, currentAccountOrNull, isCurrent, onAccountGone, rethrowAccountChanged,
  type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import { foodsFromSyncRows, loadStore, saveStoreFor } from "@/lib/store";
import { browserClient } from "@/lib/supabase/client";
import {abortQuietly, allOps, META_STORE, OUTBOX_SEQ_KEY, OUTBOX_STORE, forgetMealSnapshot, getRow, openAccountDb, outboxRow, putRow,
} from "@/lib/sync/idb";
import { announceQueued, enqueue } from "@/lib/sync/outbox";
import { foodMarkQueued, newestQueuedMarks, noteMarkAnswered } from "@/lib/sync/queued-marks";
import { latestQueued } from "@/lib/sync/row-queue";
import type { Entity, OpResult, SyncOp } from "@/lib/sync/types";
import { perUnitTo100g } from "@/lib/units";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
export { FOOD_PREF_REFS_KEY };
export const BACKFILL_PER_RUN = 20;
const LEGACY_FOOD_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
const ROW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A food pulled from the account carries its row's id; a food made on this phone has a name as its id. */
const rowIdOf = (food: Pick<Food, "id">): string | undefined => (ROW_ID.test(food.id) ? food.id : undefined);
const EATS_WARM_DEBOUNCE_MS = 2_000;
const NOTE_LIMIT_ERR = "Keep food notes under 2,000 characters.";
export const FOOD_MEMBERSHIP_SAVE_MESSAGE = "Could not save — try again";
export const FOOD_MEMBERSHIP_TRUNCATED_MESSAGE = "Marked; some duplicate catalog rows were skipped";
export type FoodPrefRefs = {
  userRefId: string; catalogRefId?: string; syncedAt: string; status: FoodStatus | null; note: string | null; nameNorm?: string;
};
export type FoodPrefRefCache = Record<string, FoodPrefRefs>;
export type FoodMembershipCacheEntry = { status: MarkStatus; note: string | null; rev: number; sentRev?: number };
export type FoodMembershipIntent = Readonly<{
  account: AccountHandle; nameNorm: string; key: string; sequence: number; rev: number; at: number;
}>;
export type SyncFoodPrefOptions = { supabase?: SupabaseClient; fetchImpl?: typeof fetch; account?: AccountHandle; userFoodId?: string };
export type SetFoodMembershipOptions = SyncFoodPrefOptions & {
  note?: string | null; now?: () => number; food?: Food; acknowledge?: boolean; intent?: FoodMembershipIntent;
};
export type FoodMembershipAcknowledgement = { updated: number; truncated: boolean };
export type MembershipGuard = {
  seenRev: number | null; entity: Entity; rowKeys: readonly string[]; metaKeys: readonly string[];
  check: (read: { rows: (Record<string, unknown> | undefined)[]; meta: unknown[] }, rev: number,
  ) => { meta: readonly { key: string; value: unknown }[] } | null;
};
export type GuardedMembershipResult = { written: true; rev: number } | { written: false };
export type ServerMembership = { name_norm: string; status: MarkStatus; note: string | null; rev: number };
export type FoodEditFields = { note: boolean; role: boolean; nutrition: boolean };
export type FoodEditResult = { saved: FoodEditFields; syncing: boolean; membership: FoodMembershipAcknowledgement | null };
export type BackfillResult = { synced: number; skipped: number };
type UserFoodRow = { id: string; catalog_food_id: number | null; rev: number };
type ResolvedRefs = { userRefId: string; catalogRefId?: string; complete: boolean };
type MarkStatus = Exclude<FoodStatus, "neutral"> | null;
export class FoodMembershipSaveError extends Error {
  readonly code = "food_ref_mint_incomplete";
  constructor(message = FOOD_MEMBERSHIP_SAVE_MESSAGE) { super(message); this.name = "FoodMembershipSaveError"; }
}
export class FoodPartialSaveError extends Error {
  constructor(readonly saved: FoodEditFields, readonly syncing: boolean) {
    super("Some changes saved. Save again to retry the rest."); this.name = "FoodPartialSaveError";
  }
}
/** Unified account-scoped state so `onAccountGone` and `resetPrefsState` share disposal. */
const prefsState = {revisions: new Map<string, number>(), intents: new Map<string, number>(), activeCalls: new Map<string, number>(),
  localWrites: new Map<string, number>(), writeSeq: 0, warmTimers: new Map<string, ReturnType<typeof setTimeout>>(),
  warmDebounceMs: EATS_WARM_DEBOUNCE_MS, inFlight: new Map<string, Promise<BackfillResult>>(),
  failedIds: new Set<string>(), owner: null as string | null,};
const isNonNegInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isMarkStatus = (v: unknown): v is MarkStatus => v === null || v === "eats" || v === "avoid";
const hintOf = (mark: { rev: number; sentRev?: number }) => mark.sentRev ?? mark.rev;
const clockKeyOf = (userId: string, nameNorm: string) => `${userId}:${nameNorm}`;
const nextRev = (cached: number | null | undefined, clock: number | undefined) => Math.max(cached ?? 0, clock ?? 0) + 1;
const raiseClock = (ck: string, rev: number) => { if ((prefsState.revisions.get(ck) ?? -1) < rev) prefsState.revisions.set(ck, rev); };
const membershipId = (userId: string, nameNorm: string) => uuidV5(LEGACY_FOOD_NAMESPACE, `food-membership:${userId}:${nameNorm}`);
const readStoredCache = () => readStoredPrefRefs() as Record<string, FoodPrefRefCache>;
const requireNameNorm = (name: string) => {
  const norm = normalizeFoodName(name);
  if (!norm) throw new TypeError("Food membership needs a name");
  return norm;
};
const noteLocalWrite = (ck: string) => { prefsState.writeSeq += 1; prefsState.localWrites.set(ck, prefsState.writeSeq); };
const deletePrefixed = (target: Map<string, unknown> | Set<string>, prefix: string, keep?: ReadonlySet<string>) => {
  for (const key of [...target.keys()]) if (key.startsWith(prefix) && !keep?.has(key)) target.delete(key);
};
const clearWarmTimer = (userId?: string) => {
  if (userId !== undefined) {
    const timer = prefsState.warmTimers.get(userId);
    if (timer) clearTimeout(timer);
    prefsState.warmTimers.delete(userId); return;
  }
  for (const timer of prefsState.warmTimers.values()) clearTimeout(timer);
  prefsState.warmTimers.clear();
};
const makeMembershipOp = (opId: string, id: string, nameNorm: string, status: MarkStatus, note: string | null, rev: number, at: number,
): SyncOp => ({op_id: opId, entity: "food_membership", entity_id: id, kind: "update", base_rev: null,
  payload: { id, name_norm: nameNorm, status, note, rev }, client_ts: new Date(at).toISOString(),});
const isLocalNewerOrBusy = (h: AccountHandle, nameNorm: string, mark: number) => {
  const ck = clockKeyOf(h.userId, nameNorm);
  return (prefsState.localWrites.get(ck) ?? 0) > mark || (prefsState.activeCalls.get(`${h.epoch}:${ck}`) ?? 0) > 0;
};
const foodNoteError = (error: unknown) => new Error(typeof error === "object" && error !== null && "code" in error && error.code === "40001"
    ? "This note changed on another device. Reload and try again." : "Could not save this note. Check your connection and try again.", { cause: error });
const trimOrNull = (s: string | null | undefined) => s?.trim() || null;
const USER_FOOD_COLS = "id,catalog_food_id,rev";
const normStatus = (food: Food) => (food.status === "neutral" ? null : food.status);
const readPrefRow = async (h: AccountHandle, supabase: SupabaseClient, cols: string, refId: string) =>
  (await withAccount(h, (owner) => supabase.from("user_food_prefs").select(cols).eq("user_id", owner)
    .eq("food_ref_id", refId).maybeSingle())) as { data: Record<string, unknown> | null; error: unknown };
onAccountGone((h: AccountHandle) => {
  forgetUnsavedPrefRefs();
  clearWarmTimer(h.userId);
  const epochPrefix = `${h.epoch}:`;
  const active = new Set<string>();
  for (const [k, count] of prefsState.activeCalls) if (count > 0 && k.startsWith(epochPrefix)) active.add(k.slice(epochPrefix.length));
  deletePrefixed(prefsState.intents, epochPrefix);
  deletePrefixed(prefsState.activeCalls, epochPrefix);
  // Keep monotonic clocks only for keys with an in-flight op; dispose all idle account state.
  const userPrefix = `${h.userId}:`;
  deletePrefixed(prefsState.revisions, userPrefix, active);
  deletePrefixed(prefsState.localWrites, userPrefix, active);
  deletePrefixed(prefsState.failedIds, userPrefix);
  if (prefsState.owner === h.userId) prefsState.owner = null;
  prefsState.inFlight.delete(h.userId);
});
export function __resetFoodMembershipState(): void {
  forgetUnsavedPrefRefs();
  for (const m of [prefsState.revisions, prefsState.intents, prefsState.activeCalls, prefsState.localWrites]) m.clear();
}
export function __setEatsFacetWarmDebounceMsForTests(ms: number = EATS_WARM_DEBOUNCE_MS): void { prefsState.warmDebounceMs = ms; }
export function __resetEatsFacetWarmTimers(): void { clearWarmTimer(); prefsState.warmDebounceMs = EATS_WARM_DEBOUNCE_MS; }
export function __resetBackfillState(): void { prefsState.inFlight.clear(); prefsState.failedIds.clear(); prefsState.owner = null; }
export function resetPrefsState(): void { __resetFoodMembershipState(); __resetBackfillState(); __resetEatsFacetWarmTimers(); }
export const __backfillFailures = (): string[] => [...prefsState.failedIds].sort();
export const foodMembershipWriteMark = (): number => prefsState.writeSeq;
export async function currentPrefStatus(refId: string, h: AccountHandle = accountHandle(),
): Promise<{ status: Exclude<FoodStatus, "neutral">; note: string | null; role?: Food["role"]; noCook?: boolean } | null> {
  try {
    const m = (await getRow(h, "user_food_prefs", refId)) as
      { status?: unknown; note?: unknown; role?: unknown; no_cook?: unknown; deleted_at?: unknown } | undefined;
    if (!m || m.deleted_at || (m.status !== "eats" && m.status !== "avoid")) return null;
    const role = m.role === "protein" || m.role === "carb" || m.role === "fat" ? m.role : undefined;
    return {status: m.status, note: typeof m.note === "string" ? m.note : null,
      ...(role ? { role } : {}), ...(typeof m.no_cook === "boolean" ? { noCook: m.no_cook } : {}),};
  } catch (e) { rethrowAccountChanged(e); return null; }
}
export function reserveFoodMembershipIntent(name: string, account: AccountHandle = accountHandle(), now: number = Date.now(),
): FoodMembershipIntent {assertCurrent(account);
  const nameNorm = requireNameNorm(name);
  const ck = clockKeyOf(account.userId, nameNorm);
  const key = `${account.epoch}:${ck}`;
  const rev = nextRev(readFoodMembership(account.userId, nameNorm)?.rev, prefsState.revisions.get(ck));
  prefsState.revisions.set(ck, rev);
  noteLocalWrite(ck);
  const sequence = (prefsState.intents.get(key) ?? 0) + 1;
  prefsState.intents.set(key, sequence);
  return { account, nameNorm, key, sequence, rev, at: Math.max(0, Math.floor(now)) };
}
export const isLatestFoodMembershipIntent = (intent: FoodMembershipIntent): boolean =>
  isCurrent(intent.account) && prefsState.intents.get(intent.key) === intent.sequence;
export async function readServerMembershipRev(h: AccountHandle, name: string, supabase: SupabaseClient = browserClient(),
): Promise<number | null> {
  try {
    const { data, error } = await withAccount(h, (owner) => supabase.from("food_membership_revisions").select("rev")
      .eq("user_id", owner).eq("name_norm", normalizeFoodName(name)).maybeSingle());
    const rev = Number((data as { rev?: unknown } | null)?.rev);
    return error || !data || !isNonNegInt(rev) ? null : rev;
  } catch (e) { rethrowAccountChanged(e); return null; }
}
export function raiseFoodMembershipIntent(intent: FoodMembershipIntent, serverRev: number | null): FoodMembershipIntent {
  if (serverRev === null || serverRev < intent.rev || !isLatestFoodMembershipIntent(intent)) return intent;
  const rev = serverRev + 1;
  raiseClock(intent.key.slice(intent.key.indexOf(":") + 1), rev);
  return { ...intent, rev };
}
function scheduleEatsFacetWarm(h: AccountHandle, fetchImpl?: typeof fetch): void {
  if (!isCurrent(h)) return;
  clearWarmTimer(h.userId);
  const timer = setTimeout(() => {
    prefsState.warmTimers.delete(h.userId);
    if (isCurrent(h)) void accountFetch(h, "/api/foods/facets/warm", { method: "POST" }, { budget: "prefs", fetchImpl }).catch(() => {});
  }, prefsState.warmDebounceMs);
  (timer as unknown as { unref?: () => void }).unref?.();
  prefsState.warmTimers.set(h.userId, timer);
}
export function readPrefRefCache(userId: string): FoodPrefRefCache {
  const entry = readStoredCache()[userId];
  if (typeof entry !== "object" || entry === null) return {};
  const cache = Object.fromEntries(Object.entries(entry).filter(([k, v]) => v && !k.startsWith(MEMBERSHIP_CACHE_PREFIX))) as FoodPrefRefCache;
  // Two account foods never share a ref. An earlier version matched one of them by name, so neither is trusted.
  const byRef = new Map<string, string>();
  for (const id of Object.keys(cache).filter((k) => ROW_ID.test(k))) {
    const [ref, other] = [cache[id].userRefId, byRef.get(cache[id].userRefId)];
    if (other !== undefined) { delete cache[id]; delete cache[other]; } else byRef.set(ref, id);
  }
  return cache;
}
/** Forget each stored ref that belongs to another food of the account; the next backfill looks it up by id. */
export function forgetMismatchedRefs(h: AccountHandle, refs: readonly { id: string; user_food_id: string }[]): void {
  assertCurrent(h);
  const owner = new Map(refs.map((ref) => [ref.id, ref.user_food_id]));
  const wrong = Object.entries((readStoredCache()[h.userId] ?? {}) as FoodPrefRefCache).filter(([id, cached]) =>
    ROW_ID.test(id) && (owner.get(cached?.userRefId) ?? id) !== id);
  if (wrong.length > 0) writeStoredPrefRefs(h.userId, Object.fromEntries(wrong.map(([id]) => [id, undefined])));
}
export function readFoodMembership(userId: string, name: string): FoodMembershipCacheEntry | undefined {
  const value = readStoredCache()[userId]?.[`${MEMBERSHIP_CACHE_PREFIX}${normalizeFoodName(name)}`] as unknown;
  if (typeof value !== "object" || value === null) return undefined;
  const row = value as Partial<FoodMembershipCacheEntry>;
  if (!isMarkStatus(row.status) || !isNonNegInt(row.rev)) return undefined;
  return {status: row.status, note: typeof row.note === "string" ? row.note : null, rev: row.rev,
    ...(typeof row.sentRev === "number" && Number.isSafeInteger(row.sentRev) ? { sentRev: row.sentRev } : {}),};
}
function rememberMembership(userId: string, nameNorm: string, membership: FoodMembershipCacheEntry, force = false): void {
  const key = `${MEMBERSHIP_CACHE_PREFIX}${nameNorm}`;
  const account = (readStoredCache()[userId] ?? {}) as Record<string, unknown>;
  const current = account[key] as Partial<FoodMembershipCacheEntry> | undefined;
  if (!force && typeof current?.rev === "number" && current.rev > membership.rev) return;
  const entries: Record<string, unknown> = { [key]: membership };
  for (const [id, value] of Object.entries(account)) {
    if (id.startsWith(MEMBERSHIP_CACHE_PREFIX) || typeof value !== "object" || value === null) continue;
    const refs = value as FoodPrefRefs;
    if (refs.nameNorm === nameNorm) {
      entries[id] = { ...refs, status: membership.status, note: membership.note, syncedAt: new Date().toISOString() };
    }
  }
  writeStoredPrefRefs(userId, entries);
}
const holdQueuedMark = (userId: string, nameNorm: string, m: Omit<FoodMembershipCacheEntry, "sentRev">) => {
  const known = readFoodMembership(userId, nameNorm)?.rev ?? -1;
  rememberMembership(userId, nameNorm, known > m.rev ? { ...m, rev: known, sentRev: m.rev } : m, true);
};
export async function restoreQueuedMemberships(h: AccountHandle): Promise<number> {
  const writeMark = prefsState.writeSeq;
  const queued = newestQueuedMarks(await allOps(h));
  if (!isCurrent(h)) return 0;
  let restored = 0;
  for (const [nameNorm, mark] of queued) {
    if (isLocalNewerOrBusy(h, nameNorm, writeMark)) continue;
    const held = readFoodMembership(h.userId, nameNorm);
    if (held && held.status === mark.status && held.note === mark.note && held.rev >= mark.rev) continue;
    holdQueuedMark(h.userId, nameNorm, mark); restored += 1;
  }
  return restored;
}
export async function setFoodMembership(name: string, status: MarkStatus, opts: SetFoodMembershipOptions = {},
): Promise<FoodMembershipAcknowledgement | null> {
  const nameNorm = requireNameNorm(name);
  const h = opts.account ?? accountHandle();
  assertCurrent(h);
  const reserved = opts.intent ?? reserveFoodMembershipIntent(nameNorm, h, (opts.now ?? Date.now)());
  if (reserved.account.userId !== h.userId || reserved.account.epoch !== h.epoch || reserved.nameNorm !== nameNorm) {
    throw new TypeError("Food membership intent does not match");
  }
  if (!isLatestFoodMembershipIntent(reserved)) return null;
  const active = prefsState.activeCalls.get(reserved.key) ?? 0;
  prefsState.activeCalls.set(reserved.key, active + 1);
  try {
    return await commitFoodMembership(nameNorm, status, opts, h, reserved, active > 0);
  } finally { const current = prefsState.activeCalls.get(reserved.key);
    if (current && current > 1) prefsState.activeCalls.set(reserved.key, current - 1);
    else prefsState.activeCalls.delete(reserved.key);
  }
}
const cacheFoodRefs = (
  userId: string, foodId: string, refs: ResolvedRefs, status: MarkStatus, note: string | null, nameNorm: string, syncedAt: string,
) => writeStoredPrefRefs(userId, {
  [foodId]: {
    userRefId: refs.userRefId, ...(refs.catalogRefId ? { catalogRefId: refs.catalogRefId } : {}), syncedAt, status, note, nameNorm,
  },
});
async function commitFoodMembership(nameNorm: string, status: MarkStatus, opts: SetFoodMembershipOptions,
  h: AccountHandle, reserved: FoodMembershipIntent, olderActive: boolean): Promise<FoodMembershipAcknowledgement | null> {
  const [userId, note] = [h.userId, opts.note ?? null];
  const supabase = opts.supabase ?? browserClient({ fetch: opts.fetchImpl });
  const stillLatest = () => { assertCurrent(h); return prefsState.intents.get(reserved.key) === reserved.sequence; };
  let refs: ResolvedRefs | null = null;
  if (opts.food) {
    const cached = readPrefRefCache(userId)[opts.food.id];
    if (cached?.userRefId) refs = { userRefId: cached.userRefId, catalogRefId: cached.catalogRefId, complete: true };
    else {
      try { refs = await resolveRefs(h, supabase, opts.food, opts.userFoodId); }
      catch (e) { rethrowAccountChanged(e); if (!stillLatest()) return null; if (!rowIdOf(opts.food)) throw new FoodMembershipSaveError(); }
      // The mark goes by name, so a food that is in the account already gets it without its ref (offline).
      if (!refs?.complete && rowIdOf(opts.food)) refs = null;
    }
  }
  if (!stillLatest()) return null;
  if (opts.food && !refs?.complete && !rowIdOf(opts.food)) throw new FoodMembershipSaveError();
  const queued = newestQueuedMarks(await allOps(h)).get(nameNorm);
  if (!stillLatest()) return null;
  const rev = Math.max(reserved.rev, (queued?.rev ?? 0) + 1);
  const previous = readFoodMembership(userId, nameNorm);
  const sameQueued = !queued || (queued.status === status && queued.note === note);
  if (!olderActive && previous?.status === status && previous.note === note && sameQueued) {
    if (opts.food && refs) cacheFoodRefs(userId, opts.food.id, refs, status, note, nameNorm, new Date().toISOString());
    return null;
  }
  const id = await membershipId(userId, nameNorm);
  if (!stillLatest()) return null;
  const opId = crypto.randomUUID();
  await enqueue(h, makeMembershipOp(opId, id, nameNorm, status, note, rev, reserved.at));
  const line = await allOps(h).then((ops) => ops.filter((op) => op.entity === "food_membership" && op.entity_id === id), () => null);
  if (!stillLatest()) return null;
  if ((line?.at(-1)?.op_id ?? opId) === opId) holdQueuedMark(userId, nameNorm, { status, note, rev });
  if (status === "eats") scheduleEatsFacetWarm(h, opts.fetchImpl);
  if (opts.food && refs) cacheFoodRefs(userId, opts.food.id, refs, status, note, nameNorm, new Date(reserved.at).toISOString());
  if (!opts.acknowledge || !line || (line[0]?.op_id ?? opId) !== opId) return null;
  let response: { data: unknown; error: unknown };
  try {
    response = await withAccount(h, (owner) => supabase.rpc("set_food_membership", {
      p_user: owner, p_name_norm: nameNorm, p_status: status, p_note: note, p_rev: rev, p_op_id: opId,}));
  } catch (cause) { rethrowAccountChanged(cause); return null; }
  const result = response.data as Record<string, unknown> | null;
  if (!stillLatest() || response.error || !isNonNegInt(result?.rev) || result.rev < rev || result.status !== status
    || !isNonNegInt(result.updated) || typeof result.truncated !== "boolean") return null;
  noteMarkAnswered(opId);
  const after = await allOps(h).catch(() => null);
  const newest = after && newestQueuedMarks(after).get(nameNorm);
  if (!stillLatest() || !after || (newest && newest.opId !== opId)) return null;
  acknowledgeFoodMembership(h, nameNorm, status, rev, result.rev);
  return { updated: result.updated, truncated: result.truncated };
}
export const membershipSeen = (h: AccountHandle, name: string): number | null =>
  readFoodMembership(h.userId, normalizeFoodName(name))?.rev ?? null;
export async function setFoodMembershipGuarded(
  name: string, status: "eats", guard: MembershipGuard, opts: { account: AccountHandle; now?: () => number },
): Promise<GuardedMembershipResult> {
  const h = opts.account;
  assertCurrent(h);
  const nameNorm = requireNameNorm(name);
  const ck = clockKeyOf(h.userId, nameNorm);
  const intentKey = `${h.epoch}:${ck}`;
  const at = Math.max(0, Math.floor((opts.now ?? Date.now)()));
  const id = await membershipId(h.userId, nameNorm);
  const tx = (await openAccountDb(h)).transaction([guard.entity, OUTBOX_STORE, META_STORE], "readwrite");
  const done = tx.done;
  let restoreClock: (() => void) | null = null;
  try {
    const [rows, meta, prevSeq] = await Promise.all([
      Promise.all(guard.rowKeys.map((k) => tx.objectStore(guard.entity).get(k) as Promise<Record<string, unknown> | undefined>)),
      Promise.all(guard.metaKeys.map((k) => tx.objectStore(META_STORE).get(k))),
      tx.objectStore(META_STORE).get(OUTBOX_SEQ_KEY) as Promise<number | undefined>,]);
    // Synchronous from here to enqueue so concurrent checks stay atomic.
    assertCurrent(h);
    const current = readFoodMembership(h.userId, nameNorm);
    const [currentRev, clock] = [current?.rev ?? null, prefsState.revisions.get(ck)];
    const busy = (prefsState.activeCalls.get(intentKey) ?? 0) > 0 || (clock ?? -1) > (currentRev ?? -1);
    const rev = nextRev(currentRev, clock);
    const extra = current?.status === "avoid" || currentRev !== guard.seenRev || busy ? null : guard.check({ rows, meta }, rev);
    if (!extra) { await abortQuietly(tx, done); return { written: false }; }
    restoreClock = () => {
      if (prefsState.revisions.get(ck) !== rev) return;
      if (clock === undefined) prefsState.revisions.delete(ck); else prefsState.revisions.set(ck, clock);
    };
    prefsState.revisions.set(ck, rev);
    noteLocalWrite(ck);
    prefsState.intents.set(intentKey, (prefsState.intents.get(intentKey) ?? 0) + 1);
    const seq = (prevSeq ?? 0) + 1;
    const op = makeMembershipOp(crypto.randomUUID(), id, nameNorm, status, null, rev, at);
    const row = outboxRow(h, op, seq, at);
    const writes: Promise<unknown>[] = [
      tx.objectStore(META_STORE).put(seq, OUTBOX_SEQ_KEY),
      tx.objectStore(OUTBOX_STORE).put(row),
      ...extra.meta.map((m) => tx.objectStore(META_STORE).put(m.value, m.key)),
    ];
    for (const w of writes) w.catch(() => undefined);
    await Promise.all(writes);
    await done;
    rememberMembership(h.userId, nameNorm, { status, note: null, rev });
    announceQueued();
    void forgetMealSnapshot(h).catch(() => undefined);
    scheduleEatsFacetWarm(h);
    return { written: true, rev };
  } catch (error) { await abortQuietly(tx, done); restoreClock?.(); throw error; }
}
export function repairFoodMembershipCache(h: AccountHandle, name: string, mark: { status: "eats"; rev: number }): boolean {
  assertCurrent(h);
  const nameNorm = normalizeFoodName(name);
  const current = readFoodMembership(h.userId, nameNorm);
  if (current && current.sentRev === mark.rev && current.status === mark.status) return true;
  if (current && current.rev > mark.rev) return false;
  if (!current || current.rev < mark.rev) rememberMembership(h.userId, nameNorm, { status: mark.status, note: null, rev: mark.rev });
  const now = readFoodMembership(h.userId, nameNorm);
  return now?.rev === mark.rev && now.status === mark.status;
}
/** Revert a rejected op only while `h` is still current and owns `userId`. */
export function reconcileFoodMembership(
  h: AccountHandle, userId: string, name: string, status: MarkStatus, serverRev: number, rejectedRev: number): boolean {assertCurrent(h);
  if (h.userId !== userId) return false;
  const nameNorm = normalizeFoodName(name);
  const previous = readFoodMembership(userId, nameNorm);
  if (previous && hintOf(previous) > rejectedRev) return false;
  // assertCurrent(h) + userId match ensure loadStore() reads h's own bound store (lib/store.ts has no loadStoreFor).
  const store = loadStore();
  const nextStatus: FoodStatus = status ?? "neutral";
  let changed = false;
  const foods = Object.fromEntries(Object.entries(store.foods).map(([id, food]): [string, Food] => {
    if (normalizeFoodName(food.name) !== nameNorm || food.status === nextStatus) return [id, food];
    changed = true;
    return [id, { ...food, status: nextStatus, updatedAt: new Date().toISOString() }];
  }));
  if (changed) saveStoreFor(h, { ...store, foods }, { silent: true });
  rememberMembership(userId, nameNorm, { status, note: previous?.note ?? null, rev: serverRev });
  return true;
}
export function acknowledgeFoodMembership(h: AccountHandle, name: string, status: MarkStatus, sentRev: number, serverRev: number,
): boolean {
  if (!isCurrent(h) || !Number.isSafeInteger(serverRev) || serverRev < sentRev) return false;
  const nameNorm = normalizeFoodName(name);
  const cached = readFoodMembership(h.userId, nameNorm);
  if (!cached || hintOf(cached) !== sentRev || cached.status !== status) return false;
  if (cached.rev >= serverRev) return true;
  rememberMembership(h.userId, nameNorm, { ...cached, rev: serverRev, sentRev });
  raiseClock(clockKeyOf(h.userId, nameNorm), serverRev);
  return true;
}
export function adoptServerMemberships(h: AccountHandle, rows: readonly ServerMembership[], pending: ReadonlySet<string>, mark: number,
): number {
  if (!isCurrent(h)) return 0;
  let adopted = 0;
  for (const row of rows) {
    const nameNorm = normalizeFoodName(row.name_norm);
    if (!nameNorm || pending.has(nameNorm) || !isNonNegInt(row.rev) || isLocalNewerOrBusy(h, nameNorm, mark)) continue;
    const cached = readFoodMembership(h.userId, nameNorm);
    if (cached && cached.status === row.status && cached.rev === row.rev && cached.note === row.note) continue;
    const same = cached && cached.status === row.status && cached.rev === row.rev && cached.sentRev !== undefined;
    rememberMembership(h.userId, nameNorm, {status: row.status, note: row.note, rev: row.rev, ...(same ? { sentRev: cached.sentRev } : {}),
    }, true);
    prefsState.revisions.set(clockKeyOf(h.userId, nameNorm), row.rev);
    adopted += 1;
  }
  return adopted;
}
export function per100gFor(food: Food): Record<string, number> {
  const grams = accountUnitGrams(food);
  return grams === null ? {} : omitUnmeasured(food, perUnitTo100g(food.perUnit, grams, food.kcalPerUnit));
}
export const legacyFoodRowId = (userId: string, foodId: string) => uuidV5(LEGACY_FOOD_NAMESPACE, `legacy-food:${userId}:${foodId}`);
/** A food made on this phone has no row id yet. Its name only narrows the search: the saved row has to be the same food.
 * The row is read without its name, because a starter's name hides numbers that are kept for another unit. */
const isRowOf = (row: Record<string, unknown>, food: Food) => Object.values(foodsFromSyncRows([{ ...row, name: "" }], []))
  .some((saved) => isSameFood({ ...saved, name: String(row.name) }, food));
async function findUserFoodRow(h: AccountHandle, supabase: SupabaseClient, food: Food, userFoodId = rowIdOf(food),
): Promise<{ data: UserFoodRow | null; error: unknown }> {
  if (userFoodId) {
    return withAccount(h, (owner) => supabase.from("user_foods").select(USER_FOOD_COLS).eq("id", userFoodId).eq("user_id", owner)
      .is("deleted_at", null).maybeSingle());
  }
  // A starter is one food of the app itself, also when an older version stored other numbers for it.
  const starterRow = food.id.startsWith("starter:") ? await legacyFoodRowId(h.userId, food.id) : null;
  const named = await withAccount(h, (owner) => supabase.from("user_foods").select("*").eq("user_id", owner).eq("name", food.name)
    .is("deleted_at", null).order("created_at", { ascending: true }));
  const rows = (named.data ?? []) as (UserFoodRow & Record<string, unknown>)[];
  return { data: rows.find((row) => row.id === starterRow || isRowOf(row, food)) ?? null, error: named.error };
}
async function foodRefFor(
  h: AccountHandle, supabase: SupabaseClient, kind: "user" | "catalog", catalogFoodId: number | null, userFoodId: string | null) {
  const { data, error } = await withAccount(h, (owner) => supabase.rpc("get_or_create_food_ref", {
    p_user_id: owner, p_kind: kind, p_catalog_food_id: catalogFoodId, p_user_food_id: userFoodId,}));
  return error || typeof data !== "string" ? null : data;
}
async function userFoodRowFor(h: AccountHandle, supabase: SupabaseClient, food: Food, userFoodId?: string): Promise<UserFoodRow | null> {
  const found = await findUserFoodRow(h, supabase, food, userFoodId);
  if (found.error) return null;
  if (found.data) return found.data as UserFoodRow;
  if (!userFoodId && rowIdOf(food)) return null; // Deleted elsewhere or not sent yet; another food of this name is not it.
  const row: Record<string, unknown> = {name: food.name, kind: "custom", per_100g: per100gFor(food), allergen_tags: [],
    ...(accountUnitGrams(food) === null ? { unit: food.unit, per_unit: accountPerUnit(food) ?? null } : {}),};
  const put = (values: Record<string, unknown>) => withAccount(h, (owner) => supabase.from("user_foods")
    .upsert({ ...values, user_id: owner }, { onConflict: "id", ignoreDuplicates: !userFoodId }).select(USER_FOOD_COLS).maybeSingle());
  const insert = async (id: string) => {
    const inserted = await put({ id, ...row });
    return inserted.error && isMissingPerUnitColumn(inserted.error) && "unit" in row ? put({ id, ...withoutPerUnit(row) }) : inserted;
  };
  if (userFoodId) return (await insert(userFoodId)).data as UserFoodRow | null;
  // A food that was removed or got other numbers keeps its id: this one takes the next id and never writes over it.
  for (const key of [food.id, `${food.id}+`, `${food.id}++`]) {
    const id = await legacyFoodRowId(h.userId, key), inserted = await insert(id);
    if (inserted.error || inserted.data) return inserted.error ? null : inserted.data as UserFoodRow;
    const held = await withAccount(h, (owner) => supabase.from("user_foods").select("*").eq("id", id).eq("user_id", owner).maybeSingle());
    if (held.error) return null;
    if (held.data && isRowOf(held.data, food)) return held.data as UserFoodRow;
  }
  return null;
}
async function resolveRefs(h: AccountHandle, supabase: SupabaseClient, food: Food, userFoodId?: string): Promise<ResolvedRefs | null> {
  const row = await userFoodRowFor(h, supabase, food, userFoodId);
  if (!row) return null;
  const userRefId = await foodRefFor(h, supabase, "user", null, row.id);
  if (!userRefId) return null;
  if (row.catalog_food_id == null) return { userRefId, complete: true };
  const catalogRefId = await foodRefFor(h, supabase, "catalog", row.catalog_food_id, null);
  return catalogRefId ? { userRefId, catalogRefId, complete: true } : { userRefId, complete: false };
}
export async function foodRefsFor(food: Food, h: AccountHandle = accountHandle(), supabase?: SupabaseClient) {
  const cached = readPrefRefCache(h.userId)[food.id];
  const pick = (r: { userRefId: string; catalogRefId?: string }) =>
    ({ userRefId: r.userRefId, ...(r.catalogRefId ? { catalogRefId: r.catalogRefId } : {}) });
  if (cached?.userRefId) return pick(cached);
  const refs = await resolveRefs(h, supabase ?? browserClient(), food);
  assertCurrent(h);
  return refs ? pick(refs) : null;
}
export function canEditFoodNutrients(food: Food): boolean {
  const h = currentAccountOrNull();
  return food.catalogFoodId === undefined && !(h && readPrefRefCache(h.userId)[food.id]?.catalogRefId) && accountUnitGrams(food) !== null;
}
export async function verifyFoodNutrientsEditable(food: Food, supabase: SupabaseClient = browserClient()): Promise<boolean> {
  if (!canEditFoodNutrients(food)) return false;
  const found = await findUserFoodRow(accountHandle(), supabase, food);
  return !found.error && (found.data?.catalog_food_id ?? null) === null;
}
async function saveNoteRpc(h: AccountHandle, supabase: SupabaseClient,
  args: { foodId: string | null; foodRefId: string | null; baseRev: number; expectedNote: string | null; note: string | null },
  checkFoodRows: boolean): Promise<void> { const res = await withAccount(h, (owner) => supabase.rpc("save_food_note", {
    p_user: owner, p_food_id: args.foodId, p_food_ref_id: args.foodRefId,
    p_base_rev: args.baseRev, p_expected_note: args.expectedNote, p_note: args.note,}));
  if (res.error) throw foodNoteError(res.error);
  const r = res.data as { food_rows?: unknown; pref_rows?: unknown } | null;
  if (!r || !isNonNegInt(r.pref_rows) || (checkFoodRows && !isNonNegInt(r.food_rows))) throw foodNoteError(null);
}
export async function saveFoodNoteForRef(foodRefId: string, note: string | null, h: AccountHandle = accountHandle(),
  supabase: SupabaseClient = browserClient(), expectedNote?: string | null): Promise<void> {
  if (note && note.trim().length > 2000) throw new Error(NOTE_LIMIT_ERR);
  const read = await readPrefRow(h, supabase, "rev,note", foodRefId);
  const [rev, curNote] = [read.data?.rev as number, (read.data?.note as string | null | undefined) ?? null];
  if (read.error || !read.data || !Number.isSafeInteger(rev)) throw new Error("Could not load this food note. Try again.");
  if (expectedNote !== undefined && trimOrNull(curNote) !== trimOrNull(expectedNote)) throw foodNoteError({ code: "40001" });
  await saveNoteRpc(h, supabase, { foodId: null, foodRefId, baseRev: rev, expectedNote: curNote, note: trimOrNull(note) }, false);
}
async function applyFoodRow(h: AccountHandle, supabase: SupabaseClient, entity: "user_foods" | "user_food_prefs", id: string,
  baseRev: number, payload: Record<string, unknown>, onApplied: () => void, mirrorBase: Record<string, unknown> = {}): Promise<number> {
  const at = new Date().toISOString();
  const applied = await withAccount(h, (owner) => supabase.rpc("apply_sync_op", {
    p_user_id: owner,
    p_op: { op_id: crypto.randomUUID(), entity, entity_id: id, kind: "update", base_rev: baseRev, payload, client_ts: at },
  }));
  const result = applied.data as OpResult | null;
  if (applied.error || result?.status !== "applied" || typeof result.rev !== "number") {
    throw new Error("This food changed elsewhere. Reload and try again.");
  }
  onApplied();
  await putRow(h, entity, id, { ...mirrorBase, ...payload, rev: result.rev, updated_at: at });
  return result.rev;
}
export async function saveFoodRole(
  h: AccountHandle, supabase: SupabaseClient, name: string, refId: string, role: Food["role"], onApplied: () => void = () => {},
): Promise<"saved" | "queued"> {
  const own = await allOps(h).catch(() => { throw new FoodMembershipSaveError(); });
  const waiting = latestQueued(own.filter((op) => op.after !== undefined), "user_food_prefs", refId);
  if (waiting || await foodMarkQueued(h, name)) {
    if (waiting?.payload.role !== role) {
      await enqueue(h, {op_id: crypto.randomUUID(), entity: "user_food_prefs", entity_id: refId, kind: "update", base_rev: null,
        payload: { role }, client_ts: new Date().toISOString(), after: normalizeFoodName(name),});
    }
    return "queued";
  }
  const read = await readPrefRow(h, supabase, "food_ref_id,status,role,no_cook,note,rev", refId);
  if (read.error) throw new FoodMembershipSaveError();
  if (!read.data) throw new Error("Membership is syncing. Retry the group change after it appears.");
  const { rev, ...base } = read.data as { rev: number } & Record<string, unknown>;
  await applyFoodRow(h, supabase, "user_food_prefs", refId, rev, { role }, onApplied, base);
  return "saved";
}
export async function saveFoodEdits(food: Food, note: string, role: Food["role"], perUnit: Food["perUnit"] = food.perUnit,
  options: { supabase?: SupabaseClient; ensureMembership?: boolean } = {}): Promise<FoodEditResult> { const h = accountHandle();
  const supabase = options.supabase ?? browserClient();
  const saved: FoodEditFields = { note: false, role: false, nutrition: false };
  let [syncing, membershipStarted] = [false, false];
  let membership: FoodMembershipAcknowledgement | null = null;
  const nutrientsChanged = (Object.keys(food.perUnit) as (keyof Food["perUnit"])[]).some((k) => food.perUnit[k] !== perUnit[k]);
  if (nutrientsChanged && (!canEditFoodNutrients(food) || Object.values(perUnit).some((v) => !Number.isFinite(v) || v < 0))) {
    throw new Error("Check the nutrition values and try again.");
  }
  try {
    const refs = await resolveRefs(h, supabase, food);
    assertCurrent(h);
    if (!refs?.complete) throw new FoodMembershipSaveError();
    if (options.ensureMembership) {
      membership = await setFoodMembership(food.name, normStatus(food), { food, note: null, acknowledge: true, supabase, account: h });
      membershipStarted = true;
      syncing = membership === null && await foodMarkQueued(h, food.name);
    }
    if (trimOrNull(food.note) !== trimOrNull(note)) {
      if (note.trim().length > 2000) throw new Error(NOTE_LIMIT_ERR);
      const row = await userFoodRowFor(h, supabase, food);
      if (!row) throw new Error("Could not load this food note. Try again.");
      await saveNoteRpc(h, supabase, {
        foodId: row.id, foodRefId: null, baseRev: row.rev, expectedNote: trimOrNull(food.note), note: trimOrNull(note),}, true);
      saved.note = true;
    }
    if ((options.ensureMembership || role !== food.role) && food.status !== "neutral") {
      if (await saveFoodRole(h, supabase, food.name, refs.userRefId, role, () => { saved.role = true; }) === "queued") {
        saved.role = true; syncing = true;
      }
    }
    if (nutrientsChanged) {
      const row = await userFoodRowFor(h, supabase, food);
      if (!row || row.catalog_food_id !== null) throw new Error("This food's nutrition cannot be edited here.");
      const full = await withAccount(h, (owner) => supabase.from("user_foods")
        .select("id,name,brand,ingredients_text,catalog_food_id,kind,per_100g,allergen_tags,rev")
        .eq("id", row.id).eq("user_id", owner).single());
      if (full.error || !full.data) throw new Error("Could not load this food for editing.");
      const per100g = per100gFor(withPerUnit(food, perUnit));
      if (!Object.keys(per100g).length) throw new Error("This serving has no known gram weight.");
      const payload = { ...full.data, per_100g: per100g } as Record<string, unknown>;
      delete payload.rev;
      await applyFoodRow(h, supabase, "user_foods", row.id, Number(full.data.rev), payload, () => { saved.nutrition = true; });
    }
    return { saved, syncing, membership };
  } catch (cause) {
    if (membershipStarted || saved.note || saved.role || saved.nutrition) throw new FoodPartialSaveError(saved, syncing);
    throw cause;
  }
}
export async function syncFoodPref(food: Food, opts: SyncFoodPrefOptions = {}): Promise<void> {
  try { await setFoodMembership(food.name, normStatus(food), { ...opts, food, note: food.note ?? null }); }
  catch { /* backfill retries on next pass */ }
}
/** Finds the refs of a food that is in the account. Its name's mark stands: a food without one must not clear an Avoid. */
async function backfillRowRefs(h: AccountHandle, supabase: SupabaseClient, food: Food): Promise<void> {
  try {
    const refs = await resolveRefs(h, supabase, food);
    const mark = readFoodMembership(h.userId, food.name);
    if (refs?.complete && isCurrent(h)) {
      cacheFoodRefs(h.userId, food.id, refs, mark?.status ?? null, mark?.note ?? null, normalizeFoodName(food.name), new Date().toISOString());
    }
  } catch { /* backfill retries on next pass */ }
}
const pendingFor = (userId: string, ordered: Food[]) => {
  const cache = readPrefRefCache(userId);
  return ordered.filter((f) => !cache[f.id]);
};
export async function backfillFoodPrefs(h: AccountHandle, foods: Record<string, Food>, opts: SyncFoodPrefOptions = {},
): Promise<BackfillResult> {
  const supabase = opts.supabase ?? browserClient({ fetch: opts.fetchImpl });
  const [userId, ordered] = [h.userId, Object.keys(foods).sort().map((id) => foods[id])];
  if (!isCurrent(h)) return { synced: 0, skipped: ordered.length };
  if (prefsState.owner !== userId) {
    if (prefsState.owner !== null) deletePrefixed(prefsState.failedIds, `${prefsState.owner}:`);
    prefsState.owner = userId;
  }
  for (let waited = prefsState.inFlight.get(userId); waited; waited = prefsState.inFlight.get(userId)) {
    const prior = await waited.catch(() => null);
    if (!isCurrent(h)) return { synced: 0, skipped: ordered.length };
    const mine = pendingFor(userId, ordered);
    if (!mine.length) return prior ?? { synced: 0, skipped: 0 };
    if ((prior?.synced ?? 0) <= 0 && mine.every((f) => prefsState.failedIds.has(`${userId}:${f.id}`))) {
      return prior ?? { synced: 0, skipped: mine.length };
    }
  }
  const run = runBackfill(h, supabase, foods, ordered, opts);
  prefsState.inFlight.set(userId, run);
  try { return await run; }
  finally { if (prefsState.inFlight.get(userId) === run) prefsState.inFlight.delete(userId); }
}
async function runBackfill(
  h: AccountHandle, supabase: SupabaseClient, foods: Record<string, Food>, ordered: Food[], opts: SyncFoodPrefOptions,
): Promise<BackfillResult> {
  const [userId, prefix] = [h.userId, `${h.userId}:`];
  for (const stale of [...prefsState.failedIds]) {
    if (stale.startsWith(prefix) && !(stale.slice(prefix.length) in foods)) prefsState.failedIds.delete(stale);
  }
  const pending = pendingFor(userId, ordered);
  const fail = (f: Food) => prefsState.failedIds.has(`${prefix}${f.id}`);
  // Avoid goes first, and wins its name even when its own row fails or waits for the next run.
  const queue = [...pending].sort((a, b) => Number(fail(a)) - Number(fail(b)) || Number(b.status === "avoid") - Number(a.status === "avoid"));
  const avoided = new Set(ordered.filter((f) => f.status === "avoid").map((f) => normalizeFoodName(f.name)));
  let synced = 0;
  for (const food of queue.slice(0, BACKFILL_PER_RUN)) {
    if (!isCurrent(h)) break;
    if (food.status !== "avoid" && avoided.has(normalizeFoodName(food.name))
      || rowIdOf(food) && (food.status === "neutral" || readFoodMembership(userId, food.name))) await backfillRowRefs(h, supabase, food);
    else await syncFoodPref(food, { ...opts, supabase, account: h });
    if (!isCurrent(h)) break;
    if (readPrefRefCache(userId)[food.id]) { synced += 1; prefsState.failedIds.delete(`${prefix}${food.id}`); }
    else prefsState.failedIds.add(`${prefix}${food.id}`);
  }
  return { synced, skipped: pending.length - synced };
}
