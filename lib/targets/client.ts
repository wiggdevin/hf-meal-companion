"use client";
import { isOwnTarget, targetSourceFor, type DeriveTargetRevisionInput } from "@/lib/profile/derive";
import { isProfileComplete } from "@/lib/profile/energy";
import type { TargetsResponse } from "@/lib/api-types";
import { AccountChanged, accountFetch, accountHandle, accountJson, currentAccountOrNull, isCurrent, rethrowAccountChanged,
  type AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { SYNCED_EVENT, lastError } from "@/lib/sync/client";
import { announceQueued } from "@/lib/sync/outbox";
import type { TargetRevision } from "@/lib/types";
import { revisionInForce, settingsWithTargetRevision, targetDayFor } from "@/lib/targets/revision";
import { isFinalRefusal, TargetChangedError, targetRefusal } from "@/lib/targets/refusal";

export { settingsWithTargetRevision } from "@/lib/targets/revision";
export { isFinalRefusal, TargetFloorError, TargetMacroError, TargetSaveRefusedError } from "@/lib/targets/refusal";
export type TargetPredecessor = { operation: "derive"; input: DeriveTargetRevisionInput };
export type TargetRevisionSet = { revision: TargetRevision; predecessor?: TargetRevision };
export type TargetsGetResponse =
  | { status: "ready"; target: TargetsResponse }
  | { status: "needs_profile"; target: null };

export async function fetchTargetState(
  fetchImpl: typeof fetch = fetch, h: AccountHandle = accountHandle(),
): Promise<TargetsGetResponse> {
  const response = await accountFetch(h, `/api/targets?date=${targetDayFor()}`, {}, { fetchImpl });
  if (!response.ok) throw new Error(`load targets failed: ${response.status}`);
  return accountJson<TargetsGetResponse>(h, response);
}
type AuthorityBody = {
  operation: "derive"; requestId: string; source: "derived" | "manual"; effectiveFrom: string;
  latestWeighInKg: number | null; trainingWeekdays: number[];
  settings: Pick<DeriveTargetRevisionInput["settings"], "sex" | "birthYear" | "heightCm" | "weightKg"
    | "bodyFatPct" | "bodyFatSource" | "bodyFatMeasuredOn" | "activityLevel" | "goal"
    | "trainingKcal" | "restKcal" | "proteinG"> & { goalRateBpWeek: number | null };
  predecessor?: AuthorityBody;
};
export const PENDING_TARGET_REVISIONS_KEY = "pending_target_revisions";
const TARGET_RETRY_LIMIT = 20;
/** Per request id: the target that a waiting weigh-in replaced when it was sent, or null when it wrote none. */
const REPLACED_KEY = "replaced_targets", REPLACED_KEPT = 50;
const TARGET_LOCK_NAME = "mc-pending-target-revisions";
/** `basis` is set on a weigh-in: the target in force when it was made. `direct`: the person changed the target itself. */
export type PendingTargetRevision = { ownerId: string; requestId: string; body: AuthorityBody; basis?: string | null; direct?: true };

export class TargetRevisionQueuedError extends Error {
  constructor(public readonly requestId: string) { super("target revision queued"); this.name = "TargetRevisionQueuedError"; }
}

function authorityBody(input: DeriveTargetRevisionInput, requestId = crypto.randomUUID()): AuthorityBody {
  const s = input.settings;
  return {
    operation: "derive", requestId, source: input.source ?? "derived",
    effectiveFrom: input.today, latestWeighInKg: input.latestWeighInKg,
    trainingWeekdays: [...input.trainingWeekdays],
    settings: {
      sex: s.sex, birthYear: s.birthYear, heightCm: s.heightCm, weightKg: s.weightKg,
      bodyFatPct: s.bodyFatPct ?? null, bodyFatSource: s.bodyFatSource ?? null,
      bodyFatMeasuredOn: s.bodyFatMeasuredOn ?? null, activityLevel: s.activityLevel,
      goal: s.goal, goalRateBpWeek: s.goalRateBpWeek ?? null,
      trainingKcal: s.trainingKcal, restKcal: s.restKcal, proteinG: s.proteinG,
    },
  };
}

/**
 * `replaced` is null when nothing was written or there was no target before, and missing when that is not known.
 * `kept`: a weigh-in met the person's own target and left it.
 */
type SentTargets = TargetRevisionSet & { replaced?: string | null; kept?: true };
async function postRevisionSet(h: AccountHandle, body: object, fetchImpl: typeof fetch): Promise<TargetRevisionSet> {
  const response = await accountFetch(h, "/api/targets", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }, { fetchImpl, budget: "commit" });
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) throw await targetRefusal(h, response);
    throw new Error(`save targets failed: ${response.status}`);
  }
  const result = await accountJson<TargetsResponse & { predecessor?: TargetRevision }>(h, response);
  if (!result.revision) throw new Error("save targets returned no authority revision");
  return { revision: result.revision, ...(result.predecessor ? { predecessor: result.predecessor } : {}) };
}
/** The waiting weigh-in, on the pins, days, goal and activity of the target that is in force now. */
function joinedTo({ inputs, pins }: TargetRevision, body: AuthorityBody): AuthorityBody {
  const stored = loadStore().settings;
  const settings = { ...stored, ...(isProfileComplete(stored) ? {} : body.settings), ...pins,
    activityLevel: inputs.activity, goal: inputs.goal, goalRateBpWeek: inputs.goalRateBpWeek };
  return authorityBody({ settings, latestWeighInKg: body.latestWeighInKg, today: body.effectiveFrom,
    trainingWeekdays: inputs.trainingWeekdays, source: targetSourceFor(settings) }, body.requestId);
}
/**
 * A weigh-in changes only the target it was made on. When another one is in force on its own day, known here or told by the
 * server, the weigh-in joins that one. The person's own target (`isOwnTarget`) stays as it is, also when the weigh-in was made
 * on it. Only the server's word ends a weigh-in that way: this phone's copy of such a target may be replaced already.
 * A weigh-in that was corrected or already sent meanwhile does not try again: its late answer must not undo the newer one.
 */
async function postEntry(h: AccountHandle, { basis, body, direct, requestId }: PendingTargetRevision, fetchImpl: typeof fetch, stored = true): Promise<SentTargets> {
  if (direct) return postRevisionSet(h, body, fetchImpl);
  let newer = revisionInForce(loadStore().settings.targetHistory ?? [], body.effectiveFrom), told = false;
  // An older app version stored neither `basis` nor `direct`. Its weigh-ins carry a weight that the target does not have yet.
  const { latestWeighInKg: kg } = body;
  if (newer && (basis === undefined ? kg === null || (kg === newer.inputs.weightKg && !isOwnTarget(newer)) : newer.id === basis)) newer = null;
  for (let attempt = 1; ; attempt += 1) {
    const fixed = !!newer && isOwnTarget(newer);
    if (newer && fixed && told) return { revision: newer, replaced: null, kept: true };
    const over = fixed ? null : newer;
    const expectedActiveId = over ? over.id : fixed ? basis ?? null : basis;
    try {
      const sent = await postRevisionSet(h, { ...(over ? joinedTo(over, body) : body), ...(expectedActiveId === undefined ? {} : { expectedActiveId }) }, fetchImpl);
      const replaced = expectedActiveId === undefined ? undefined : expectedActiveId ?? sent.predecessor?.id ?? null;
      // A target that already has this weight can be this request's own, when its first answer was lost.
      const own = replaced === sent.revision.id || (!!over && kg !== null && Math.abs(over.inputs.weightKg - kg) < 0.001);
      return replaced === undefined ? sent : { ...sent, replaced: own ? null : replaced };
    } catch (e) {
      if (!(e instanceof TargetChangedError) || attempt === 3) throw e;
      if (stored && !(await readPendingTargetRevisions(h)).some((i) => i.requestId === requestId)) throw e;
      newer = e.revision; told = true;
    }
  }
}
let pendingLock: Promise<unknown> = Promise.resolve();
const withLocalLock = <T>(work: () => Promise<T>): Promise<T> => {
  const next = pendingLock.then(work, work);
  pendingLock = next.catch(() => undefined);
  return next;
};
const withPendingLock = <T>(work: () => Promise<T>): Promise<T> => {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  return locks ? locks.request(TARGET_LOCK_NAME, () => withLocalLock(work)) as Promise<T> : withLocalLock(work);
};
export const withTargetQueueLock = withPendingLock;
export async function readPendingTargetRevisions(h: AccountHandle): Promise<PendingTargetRevision[]> {
  try {
    const stored = await getMeta(h, PENDING_TARGET_REVISIONS_KEY);
    return Array.isArray(stored) ? stored as PendingTargetRevision[] : [];
  } catch (e) {
    rethrowAccountChanged(e);
    return [];
  }
}
const readReplaced = (h: AccountHandle) =>
  getMeta<Record<string, string | null>>(h, REPLACED_KEY).then((v) => v ?? {}, (e): Record<string, string | null> => { rethrowAccountChanged(e); return {}; });
export const replacedBy = async (h: AccountHandle, requestId: string): Promise<string | null | undefined> => (await readReplaced(h))[requestId];
const keepReplaced = (h: AccountHandle, requestId: string, replaced: string | null) =>
  withPendingLock(async () => {
    const kept = Object.entries({ ...await readReplaced(h), [requestId]: replaced }).slice(-REPLACED_KEPT);
    await putMeta(h, REPLACED_KEY, Object.fromEntries(kept)).catch(rethrowAccountChanged);
  });
const replacePendingForOwner = (h: AccountHandle, entry: PendingTargetRevision) =>
  withPendingLock(async () => {
    const pending = await readPendingTargetRevisions(h);
    await putMeta(h, PENDING_TARGET_REVISIONS_KEY, [...pending.filter((i) => i.ownerId !== entry.ownerId), entry]);
    return pending.find((i) => i.ownerId === entry.ownerId);
  });
const restorePendingForOwner = (
  h: AccountHandle, ownerId: string, requestId: string, previous: PendingTargetRevision | undefined,
) =>
  withPendingLock(async () => {
    const pending = await readPendingTargetRevisions(h);
    if (!pending.some((i) => i.ownerId === ownerId && i.requestId === requestId)) return;
    const rest = pending.filter((i) => i.ownerId !== ownerId);
    await putMeta(h, PENDING_TARGET_REVISIONS_KEY, previous ? [...rest, previous] : rest);
  });
/** Persist intent before sending so a lost answer on account switch replays the newest requestId. `guarded`: as a weigh-in it leaves newer targets alone, but it does not wait. */
async function sendRevision(
  h: AccountHandle, body: AuthorityBody, send: typeof fetch, opts: { requestId: string; queue: boolean; guarded?: boolean },
): Promise<SentTargets> {
  const entry: PendingTargetRevision = { ownerId: h.userId, requestId: opts.requestId, body,
    ...(opts.queue || opts.guarded ? { basis: loadStore().settings.activeTargetProfile?.id ?? null } : { direct: true }) };
  let written = true;
  let previous: PendingTargetRevision | undefined;
  try {
    previous = await replacePendingForOwner(h, entry);
  } catch (e) {
    rethrowAccountChanged(e);
    written = false;
  }
  try {
    const result = await postEntry(h, entry, send, written);
    if (written) await cancelPendingTargetRevision(opts.requestId, h);
    return result;
  } catch (error) {
    if (error instanceof AccountChanged || !isCurrent(h)) throw error;
    if (isFinalRefusal(error)) {
      if (written) await restorePendingForOwner(h, h.userId, opts.requestId, previous);
      throw error;
    }
    if (opts.queue) {
      if (!written) await replacePendingForOwner(h, entry);
      announceQueued();
      throw new TargetRevisionQueuedError(opts.requestId);
    }
    if (written) await restorePendingForOwner(h, h.userId, opts.requestId, previous);
    throw error;
  }
}

export async function cancelPendingTargetRevision(requestId: string, h: AccountHandle = accountHandle()): Promise<void> {
  await withPendingLock(async () => {
    const pending = await readPendingTargetRevisions(h);
    await putMeta(h, PENDING_TARGET_REVISIONS_KEY, pending.filter((i) => i.requestId !== requestId));
  });
}

/** The targets that wait for a weight that is gone from this phone: sent later, they would go over the ones of the newer weight. */
export const dropTargetsOfWeight = (h: AccountHandle, kg: number): Promise<void> =>
  withPendingLock(async () => {
    const pending = await readPendingTargetRevisions(h), rest = pending.filter((i) => i.direct || i.body.latestWeighInKg === null || Math.abs(i.body.latestWeighInKg - kg) >= 0.001);
    if (rest.length < pending.length) await putMeta(h, PENDING_TARGET_REVISIONS_KEY, rest);
  });

export async function persistDerivedTargetRevisionSet(
  input: DeriveTargetRevisionInput,
  options: { fetchImpl?: typeof fetch; predecessor?: TargetPredecessor; queueOnFailure?: boolean; guarded?: boolean; account?: AccountHandle; requestIds?: [string, string] } = {},
): Promise<SentTargets> {
  const h = options.account ?? accountHandle();
  const body = authorityBody(input, options.requestIds?.[0]);
  if (options.predecessor) body.predecessor = authorityBody(options.predecessor.input, options.requestIds?.[1]);
  return sendRevision(h, body, options.fetchImpl ?? fetch, { requestId: body.requestId, queue: options.queueOnFailure === true, guarded: options.guarded });
}

export async function drainPendingTargetRevisions(
  h: AccountHandle, options: { fetchImpl?: typeof fetch } = {},
): Promise<{ posted: number; pending: number }> {
  const entries = (await readPendingTargetRevisions(h))
    .filter((entry) => entry.ownerId === h.userId).slice(0, TARGET_RETRY_LIMIT);
  let posted = 0;
  for (const entry of entries) {
    if (!(await readPendingTargetRevisions(h)).some((i) => i.requestId === entry.requestId)) continue;
    let result: SentTargets;
    try {
      result = await postEntry(h, entry, options.fetchImpl ?? fetch);
    } catch (e) {
      rethrowAccountChanged(e);
      if (isFinalRefusal(e)) await cancelPendingTargetRevision(entry.requestId, h);
      continue;
    }
    if (result.replaced !== undefined) await keepReplaced(h, entry.requestId, result.replaced);
    await cancelPendingTargetRevision(entry.requestId, h);
    const store = loadStore();
    saveStoreFor(h, { ...store, settings: settingsWithTargetRevision(store.settings, result.revision) });
    posted += 1;
  }
  return { posted, pending: (await readPendingTargetRevisions(h)).filter((e) => e.ownerId === h.userId).length };
}
/** Optional `requestId` lets retries dedupe on the server via `write_target_revision_checked`. */
export function persistDerivedTargetRevision(
  input: DeriveTargetRevisionInput,
  fetchImpl: typeof fetch = fetch,
  h: AccountHandle = accountHandle(),
  requestId?: string,
): Promise<TargetRevision> {
  const body = authorityBody(input, requestId);
  return sendRevision(h, body, fetchImpl, { requestId: body.requestId, queue: false }).then((r) => r.revision);
}
/** Never queued: restore carries no deduping request id. */
export function restoreTargetRevisionOnline(
  revisionId: string, effectiveFrom: string, fetchImpl: typeof fetch = fetch, h: AccountHandle = accountHandle(),
): Promise<TargetRevision> {
  return postRevisionSet(h, { operation: "restore", revisionId, effectiveFrom }, fetchImpl).then((r) => r.revision);
}
if (typeof globalThis.addEventListener === "function") {
  globalThis.addEventListener(SYNCED_EVENT, () => {
    const h = currentAccountOrNull();
    if (h === null) return;
    void lastError(h).then((error) => {
      if (error === null) void drainPendingTargetRevisions(h).catch(() => undefined);
    }).catch(() => undefined);
  });
}
