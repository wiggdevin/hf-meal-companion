"use client";
import { targetSourceFor, type DeriveTargetRevisionInput } from "@/lib/profile/derive";
import { isProfileComplete } from "@/lib/profile/energy";
import type { TargetsResponse } from "@/lib/api-types";
import { AccountChanged, accountFetch, accountHandle, accountJson, currentAccountOrNull, isCurrent, rethrowAccountChanged,
  type AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { SYNCED_EVENT, lastError } from "@/lib/sync/client";
import { announceQueued } from "@/lib/sync/outbox";
import type { TargetRevision } from "@/lib/types";
import { settingsWithTargetRevision, targetDayFor, targetRevisionOn } from "@/lib/targets/revision";
import { isFinalRefusal, targetRefusal } from "@/lib/targets/refusal";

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
const TARGET_LOCK_NAME = "mc-pending-target-revisions";
/** `basis` is set on a queued weigh-in only: the target in force when it was made. */
export type PendingTargetRevision = { ownerId: string; requestId: string; body: AuthorityBody; basis?: string | null };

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

async function postRevisionSet(h: AccountHandle, body: object, fetchImpl: typeof fetch): Promise<TargetRevisionSet> {
  const response = await accountFetch(h, "/api/targets", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }, { fetchImpl });
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) throw await targetRefusal(h, response);
    throw new Error(`save targets failed: ${response.status}`);
  }
  const result = await accountJson<TargetsResponse & { predecessor?: TargetRevision }>(h, response);
  if (!result.revision) throw new Error("save targets returned no authority revision");
  return { revision: result.revision, ...(result.predecessor ? { predecessor: result.predecessor } : {}) };
}
/**
 * Another phone may have changed the target of the weigh-in's own day while it waited. Its pins, days,
 * goal and activity then win over those stored here; a target for a later day changes nothing.
 */
function bodyToReplay({ basis, body, requestId }: PendingTargetRevision): AuthorityBody {
  const stored = loadStore().settings, { id, pins, inputs } = targetRevisionOn(stored, body.effectiveFrom) ?? {};
  if (basis === undefined || !id || id === basis || !pins || !inputs) return body;
  const settings = { ...stored, ...pins, activityLevel: inputs.activity, goal: inputs.goal, goalRateBpWeek: inputs.goalRateBpWeek };
  if (!isProfileComplete(settings)) return body;
  return authorityBody({ settings, latestWeighInKg: body.latestWeighInKg, today: body.effectiveFrom,
    trainingWeekdays: inputs.trainingWeekdays, source: targetSourceFor(settings) }, requestId);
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
/** Persist intent before sending so a lost answer on account switch replays the newest requestId. */
async function sendRevision(
  h: AccountHandle, body: AuthorityBody, send: typeof fetch, opts: { requestId: string; queue: boolean },
): Promise<TargetRevisionSet> {
  const entry: PendingTargetRevision = { ownerId: h.userId, requestId: opts.requestId, body,
    ...(opts.queue ? { basis: loadStore().settings.activeTargetProfile?.id ?? null } : {}) };
  let written = true;
  let previous: PendingTargetRevision | undefined;
  try {
    previous = await replacePendingForOwner(h, entry);
  } catch (e) {
    rethrowAccountChanged(e);
    written = false;
  }
  try {
    const result = await postRevisionSet(h, body, send);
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

export async function persistDerivedTargetRevisionSet(
  input: DeriveTargetRevisionInput,
  options: { fetchImpl?: typeof fetch; predecessor?: TargetPredecessor; queueOnFailure?: boolean; account?: AccountHandle } = {},
): Promise<TargetRevisionSet> {
  const h = options.account ?? accountHandle();
  const body = authorityBody(input);
  if (options.predecessor) body.predecessor = authorityBody(options.predecessor.input);
  return sendRevision(h, body, options.fetchImpl ?? fetch, { requestId: body.requestId, queue: options.queueOnFailure === true });
}

export async function drainPendingTargetRevisions(
  h: AccountHandle, options: { fetchImpl?: typeof fetch } = {},
): Promise<{ posted: number; pending: number }> {
  const entries = (await readPendingTargetRevisions(h))
    .filter((entry) => entry.ownerId === h.userId).slice(0, TARGET_RETRY_LIMIT);
  let posted = 0;
  for (const entry of entries) {
    if (!(await readPendingTargetRevisions(h)).some((i) => i.requestId === entry.requestId)) continue;
    let result: TargetRevisionSet;
    try {
      result = await postRevisionSet(h, bodyToReplay(entry), options.fetchImpl ?? fetch);
    } catch (e) {
      rethrowAccountChanged(e);
      if (isFinalRefusal(e)) await cancelPendingTargetRevision(entry.requestId, h);
      continue;
    }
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
