/** Network halves of sync: pull change feed into IDB, push outbox. Guards every hop with `AccountHandle`. */
import { AccountChanged, assertCurrent, isAccountClosing, isCurrent, accountFetch, accountJson,
  type AccountHandle } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import {allOps, allRows, deleteRow, getCursor, getLastError, getLastSyncAt, getRow, hasDueOp,
  hasPendingEntity, outboxOpIds, pendingOnboardingCounts, putRow, releaseEntityOps, setCursor,
  setLastError, setLastSyncAt, getTargetsReadAt, setTargetsReadAt, type OutboxOp, type OwnedOp,} from "./idb";
import { foodsFromSyncRows, keepKnownNutrition, loadStore, saveStoreFor } from "../store";
import type { Food } from "@/lib/foods";
import { normalizeFoodName } from "@/lib/foods/normalize";
import { loadAccountFoodSnapshot } from "./food-refs";
import { applyPulledPlanDay, applyReplayedPlanDay } from "./plan-days";
import { newestPlanDays, pendingPlanReplay, savePlanReplay } from "./plan-replay";
import { putPulledRow, releasePullHolds } from "./row-queue";
import { projectPulledEntry } from "@/lib/log/pulled-entry";
import { isCommitting } from "@/lib/log/live-commits";
import { hasQueuedOp } from "@/lib/log-commit-settle";
import { recordFor, retireExactDelete } from "@/lib/log/pending";
import { decodeKey } from "./keys";
import { drainOutbox, type DrainResult } from "./outbox";
import { newestQueuedMarks } from "./queued-marks";
import { gutDayOf, projectGutDays } from "./gut-days";
import {applyPulledUserSettings, clearPulledUserSettings, establishEmptySettingsBaseline, settingsAwaitingBaseline, USER_SETTINGS_KEY,
} from "./settings";
import { ENTITIES, type ChangeRow, type ChangesResponse, type Entity, type OpsResponse } from "./types";
import { settingsProfileFromRow, type UserSettingsProfileRow } from "./user-settings";
import { dropSettingsRecovery, loadSettingsRecovery, noteSettingsChange, saveSettingsRecovery,
  type SettingsRecovery } from "./settings-recovery";
import type { TargetProfile } from "../api-types";
import {settingsFromTargetMirror, settingsWithoutTargetRevision, settingsWithTargetRevision, targetDayFor, targetRevisionFromProfile,
} from "../targets/revision";
import type { Settings, TargetRevision } from "../types";
export const SYNCED_EVENT = "meal-companion:synced";
export class SyncHttpError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = "SyncHttpError"; }
}
const [PAGE_LIMIT, DEFAULT_MAX_PAGES, PLAN_REPLAY_PAGES] = [500, 50, 5];
const SYNCED = new Set<string>(ENTITIES);
const isWholeRowSettings = (op: OutboxOp) => op.kind === "create" || op.kind === "update";
const NOTHING_PUSHED: DrainResult = { pushed: 0, applied: 0, conflicts: 0, dropped: 0, errored: 0, failed: false, retryAfterMs: null };
export type SyncOptions = { fetchFn?: typeof fetch; maxPages?: number };
export type PullResult = {
  applied: number; skipped: number; cursor: number; hasMore: boolean; pages: number; projectionError?: string; projected?: number;
};
export type OnboardingDelivery = { delivered: boolean; pending: { userSettings: number; foodMembership: number } };
type PullProgress = { applied: number; pull?: PullResult };
type SyncPass = { promise: Promise<{ pull: PullResult; push: DrainResult }>; runAgain: boolean };
const shortMessage = (e: unknown) => (e instanceof Error ? e.message : "something went wrong").replace(/^sync: /, "").slice(0, 90);
const deviceTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } };
const errorLine = (h: AccountHandle) => getLastError(h).catch(() => undefined);
const rethrowIfGone = (h: AccountHandle, e: unknown) => { if (e instanceof AccountChanged || !isCurrent(h)) throw e; };
function addressable(entity: Entity, key: string, seq: number): boolean {
  try { decodeKey(entity, key); return true; }
  catch { console.warn(`sync: skipping change ${seq} (${entity} ${key}) — this client cannot address it`); return false; }
}
async function getJson<T>(h: AccountHandle, url: string, fetchFn: typeof fetch): Promise<T> {
  const res = await accountFetch(h, url, { method: "GET", headers: { accept: "application/json" } }, { fetchImpl: fetchFn });
  if (!res.ok) throw new SyncHttpError(res.status, `sync: GET ${url} failed with ${res.status}`);
  return accountJson<T>(h, res);
}
/** Structural equality matching JSON semantics (`undefined` object props ignored). */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => jsonEqual(v, b[i]));
  }
  const [ao, bo] = [a as Record<string, unknown>, b as Record<string, unknown>];
  let aDefined = 0;
  for (const k of Object.keys(ao)) if (ao[k] !== undefined) { aDefined += 1; if (!jsonEqual(ao[k], bo[k])) return false; }
  return aDefined === Object.keys(bo).filter((k) => bo[k] !== undefined).length;
}
function saveSettingsIfChanged(h: AccountHandle, nextOf: (s: Settings) => Settings): number {
  const store = loadStore();
  const settings = nextOf(store.settings);
  if (settings === store.settings) return 0;
  saveStoreFor(h, { ...store, settings }, { silent: true });
  return 1;
}
type Days = ReturnType<typeof loadStore>["days"];
const saveDaysIfChanged = (h: AccountHandle, nextDays: (d: Days) => Days) => {
  const store = loadStore();
  const days = nextDays(store.days);
  if (days !== store.days) saveStoreFor(h, { ...store, days }, { silent: true });
};
async function dropDeletedEntry(h: AccountHandle, entryId: string, current: Record<string, unknown> | null): Promise<void> {
  const mirror = (await getRow(h, "log_entries", entryId)) as { local_date?: unknown } | undefined;
  await retireExactDelete(h, entryId);
  await (current === null ? deleteRow(h, "log_entries", entryId) : putRow(h, "log_entries", entryId, current));
  const hint = typeof current?.local_date === "string" ? current.local_date
    : typeof mirror?.local_date === "string" ? mirror.local_date : null;
  saveDaysIfChanged(h, (init) => {
    const dates = hint && init[hint]?.extras?.some((e) => e.id === entryId) ? [hint] : Object.keys(init);
    let days = init;
    for (const date of dates) {
      const day = days[date];
      if (day?.extras?.some((e) => e.id === entryId)) {
        days = { ...days, [date]: { ...day, extras: day.extras.filter((e) => e.id !== entryId) } };
      }
    }
    return days;
  });
}
async function projectPulledLogEntry(h: AccountHandle, entryId: string, current: Record<string, unknown>): Promise<void> {
  const mirror = await getRow(h, "log_entries", entryId);
  const mirrorRev = typeof mirror?.rev === "number" ? mirror.rev : null;
  if (mirrorRev !== null && typeof current.rev === "number" && current.rev < mirrorRev) return;
  await putRow(h, "log_entries", entryId, current);
  if (await isCommitting(entryId) || (await hasQueuedOp(h, entryId)) !== false || await recordFor(h, entryId)) return;
  saveDaysIfChanged(h, (days) => projectPulledEntry(days, entryId, current, mirrorRev));
}
async function applyAndMirrorPulledUserSettings(h: AccountHandle, row: Record<string, unknown>, rev: number): Promise<void> {
  await applyPulledUserSettings(h, row, rev);
  const mirror = await getRow(h, "user_settings", USER_SETTINGS_KEY);
  if (mirror) saveSettingsIfChanged(h, (s) => ({ ...s, ...settingsProfileFromRow(mirror as UserSettingsProfileRow) }));
}
export async function applyServerUserSettings(h: AccountHandle, row: Record<string, unknown>): Promise<boolean> {
  if (typeof row.rev !== "number" || !Number.isInteger(row.rev)) return false;
  await applyAndMirrorPulledUserSettings(h, row, row.rev);
  return true;
}
async function applyAndMirrorTargetProfile(h: AccountHandle, key: string, row: Record<string, unknown>): Promise<void> {
  await putRow(h, "target_profiles", key, row);
  const revision = targetRevisionFromProfile(row as TargetProfile);
  if (revision) saveSettingsIfChanged(h, (s) => settingsWithTargetRevision(s, revision));
}
async function deleteMirroredTargetProfile(h: AccountHandle, key: string): Promise<void> {
  await deleteRow(h, "target_profiles", key);
  saveSettingsIfChanged(h, (s) => settingsWithoutTargetRevision(s, key));
}
async function refreshTargetHistory(h: AccountHandle): Promise<number> {
  const rows = await allRows(h, "target_profiles");
  const heldIds = rows.map((r) => (r as { id?: unknown }).id).filter((id): id is string => typeof id === "string");
  const revisions = rows.map((r) => targetRevisionFromProfile(r as TargetProfile)).filter((r): r is TargetRevision => r !== null);
  return saveSettingsIfChanged(h, (s) =>
    s.activeTargetProfile && typeof s.activeTargetProfile.revision !== "number"
      ? s : settingsFromTargetMirror(s, revisions, undefined, heldIds));
}
function keepLateChanges(foods: Record<string, Food>, before: Record<string, Food>, now: Record<string, Food>): void {
  for (const id of new Set([...Object.keys(before), ...Object.keys(now)])) {
    if (jsonEqual(before[id], now[id])) continue;
    if (!now[id]) delete foods[id];
    else if (!foods[id]) { if (before[id]?.status !== now[id].status) foods[id] = now[id]; }
    else if (!before[id]) { if (now[id].status !== "neutral") foods[id] = now[id]; }
    else {
      const [was, is] = [before[id], now[id]] as unknown as Record<string, unknown>[];
      const changed = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((k) => !jsonEqual(was[k], is[k]));
      foods[id] = { ...foods[id], ...Object.fromEntries(changed.map((k) => [k, is[k]])) };
    }
  }
}
const foodsRead = new Set<number>(), awaitingFoods = new Set<() => void>();
/** The phone's foods, their Avoid marks included, are empty after each page load until a sync pass has read them. Waits for that, and answers
 * false when they were not read: then nobody knows what the person likes or avoids. A pass has no time limit, so this wait has one.
 * The foods are never read beside a pass: two reads at a time can write an older mark over a newer one. */
export async function foodsAreRead(h: AccountHandle): Promise<boolean> {
  if (!foodsRead.has(h.epoch)) {
    let go = () => {};
    const read = new Promise<void>((resolve) => { go = resolve; awaitingFoods.add(go); });
    const pass = (passes.get(h.epoch)?.promise ?? syncOnce(h)).then(() => undefined, () => undefined);
    await withinBudget(Promise.race([read, pass]), "foods", undefined);
    awaitingFoods.delete(go);
  }
  assertCurrent(h);
  return foodsRead.has(h.epoch);
}
async function refreshFoodProjection(h: AccountHandle): Promise<number> {
  const { adoptServerMemberships, foodMembershipWriteMark, forgetMismatchedRefs, legacyFoodRowId, restoreQueuedMemberships } =
    await import("@/lib/foods/prefs-client");
  const { accountFoodRowId } = await import("@/lib/log/picked-commit");
  const [writeMark, before, snapshot] = [foodMembershipWriteMark(), loadStore().foods, await loadAccountFoodSnapshot(h)];
  forgetMismatchedRefs(h, snapshot.refs);
  const rowIds = new Map<string, string>();
  for (const food of Object.values(before)) {
    if (food.nutritionUnknown) continue;
    rowIds.set(await accountFoodRowId(food, h), food.id);
    rowIds.set(await legacyFoodRowId(h.userId, food.id), food.id);
  }
  const queuedNames = new Set(newestQueuedMarks(await allOps(h)).keys());
  const adopted = (snapshot.memberships ? adoptServerMemberships(h, snapshot.memberships, queuedNames, writeMark) : 0)
    + await restoreQueuedMemberships(h);
  // Final outbox + store read with no awaits before save so concurrent local edits survive.
  const [pending, store] = [await allOps(h), loadStore()];
  const foods = keepKnownNutrition(foodsFromSyncRows(snapshot.foods, snapshot.prefs, snapshot.refs), store.foods, rowIds);
  const membership = newestQueuedMarks(pending);
  const foodNames = new Set(Object.values(foods).map((item) => normalizeFoodName(item.name)));
  for (const [id, food] of Object.entries(store.foods)) {
    const name = normalizeFoodName(food.name);
    if (!membership.has(name) || foodNames.has(name)) continue;
    foods[id] = food; foodNames.add(name);
  }
  const foodIdByRef = new Map(snapshot.refs.map((ref) => [ref.id, ref.user_food_id]));
  for (const op of pending) {
    if (op.entity !== "user_foods") continue;
    if (op.kind === "delete") delete foods[op.entity_id];
    else if (op.kind === "restore" && store.foods[op.entity_id]) foods[op.entity_id] = store.foods[op.entity_id];
  }
  for (const op of pending) {
    const id = op.entity === "user_foods" ? op.entity_id : op.entity === "user_food_prefs" ? foodIdByRef.get(op.entity_id) : undefined;
    if (!id || op.kind === "delete" || !store.foods[id]) continue;
    const { status, note } = foods[id] ?? store.foods[id];
    foods[id] = { ...store.foods[id], ...("status" in op.payload ? {} : { status }), ...("note" in op.payload ? {} : { note }) };
  }
  for (const [id, food] of Object.entries(foods)) {
    const mark = membership.get(normalizeFoodName(food.name));
    if (mark) foods[id] = { ...food, status: mark.status ?? "neutral", note: mark.note ?? food.note };
  }
  keepLateChanges(foods, before, store.foods);
  saveStoreFor(h, { ...store, foods }, { silent: true });
  return adopted + (jsonEqual(foods, store.foods) ? 0 : 1);
}
async function applyPulledChange(h: AccountHandle, change: ChangeRow, recovery: SettingsRecovery | null): Promise<SettingsRecovery | null> {
  if (change.entity === "user_settings" && recovery) return noteSettingsChange(recovery, change);
  if (change.entity === "log_entries") {
    if (change.current === null || (change.current as { deleted_at?: unknown }).deleted_at) {
      await dropDeletedEntry(h, change.entity_key, change.current);
    } else await projectPulledLogEntry(h, change.entity_key, change.current);
  } else if (change.entity === "user_settings") {
    await (change.current === null ? clearPulledUserSettings(h) : applyAndMirrorPulledUserSettings(h, change.current, change.rev));
  } else if (change.entity === "target_profiles") {
    await (change.current === null ? deleteMirroredTargetProfile(h, change.entity_key)
      : applyAndMirrorTargetProfile(h, change.entity_key, change.current));
  } else await putPulledRow(h, change);
  return recovery;
}
/** Pull feed pages; cursor is saved only after a whole page applies so mid-page crashes replay. */
export async function pullChanges(h: AccountHandle, since?: number, options: SyncOptions = {}, progress?: PullProgress,
): Promise<PullResult> {
  const [fetchFn, maxPages] = [options.fetchFn ?? globalThis.fetch, options.maxPages ?? DEFAULT_MAX_PAGES];
  const storedCursor = since === undefined ? await getCursor(h) : null;
  let cursor = since ?? await releasePullHolds(h, storedCursor ?? 0);
  let [applied, skipped, pages, hasMore] = [0, 0, 0, true];
  const recovering = (await hasPendingEntity(h, "user_settings", isWholeRowSettings)) && await settingsAwaitingBaseline(h);
  let recovery: SettingsRecovery | null = recovering ? await loadSettingsRecovery(h) : null;
  if (recovery) cursor = Math.min(cursor, recovery.cursor);
  else await dropSettingsRecovery(h);
  const gutDays = new Set<string>();
  while (hasMore && pages < maxPages) {
    const page = await getJson<ChangesResponse>(h, `/api/sync/changes?since=${cursor}&limit=${PAGE_LIMIT}`, fetchFn);
    for (const change of page.changes) {
      if (!SYNCED.has(change.entity as Entity)) continue;
      if (!addressable(change.entity, change.entity_key, change.seq)) { skipped += 1; continue; }
      if (change.entity === "gut_log") { const day = await gutDayOf(h, change); if (day) gutDays.add(day); }
      if (change.entity === "plan_days") {
        if (!(await applyPulledPlanDay(h, change))) { skipped += 1; continue; }
      } else recovery = await applyPulledChange(h, change, recovery);
      applied += 1;
      if (progress) progress.applied += 1;
    }
    cursor = page.next_cursor;
    await setCursor(h, cursor);
    if (recovery) recovery = await saveSettingsRecovery(h, recovery, cursor);
    pages += 1; hasMore = page.has_more;
  }
  let replayed = 0;
  if (recovery && !hasMore) {
    replayed += 1;
    if (recovery.seen === null || recovery.seen.row === null) await establishEmptySettingsBaseline(h);
    else await applyAndMirrorPulledUserSettings(h, recovery.seen.row, recovery.seen.rev);
    await dropSettingsRecovery(h);
  }
  if (storedCursor !== null && !hasMore && pages < maxPages) {
    replayed += await replayPlanDays(h, storedCursor, Math.min(PLAN_REPLAY_PAGES, maxPages - pages), fetchFn);
  }
  const { failure: projectionError, changed } = await projectAfterPull(h, gutDays, !hasMore);
  return {
    applied, skipped, cursor, hasMore, pages, projected: replayed + changed,
    ...(projectionError === null ? {} : { projectionError }),
  };
}
async function replayPlanDays(h: AccountHandle, storedCursor: number, pageBudget: number, fetchFn: typeof fetch): Promise<number> {
  let replayed = 0;
  try {
    let replay = await pendingPlanReplay(h, storedCursor);
    for (let pages = 0; replay && replay.cursor < replay.through && pages < pageBudget; pages += 1) {
      const page = await getJson<ChangesResponse>(h, `/api/sync/changes?since=${replay.cursor}&limit=${PAGE_LIMIT}`, fetchFn);
      for (const change of newestPlanDays(page.changes, replay.through)) {
        if (!addressable(change.entity, change.entity_key, change.seq)) continue;
        await applyReplayedPlanDay(h, change); replayed += 1;
      }
      replay = { ...replay, cursor: page.has_more ? page.next_cursor : replay.through };
      await savePlanReplay(h, replay);
    }
  } catch (e) { rethrowIfGone(h, e); console.warn(`sync: plan day replay paused: ${shortMessage(e)}`); }
  return replayed;
}
async function projectAfterPull(h: AccountHandle, gutDays: ReadonlySet<string>, whole: boolean,
): Promise<{ failure: string | null; changed: number }> {
  let [failure, changed, foods]: [string | null, number, boolean] = [null, 0, false];
  const readTargets = async (x: AccountHandle) => {
    const made = await refreshTargetHistory(x);
    if (!whole || (await getTargetsReadAt(x)) !== null) return made;
    await setTargetsReadAt(x, new Date().toISOString()); return made + 1;
  };
  for (const project of [refreshFoodProjection, readTargets, (x: AccountHandle) => projectGutDays(x, gutDays)]) {
    try { changed += await project(h); foods ||= project === refreshFoodProjection; }
    catch (e) {
      rethrowIfGone(h, e);
      console.warn(`sync: ${project.name} failed after the pull: ${shortMessage(e)}`);
      failure ??= shortMessage(e);
    }
  }
  if (foods) { foodsRead.add(h.epoch); for (const go of awaitingFoods) go(); }
  return { failure, changed };
}
export const lastSyncAt = (h: AccountHandle) => getLastSyncAt(h);
export const targetsReadAt = (h: AccountHandle) => getTargetsReadAt(h);
export const lastError = (h: AccountHandle) => getLastError(h);
export async function pushOutbox(h: AccountHandle, options: SyncOptions = {}): Promise<DrainResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const gut = await hasPendingEntity(h, "gut_log");
  const result = await drainOutbox(h, async (ops: OwnedOp[]) => {
    const res = await accountFetch(h, "/api/sync/ops", {method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ops, local_date: targetDayFor(), time_zone: deviceTimeZone() }),}, { fetchImpl: fetchFn });
    if (!res.ok) throw new SyncHttpError(res.status, `sync: POST /api/sync/ops failed with ${res.status}`);
    return accountJson<OpsResponse>(h, res);
  });
  if (gut) {
    await projectGutDays(h).catch((e: unknown) => {
      rethrowIfGone(h, e); console.warn(`sync: projectGutDays failed after the push: ${shortMessage(e)}`);
    });
  }
  return result;
}
export async function flushOutboxNow(h: AccountHandle, options: SyncOptions = {}): Promise<boolean> {
  try {
    const queued = () => hasPendingEntity(h, "user_settings", isWholeRowSettings);
    for (let i = 0; i < 2; i += 1) { if (!(await queued())) return true; await syncOnce(h, options); }
    return !(await queued());
  } catch { return false; }
}
export async function flushOnboardingWritesNow(h: AccountHandle, options: SyncOptions & { now?: () => number } = {},
): Promise<OnboardingDelivery> {
  const now = options.now ?? Date.now;
  const unknown: OnboardingDelivery = { delivered: false, pending: { userSettings: -1, foodMembership: -1 } };
  const settled = (p: OnboardingDelivery["pending"]) => p.userSettings === 0 && p.foodMembership === 0;
  try {
    let pending = await pendingOnboardingCounts(h);
    for (let pass = 0; pass < 2 && !settled(pending); pass += 1) {
      await releaseEntityOps(h, "food_membership", now());
      try { await syncOnce(h, options); }
      catch (e) { if (e instanceof AccountChanged || !isCurrent(h)) return unknown; }
      pending = await pendingOnboardingCounts(h);
    }
    return { delivered: settled(pending), pending };
  } catch { return unknown; }
}
const passes = new Map<number, SyncPass>();
const announcedEpochs = new Set<number>();
let announcements = 0;
export const syncedAnnouncements = () => announcements;
export const announceSynced = (): void => { announcements += 1; globalThis.dispatchEvent?.(new Event(SYNCED_EVENT)); };
export const resetSyncPasses = (): void => { passes.clear(); announcedEpochs.clear(); foodsRead.clear(); };
export const passChangedData = ({ pull, push }: { pull: PullResult; push: DrainResult }) =>
  pull.applied > 0 || (pull.projected ?? 1) > 0 || push.applied + push.conflicts + push.dropped > 0;
async function runPass(h: AccountHandle, options: SyncOptions, seen: PullProgress): Promise<{ pull: PullResult; push: DrainResult }> {
  try {
    const pull = await pullChanges(h, undefined, options, seen);
    seen.pull = pull;
    const push = await pushOutbox(h, options);
    if (push.failed) await setLastError(h, "some changes could not be sent");
    else { await setLastSyncAt(h, new Date().toISOString()); await setLastError(h, pull.projectionError ?? null); }
    return { pull, push };
  } catch (e) {
    if (!(e instanceof AccountChanged) && isCurrent(h)) await setLastError(h, shortMessage(e));
    throw e;
  }
}
/** Pull before push, coalesced per account epoch. */
export async function syncOnce(h: AccountHandle, options: SyncOptions = {}): Promise<{ pull: PullResult; push: DrainResult }> {
  assertCurrent(h);
  const running = passes.get(h.epoch);
  if (running) { running.runAgain = true; return running.promise; }
  const pass: SyncPass = { promise: Promise.resolve() as never, runAgain: false };
  let queuedAtStart: ReadonlySet<string> | null = null;
  pass.promise = (async () => {
    queuedAtStart = await outboxOpIds(h).catch(() => null);
    const [errorBefore, seen] = [await errorLine(h), { applied: 0 } as PullProgress];
    let changed = false;
    try {
      const result = await runPass(h, options, seen);
      changed = passChangedData(result); return result;
    } catch (e) {
      changed = seen.applied > 0 || (seen.pull !== undefined && passChangedData({ pull: seen.pull, push: NOTHING_PUSHED }));
      throw e;
    } finally { if (passes.get(h.epoch) === pass) passes.delete(h.epoch);
      const first = !announcedEpochs.has(h.epoch);
      announcedEpochs.add(h.epoch);
      if (first || changed || errorBefore === undefined || (await errorLine(h)) !== errorBefore) announceSynced();
    }
  })();
  passes.set(h.epoch, pass);
  const leaving = () => !isCurrent(h) || isAccountClosing();
  void pass.promise.then(async () => {
    if (leaving()) return;
    const again = pass.runAgain || await dueAfterProgress(h, queuedAtStart).catch(() => false);
    pass.runAgain = false;
    if (again && !leaving()) void syncOnce(h, options).catch(() => undefined);
  }, () => { pass.runAgain = false; });
  return pass.promise;
}
async function dueAfterProgress(h: AccountHandle, queuedAtStart: ReadonlySet<string> | null): Promise<boolean> {
  if (!queuedAtStart || !queuedAtStart.size) return false;
  const left = await outboxOpIds(h);
  return [...queuedAtStart].some((id) => !left.has(id)) && hasDueOp(h, Date.now());
}
