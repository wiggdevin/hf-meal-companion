import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobResponse } from "@/lib/api-types";
import { coachEnabled } from "@/lib/capabilities";
import { HttpError } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { BUDGET_MS, HARD_STOP_MS, listOf, markPass, sweep } from "@/lib/server/job-cursor";
import { runWithinBudget } from "@/lib/server/job-sweep";
import { accountIds, claimLock, releaseLock } from "@/lib/server/jobs";
import { isCalendarDate } from "@/lib/server/validate";

type Admin = SupabaseClient;

export const NO_STORE = { "Cache-Control": "no-store" } as const;
export const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" } as const;

export const noStoreJson = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: NO_STORE });
export const privateNoStoreJson = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: PRIVATE_NO_STORE });
export const noContent = (): Response => new Response(null, { status: 204 });

export type RouteOpts = {
  cacheControl?: string;
  retryAfter?: number;
  wwwAuthenticate?: string;
  onError?: (e: unknown) => Response | null;
};

/** Executes a route handler and applies consistent error, Cache-Control, Retry-After, and auth headers. */
export async function runRoute(fn: () => Promise<Response>, opts?: RouteOpts): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    const custom = opts?.onError?.(e);
    let res = custom ?? jsonError(e);
    if (opts?.retryAfter !== undefined && res.status === 429) {
      const headers = new Headers(res.headers);
      headers.set("retry-after", String(opts.retryAfter));
      res = new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }
    if (opts?.wwwAuthenticate && res.status === 401) {
      res.headers.set("WWW-Authenticate", opts.wwwAuthenticate);
    }
    if (opts?.cacheControl) res.headers.set("Cache-Control", opts.cacheControl);
    return res;
  }
}

export const runNoStore = (fn: () => Promise<Response>): Promise<Response> =>
  runRoute(fn, { cacheControl: "no-store" });
export const runPrivateNoStore = (fn: () => Promise<Response>): Promise<Response> =>
  runRoute(fn, { cacheControl: "private, no-store" });

export function assertCoachEnabled(): void {
  if (!coachEnabled()) throw new HttpError(404, "not_found", "No such route.");
}

export function assertCronSecret(ok: boolean): void {
  if (!ok) throw new HttpError(401, "unauthorized", "bad cron secret");
}

export function assertUuidParam(id: string, message: string): void {
  if (!z.uuid().safeParse(id).success) throw new HttpError(400, "bad_request", message);
}

export function dateRangeOf(req: Request): { from: string; to: string } {
  const { searchParams } = new URL(req.url);
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  if (!isCalendarDate(from) || !isCalendarDate(to)) {
    throw new HttpError(400, "bad_request", "from and to must be dates (YYYY-MM-DD).");
  }
  return { from, to };
}

/** Streams up to `maxBytes` of request text; cancels and throws 413 as soon as the limit is exceeded. */
export async function readLimited(req: Request, maxBytes: number, message?: string): Promise<string> {
  const tooLarge = () => new HttpError(413, "too_large", message ?? `Body over ${maxBytes} bytes.`);
  const declared = req.headers.get("content-length");
  if (declared !== null && !(Number(declared) <= maxBytes)) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function rpcNumber(
  admin: Admin,
  fn: string,
  args: Record<string, unknown> = {},
  mode: "count" | "finite" = "finite",
): Promise<number> {
  const { data, error } = await admin.rpc(fn, args);
  if (error) throw new HttpError(500, "internal", `${fn} failed`, { cause: error });
  const n = Number(data);
  const valid = mode === "count" ? Number.isInteger(n) && n >= 0 : Number.isFinite(n);
  if (!valid) {
    throw new HttpError(500, "internal", mode === "count" ? `${fn} returned no count` : `${fn} returned no number`);
  }
  return n;
}

/** Runs bounded sequential `<fn>(p_max)` purge passes within the shared cron time budget. */
export async function runPurgePasses(
  admin: Admin,
  startedAt: number,
  fn: string,
  passMax: number,
  label: string,
): Promise<Response> {
  let purged = 0;
  let more = true;
  async function* passes(): AsyncGenerator<string> {
    for (let n = 1; more; n += 1) yield String(n);
  }
  const outcome = await runWithinBudget({
    items: passes(), keyOf: (pass) => pass, concurrency: 1,
    deadline: startedAt + BUDGET_MS, hardStop: startedAt + HARD_STOP_MS,
    work: async () => {
      const deleted = await rpcNumber(admin, fn, { p_max: passMax }, "count");
      purged += deleted;
      if (deleted < passMax) more = false;
    },
    onError: (_pass, error) => {
      more = false;
      console.error(`${label} pass failed`, {
        code: (error as { cause?: { code?: string } })?.cause?.code ?? "unknown",
      });
    },
  });
  if (outcome.failed > 0 && purged === 0) throw new HttpError(500, "internal", `${label} failed`);
  const incomplete = more || outcome.failed > 0;
  if (incomplete) console.warn(`${label} stopped early; the next run continues`, { purged });
  return Response.json({ purged, passes: outcome.started, ...(incomplete ? { incomplete: true } : {}) });
}

/** Resolves with `work`, or rejects at `hardStop` after calling `onStop`. */
export async function beforeHardStop<T>(
  work: Promise<T>,
  hardStop: number,
  what: string,
  onStop: () => void = () => undefined,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onStop();
      work.catch(() => undefined);
      reject(new Error(`${what} was still running at the hard stop`));
    }, Math.max(0, hardStop - Date.now()));
  });
  try {
    return await Promise.race([work, stopped]);
  } finally {
    clearTimeout(timer);
  }
}

type UserJobOpts<M> = {
  admin: Admin;
  job: string;
  period: string;
  restart: boolean;
  startedAt: number;
  concurrency: number;
  logLabel: string;
  resolveKey?: (userId: string, passStartedAt: Date) => Promise<{ runKey: string; meta: M }>;
  work: (userId: string, passStartedAt: Date, meta: M) => Promise<{
    status: "ok" | "error";
    detail?: unknown;
    retry?: boolean;
  }>;
};

/** Runs a budgeted, keyset-paged per-account cron job with lock claiming, error release, and pass tracking. */
export async function runAccountSweepJob<M = undefined>(opts: UserJobOpts<M>): Promise<Response> {
  const { admin, job, period, restart, startedAt, concurrency, logLabel } = opts;
  const out: JobResponse = { ran: 0, skipped: 0, errors: 0 };
  const pass = await sweep(admin, {
    job, period, restart,
    list: (after) => accountIds(admin, after), byKeys: listOf, keyOf: (userId) => userId,
    concurrency, deadline: startedAt + BUDGET_MS, hardStop: startedAt + HARD_STOP_MS,
    work: async (userId, { passStartedAt }) => {
      let hasLock = false;
      let runKey = period;
      try {
        const ctx = opts.resolveKey ? await opts.resolveKey(userId, passStartedAt) : undefined;
        runKey = ctx?.runKey ?? period;
        const lock = await claimLock(admin, job, userId, runKey);
        if (lock !== "taken") {
          out.skipped += 1;
          return lock === "done" ? "skip" : "retry";
        }
        hasLock = true;
        const result = await opts.work(userId, passStartedAt, ctx?.meta as M);
        await releaseLock(admin, job, userId, runKey, result.status, result.detail);
        if (result.status === "error") out.errors += 1;
        else out.ran += 1;
        return result.retry ?? result.status === "error" ? "retry" : "ok";
      } catch (e) {
        if (hasLock) {
          await releaseLock(admin, job, userId, runKey, "error", {
            message: e instanceof Error ? e.message : "unknown",
          });
        }
        console.error(`${logLabel} job failed for user`, { userId, error: e });
        out.errors += 1;
        return "retry";
      }
    },
    onError: (userId, error) => {
      out.errors += 1;
      console.error(`${logLabel} job failed for user`, { userId, error });
    },
  });
  markPass(out, pass);
  return Response.json(out);
}
