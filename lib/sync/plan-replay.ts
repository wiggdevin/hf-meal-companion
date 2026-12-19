/** Resumable one-time replay watermark for `plan_days` rows consumed before projection fixes. */
import { getMeta, putMeta, type AccountHandle } from "./idb";
import type { ChangeRow } from "./types";

export const PLAN_REPLAY_KEY = "plan_days_replay";
export const PLAN_REPLAY_VERSION = 1;

export type PlanReplay =
  | { version: number; done: true }
  | { version: number; done: false; cursor: number; through: number };

function valid(value: unknown): value is PlanReplay {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (typeof v.version !== "number") return false;
  return v.done === true || (v.done === false && typeof v.cursor === "number" && typeof v.through === "number" && v.cursor >= 0 && v.through >= 0);
}

export async function pendingPlanReplay(
  h: AccountHandle, storedCursor: number,
): Promise<Extract<PlanReplay, { done: false }> | null> {
  const saved = await getMeta<unknown>(h, PLAN_REPLAY_KEY);
  if (valid(saved) && saved.version >= PLAN_REPLAY_VERSION) return saved.done ? null : saved;
  if (storedCursor <= 0) { await finishPlanReplay(h); return null; }
  const fresh = { version: PLAN_REPLAY_VERSION, done: false as const, cursor: 0, through: storedCursor };
  await putMeta(h, PLAN_REPLAY_KEY, fresh);
  return fresh;
}

export const savePlanReplay = (h: AccountHandle, replay: Extract<PlanReplay, { done: false }>) =>
  replay.cursor >= replay.through ? finishPlanReplay(h) : putMeta(h, PLAN_REPLAY_KEY, replay);

export const finishPlanReplay = (h: AccountHandle) =>
  putMeta(h, PLAN_REPLAY_KEY, { version: PLAN_REPLAY_VERSION, done: true });

export function newestPlanDays(changes: readonly ChangeRow[], through: number): ChangeRow[] {
  const newest = new Map<string, ChangeRow>();
  for (const change of changes) {
    if (change.entity !== "plan_days" || change.seq > through) continue;
    const held = newest.get(change.entity_key);
    if (!held || held.seq < change.seq) newest.set(change.entity_key, change);
  }
  return [...newest.values()].sort((a, b) => a.seq - b.seq);
}
