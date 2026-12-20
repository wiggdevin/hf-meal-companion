import { randomUUID } from "node:crypto";
import type { adminClient } from "@/lib/server/admin";
import { runWithinBudget, type BudgetedRun, type RunOutcome } from "@/lib/server/job-sweep";

type Admin = ReturnType<typeof adminClient>;
export const LEASE_SECONDS = 360;
export const MAX_RETRY_KEYS = 2_000;
export const BUDGET_MS = 240_000;
export const HARD_STOP_MS = 285_000;
export type PassState = { after: string | null; listed: boolean; retry: string[]; relist: boolean; done: boolean; startedAt: Date };
type Claim = { kind: "claimed"; state: PassState } | { kind: "busy" } | { kind: "unavailable" };

function parseState(row: unknown): PassState | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const startedAt = new Date(String(r.pass_started_at));
  if (typeof r.listed !== "boolean" || typeof r.done !== "boolean" || typeof r.relist !== "boolean"
    || !Array.isArray(r.retry_keys) || Number.isNaN(startedAt.getTime())) return null;
  return { after: typeof r.after_key === "string" ? r.after_key : null, listed: r.listed, done: r.done, relist: r.relist,
    startedAt, retry: r.retry_keys.filter((k): k is string => typeof k === "string") };
}
export async function claimPass(admin: Admin, job: string, period: string, owner: string, restart: boolean): Promise<Claim> {
  try {
    const { data, error } = await admin.rpc("claim_job_cursor", {
      p_job: job, p_period: period, p_owner: owner, p_lease_seconds: LEASE_SECONDS, p_restart: restart });
    if (error) throw new Error(error.message);
    if (Array.isArray(data) && data.length === 0) return { kind: "busy" };
    const state = parseState(Array.isArray(data) ? data[0] : data);
    if (!state) throw new Error("claim_job_cursor returned no readable state");
    return { kind: "claimed", state };
  } catch (e) {
    console.error("job cursor claim failed; this run walks the whole listing", { job, period, error: e instanceof Error ? e.message : "unknown" });
    return { kind: "unavailable" };
  }
}
async function writePass(admin: Admin, job: string, period: string, owner: string, state: Omit<PassState, "startedAt">) {
  const { data, error } = await admin.from("job_cursors").update({
    after_key: state.after, listed: state.listed, retry_keys: state.retry, relist: state.relist,
    done: state.done, lease_owner: null, lease_until: null, updated_at: new Date().toISOString(),
  }).eq("job", job).eq("period", period).eq("lease_owner", owner).select("job");
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) === 1 ? "saved" : "lost";
}
export async function savePass(admin: Admin, job: string, period: string, owner: string, state: Omit<PassState, "startedAt">) {
  try {
    if (await writePass(admin, job, period, owner, state) === "lost") console.error("job cursor lease lost; this run's progress was not saved", { job, period });
  } catch (e) { console.error("job cursor save failed; the next run repeats this one", { job, period, error: e instanceof Error ? e.message : "unknown" }); }
}
export async function savePassConfirmed(admin: Admin, job: string, period: string, owner: string, state: Omit<PassState, "startedAt">) {
  if (await writePass(admin, job, period, owner, state) === "lost") throw new Error("job cursor lease lost; this run's progress was not saved");
}
export type SweepOptions<T> = Omit<BudgetedRun<T>, "items" | "work"> & {
  job: string; period: string; list: (after: string | null) => AsyncIterable<T>;
  byKeys: (keys: string[]) => AsyncIterable<T>; restart?: boolean;
  work: (item: T, pass: { passStartedAt: Date }) => Promise<"ok" | "skip" | "retry" | void>;
};
export type SweepResult = RunOutcome & { alreadyDone: boolean; busy: boolean; passDone: boolean };
const idle = (extra: Partial<SweepResult>): SweepResult => ({
  started: 0, failed: 0, cursor: null, complete: false, retry: [], alreadyDone: false, busy: false, passDone: false, ...extra });
export async function sweep<T>(admin: Admin, options: SweepOptions<T>): Promise<SweepResult> {
  const { job, period, list, byKeys, restart = false, work, ...run } = options;
  const owner = randomUUID();
  const claim = await claimPass(admin, job, period, owner, restart);
  if (claim.kind === "busy") return idle({ busy: true });
  const leased = claim.kind === "claimed";
  const state: PassState = leased ? claim.state : { after: null, listed: false, retry: [], relist: false, done: false, startedAt: new Date() };
  if (state.done) { await savePass(admin, job, period, owner, state); return idle({ alreadyDone: true, complete: true, passDone: true }); }
  const pass = { passStartedAt: state.startedAt };
  const retryPhase = state.listed;
  const keys = retryPhase ? state.retry : [];
  const outcome = await runWithinBudget({ ...run, items: retryPhase ? byKeys(keys) : list(state.after), work: (item) => work(item, pass) });
  let next: Omit<PassState, "startedAt">;
  if (retryPhase) {
    const left = [...new Set([...outcome.retry, ...keys.slice(outcome.complete ? keys.length : keys.indexOf(outcome.cursor ?? "") + 1)])];
    next = { after: state.after, listed: true, retry: left, relist: false, done: left.length === 0 };
  } else {
    let retry = [...new Set([...state.retry, ...outcome.retry])]; let relist = state.relist;
    if (retry.length > MAX_RETRY_KEYS) {
      console.error(`job ${job} pass ${period}: retry queue overflow; it will list again`, { queued: retry.length, limit: MAX_RETRY_KEYS });
      retry = []; relist = true;
    }
    next = outcome.complete && relist ? { after: null, listed: false, retry: [], relist: false, done: false }
      : { after: outcome.cursor ?? state.after, listed: outcome.complete, retry, relist, done: outcome.complete && retry.length === 0 };
  }
  if (leased) await savePass(admin, job, period, owner, next);
  if (!next.done) console.warn(`job ${job} pass ${period} is not finished`, {
    phase: retryPhase ? "retry" : "listing", started: outcome.started, listed: next.listed,
    retryQueued: next.retry.length, stoppedAtBudget: !outcome.complete, stalledPage: outcome.stalled === true });
  if (outcome.listError !== undefined) throw outcome.listError;
  return { ...outcome, alreadyDone: false, busy: false, passDone: next.done };
}
export const utcDate = (now: Date = new Date()): string => now.toISOString().slice(0, 10);
export async function* listOf<T>(items: readonly T[]): AsyncGenerator<T> { yield* items; }
export function markPass(out: { incomplete?: true; busy?: true }, pass: SweepResult): void {
  if (pass.busy) out.busy = true; else if (!pass.passDone) out.incomplete = true;
}
