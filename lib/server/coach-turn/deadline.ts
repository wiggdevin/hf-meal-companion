/** Real wall-clock deadline races, deferred result settling, and after-response scheduling. */
import { after } from "next/server";
import type { TurnStep } from "@/lib/coach/turn";
import { ASSISTANT_NAME } from "@/lib/brand";

export type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
export const LATE = Symbol("late"), AI_CALL_LOOKUP_GRACE_MS = 500;
export const TIMEOUT_MESSAGE = `${ASSISTANT_NAME} did not answer in time. Try again.`;
export const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
export const unwrap = <T>(s: Settled<T>): T => { if (!s.ok) throw s.error; return s.value; };

/** Races work against `deadlineAt` (epoch ms), returning `LATE` without starting if already past. */
export async function beforeDeadline<T>(start: () => Promise<T>, deadlineAt: number): Promise<T | typeof LATE> {
  const budgetMs = deadlineAt - Date.now();
  if (budgetMs <= 0) return LATE;
  const work = start();
  void work.catch(() => undefined);
  let timer!: ReturnType<typeof setTimeout>;
  const late = new Promise<typeof LATE>((resolve) => { timer = setTimeout(() => resolve(LATE), budgetMs); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

export const withWallClock = (start: () => Promise<TurnStep>, budgetMs: number): Promise<TurnStep> =>
  beforeDeadline(start, Date.now() + budgetMs).then((r) => r === LATE ? { kind: "abort", reason: "wall_clock" } : r);

export function afterResponse(task: () => Promise<unknown>): void {
  const run = () => task().catch(() => undefined);
  try { after(run); } catch { void run(); }
}
