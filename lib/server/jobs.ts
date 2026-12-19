import { timingSafeEqual } from "node:crypto";
import { healthTimeZone } from "@/lib/health/contract";
import type { adminClient } from "@/lib/server/admin";
import { keysetRows } from "@/lib/server/job-sweep";

type Admin = ReturnType<typeof adminClient>;
export const DEFAULT_TZ = "UTC";
const STALE_LOCK_MS = 15 * 60 * 1000;
export const WEEKLY_REVIEW_LOCAL_HOUR = 18;
export type LockClaim = "taken" | "done" | "busy" | "failed";
export const localDateIn = (tz: string, now = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
export function mondayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const at = Date.UTC(y, m - 1, d);
  const dow = new Date(at).getUTCDay();
  return new Date(at - (dow === 0 ? 6 : dow - 1) * 86_400_000).toISOString().slice(0, 10);
}
export function cronSecretOk(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const header = req.headers.get("authorization") ?? "";
  const a = Buffer.from(header.startsWith("Bearer ") ? header.slice(7).trim() : "");
  const b = Buffer.from(expected);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
async function* settingsRows<R extends { user_id: string }, U>(admin: Admin, select: string, after: string | null, map: (row: R) => U): AsyncGenerator<U> {
  for await (const row of keysetRows<R>((last, size) => {
    let q = admin.from("user_settings").select(select).not("user_id", "is", null);
    if (last !== null) q = q.gt("user_id", last);
    return q.order("user_id", { ascending: true }).range(0, size - 1) as unknown as PromiseLike<{ data: R[] | null; error: { message: string } | null }>;
  }, (r) => r.user_id, after)) yield map(row);
}
export const accountIds = (admin: Admin, after: string | null = null) =>
  settingsRows<{ user_id: string }, string>(admin, "user_id", after, (r) => r.user_id);
export const accountZones = (admin: Admin, after: string | null = null) =>
  settingsRows<{ user_id: string; time_zone?: string | null }, { userId: string; timeZone: string }>(
    admin, "user_id, time_zone", after, (r) => ({ userId: r.user_id, timeZone: healthTimeZone(null, r.time_zone ?? null, process.env.HEALTH_TZ ?? DEFAULT_TZ) }));
async function tryClaimRow(
  admin: Admin, job: string, userId: string, runKey: string, staleBefore: string,
  opts: { reclaimErrors?: boolean; reclaimStale?: boolean } = {},
): Promise<boolean> {
  const { error } = await admin.from("job_runs").insert({ job, user_id: userId, run_key: runKey, status: "running" }).select("job");
  if (!error) return true;
  if ((error as { code?: string }).code !== "23505") throw error;
  const reclaimable = [(opts.reclaimErrors ?? true) ? "status.eq.error" : null,
    (opts.reclaimStale ?? true) ? `and(status.eq.running,started_at.lt."${staleBefore}")` : null].filter((c): c is string => c !== null);
  if (reclaimable.length === 0) return false;
  const { data, error: err } = await admin.from("job_runs").update({ status: "running", started_at: new Date().toISOString(), finished_at: null, detail: null })
    .eq("job", job).eq("user_id", userId).eq("run_key", runKey).or(reclaimable.join(",")).select("job");
  if (err) throw err;
  return (data?.length ?? 0) > 0;
}
export async function claimLock(admin: Admin, job: string, userId: string, runKey: string, opts: { reclaimErrors?: boolean; reclaimStale?: boolean } = {}): Promise<LockClaim> {
  const staleBefore = new Date(Date.now() - STALE_LOCK_MS).toISOString();
  if (await tryClaimRow(admin, job, userId, runKey, staleBefore, opts)) return "taken";
  const { data: held, error: readErr } = await admin.from("job_runs").select("status, started_at").match({ job, user_id: userId, run_key: runKey });
  if (readErr) throw readErr;
  const row = ((held ?? []) as { status?: string; started_at?: string }[])[0];
  if (row?.status === "ok") return "done";
  if (row?.status === "error" || (row?.status === "running" && row.started_at !== undefined && Date.parse(row.started_at) < Date.parse(staleBefore))) return "failed";
  return "busy";
}
export const takeLock = (admin: Admin, job: string, userId: string, runKey: string) =>
  tryClaimRow(admin, job, userId, runKey, new Date(Date.now() - STALE_LOCK_MS).toISOString());
export async function releaseLock(admin: Admin, job: string, userId: string, runKey: string, status: "ok" | "error", detail?: unknown) {
  const write = async () => ((await admin.from("job_runs").update({ status, finished_at: new Date().toISOString(), detail: detail ?? null })
    .eq("job", job).eq("user_id", userId).eq("run_key", runKey)) as { error?: { message?: string } | null } | undefined)?.error ?? null;
  if (!(await write())) return;
  const second = await write();
  if (!second) return;
  console.error("JOB LOCK RELEASE FAILED twice; the row stays 'running'", { job, userId, runKey, status, error: second.message ?? "unknown" });
  throw new Error(`could not record ${job} ${status} for ${runKey}`);
}
export const weekStartOf = (now: Date = new Date(), userTimeZone?: string | null) =>
  mondayOf(localDateIn(healthTimeZone(null, userTimeZone, process.env.HEALTH_TZ ?? DEFAULT_TZ), now));
export function weekJustEnding(timeZone: string, instant: Date): string {
  const [y, m, d] = localDateIn(timeZone, instant).split("-").map(Number);
  return mondayOf(new Date(Date.UTC(y, m - 1, d) - 86_400_000).toISOString().slice(0, 10));
}
export const todayIso = (now: Date = new Date(), userTimeZone?: string | null) =>
  localDateIn(healthTimeZone(null, userTimeZone, process.env.HEALTH_TZ ?? DEFAULT_TZ), now);
function localSundayHour(now: Date, timeZone: string): number | null {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  return parts.find((p) => p.type === "weekday")?.value === "Sun" ? Number(parts.find((p) => p.type === "hour")?.value) : null;
}
export const inWeeklyReviewWindow = (now: Date, timeZone: string) => localSundayHour(now, timeZone) === WEEKLY_REVIEW_LOCAL_HOUR;
export const weeklyReviewDue = (now: Date, timeZone: string) => {
  const hour = localSundayHour(now, timeZone); return hour !== null && hour >= WEEKLY_REVIEW_LOCAL_HOUR;
};
