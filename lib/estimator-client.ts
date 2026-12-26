"use client";
/** Client estimator cache (localStorage) and online-only proposal approval. */
import { jsonInit, readBodyOrEmpty } from "@/lib/client-http";
import { accountHandle, rethrowAccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { enqueue } from "@/lib/sync/outbox";
import { targetDayFor } from "@/lib/targets/revision";
import { targetRefusal } from "@/lib/targets/refusal";
import type { Entity, SyncOp } from "@/lib/sync/types";
import type { DecideResponse, ExpenditureResponse, ProposalSummary, TargetsRequest, TargetsResponse } from "@/lib/api-types";
export const EXPENDITURE_CACHE_NAME = "expenditure";
export const PROPOSALS_CACHE_NAME = "proposals";
export const MIN_WEIGH_INS_FOR_TREND = 20;
export const PULL_ONLY_ENTITIES: ReadonlySet<Entity> = new Set<Entity>(["target_profiles", "target_proposals"]);
export class PullOnlyEntityError extends Error {
  constructor(public readonly entity: Entity) {
    super(`${entity} is pull-only — the server writes it and the client never queues an op`);
    this.name = "PullOnlyEntityError";
  }
}
export class ProposalRefusedError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message); this.name = "ProposalRefusedError";
  }
}
export async function enqueueGuarded(h: AccountHandle, op: SyncOp): Promise<ReturnType<typeof enqueue>> {
  if (PULL_ONLY_ENTITIES.has(op.entity)) throw new PullOnlyEntityError(op.entity);
  return enqueue(h, op);
}
export type Cached<T> = { asOf: string; value: T };
export type Fresh<T> = Cached<T> & { stale: boolean };
export function readCache<T>(h: AccountHandle, name: string): Cached<T> | null {
  try {
    const raw = readAccountItem(h, name), parsed = raw ? (JSON.parse(raw) as Cached<T>) : null;
    return typeof parsed?.asOf === "string" ? parsed : null;
  } catch { return null; }
}
export const writeCache = <T>(h: AccountHandle, name: string, value: T, asOf: string): void => {
  writeAccountItem(h, name, JSON.stringify({ asOf, value } satisfies Cached<T>));
};
async function fetchCached<T>(h: AccountHandle, name: string, url: string, fetchFn: typeof fetch = fetch): Promise<Fresh<T> | null> {
  const today = targetDayFor();
  try {
    const res = await accountFetch(h, url, { headers: { accept: "application/json" } }, { fetchImpl: fetchFn });
    if (!res.ok) throw new Error(String(res.status));
    const value = await accountJson<T>(h, res);
    writeCache(h, name, value, today);
    return { asOf: today, value, stale: false };
  } catch (e) {
    rethrowAccountChanged(e);
    const cached = readCache<T>(h, name);
    return cached ? { ...cached, stale: true } : null;
  }
}
export const fetchExpenditure = (h: AccountHandle, fetchFn: typeof fetch = fetch) =>
  fetchCached<ExpenditureResponse>(h, EXPENDITURE_CACHE_NAME, "/api/expenditure", fetchFn);
export const fetchProposals = (h: AccountHandle, fetchFn: typeof fetch = fetch) =>
  fetchCached<ProposalSummary[]>(h, PROPOSALS_CACHE_NAME, "/api/proposals?status=pending", fetchFn);
const REFUSAL_CODES = new Set(["below_floor", "kcal_mismatch", "invalid_macros", "profile_required", "stale_proposal", "conflict", "rate_not_eligible"]);
async function decideRefusal(h: AccountHandle, res: Response): Promise<Error> {
  const body = await readBodyOrEmpty<{ error?: unknown; message?: unknown }>(h, res);
  if (typeof body?.error === "string" && REFUSAL_CODES.has(body.error) && typeof body.message === "string" && body.message.length > 0) {
    return new ProposalRefusedError(res.status, body.error, body.message);
  }
  return new Error(`decide failed: ${res.status}`);
}
export async function decideProposalOnline(proposalId: string, decision: "approve" | "reject", fetchFn: typeof fetch = fetch): Promise<DecideResponse> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error("Needs a connection");
  const h = accountHandle();
  const res = await accountFetch(h, `/api/proposals/${proposalId}/decide`,
    jsonInit("POST", { decision, expectedStatus: "pending" }), { fetchImpl: fetchFn });
  if (res.status === 409) removeAccountItem(h, PROPOSALS_CACHE_NAME);
  if (!res.ok) throw await decideRefusal(h, res);
  removeAccountItem(h, PROPOSALS_CACHE_NAME);
  return accountJson<DecideResponse>(h, res);
}
export const shouldMountWeightTrend = (
  status: ExpenditureResponse["status"], weighInCount: number, phase: ExpenditureResponse["phase"] = null,
): boolean =>
  phase === "provisional" || phase === "adaptive" ? true
    : phase === "starting" ? false
    : status !== "burn_in" && weighInCount >= MIN_WEIGH_INS_FOR_TREND;
const isMacros = (v: unknown) => typeof v === "object" && v !== null
  && ["kcal", "protein", "fat", "carbs"].every((k) => {
    const n = (v as Record<string, unknown>)[k];
    return typeof n === "number" && Number.isFinite(n);
  });
const isTargetsResponse = (v: unknown): v is TargetsResponse => {
  const t = v as { id?: unknown; resolved?: { training?: unknown; rest?: unknown } | null } | null;
  return typeof t?.id === "string" && isMacros(t.resolved?.training) && isMacros(t.resolved?.rest);
};
export async function fetchTargets(fetchFn: typeof fetch = fetch): Promise<TargetsResponse | null> {
  const h = accountHandle();
  const res = await accountFetch(h, `/api/targets?date=${targetDayFor()}`,
    { headers: { accept: "application/json" } }, { fetchImpl: fetchFn });
  if (!res.ok) throw new Error(`fetch targets failed: ${res.status}`);
  const body = await accountJson<unknown>(h, res);
  if (typeof body === "object" && body !== null && "status" in body) {
    const { status, target } = body as { status: unknown; target?: unknown };
    if (status === "needs_profile") return null;
    if (status === "ready" && isTargetsResponse(target)) return target;
    throw new Error("fetch targets failed: unreadable answer");
  }
  if (isTargetsResponse(body)) return body;
  throw new Error("fetch targets failed: unreadable answer");
}
export async function postTargets(req: TargetsRequest, fetchFn: typeof fetch = fetch): Promise<TargetsResponse> {
  const h = accountHandle();
  const res = await accountFetch(h, "/api/targets", jsonInit("POST", req), { fetchImpl: fetchFn, budget: "commit" });
  if (!res.ok) {
    if (res.status >= 400 && res.status < 500) throw await targetRefusal(h, res);
    throw new Error(`save targets failed: ${res.status}`);
  }
  return accountJson<TargetsResponse>(h, res);
}
export function targetsToSheetInitial(t: TargetsResponse) {
  const kcalTrain = t.resolved.training.kcal;
  const kcalRest = t.resolved.rest.kcal;
  const grams = { proteinG: t.resolved.training.protein, fatG: t.resolved.training.fat, carbG: t.resolved.training.carbs };
  const proteinPct = Math.round((grams.proteinG * 4 / kcalTrain) * 100);
  const fatPct = Math.round((grams.fatG * 9 / kcalTrain) * 100);
  return { mode: t.mode, kcalTrain, kcalRest, grams, percent: { proteinPct, fatPct, carbPct: 100 - proteinPct - fatPct } };
}
export const visibleEstimate = (estimate: Fresh<ExpenditureResponse> | null): ExpenditureResponse | null =>
  process.env.NEXT_PUBLIC_ESTIMATOR_UI ? estimate?.value ?? null : null;
export const visibleProposal = (pendingProposal: Fresh<ProposalSummary[]> | null): ProposalSummary | null => {
  if (!process.env.NEXT_PUBLIC_ESTIMATOR_UI) return null;
  const first = pendingProposal?.value[0];
  return first?.status === "pending" ? first : null;
};
export const canOpenTargetsSheet = (targets: TargetsResponse | null): boolean => targets !== null;
