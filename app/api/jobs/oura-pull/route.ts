/** GET|POST /api/jobs/oura-pull — daily cron pulling two days of Oura data per active source. */
import { healthIngestEnabled } from "@/lib/capabilities";
import type { OuraPullResponse } from "@/lib/health/contract";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { BUDGET_MS, HARD_STOP_MS, sweep, utcDate } from "@/lib/server/job-cursor";
import { keysetRows } from "@/lib/server/job-sweep";
import { claimLock, cronSecretOk, releaseLock } from "@/lib/server/jobs";
import { pullTwoDays, type OuraSourceRow } from "@/lib/server/oura";
import { chunk } from "@/lib/server/paged-read";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const JOB_NAME = "oura-pull";
const SOURCE_COLUMNS = "id, user_id, oauth";

async function* sourcesById(admin: ReturnType<typeof adminClient>, ids: string[]): AsyncGenerator<OuraSourceRow> {
  for (const batch of chunk(ids)) {
    const { data, error } = await admin.from("health_sources").select(SOURCE_COLUMNS)
      .eq("kind", "oura").is("revoked_at", null).in("id", batch).order("id", { ascending: true });
    if (error) throw new Error(error.message);
    yield* (data ?? []) as OuraSourceRow[];
  }
}

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:oura-pull", 10, 3600);
    if (!healthIngestEnabled()) {
      return Response.json({ users: 0, sources: 0, results: [] } satisfies OuraPullResponse);
    }
    const admin = adminClient();
    const localDate = utcDate(new Date(startedAt));
    const results: OuraPullResponse["results"] = [];
    const pass = await sweep(admin, {
      job: JOB_NAME, period: localDate, restart: req.method === "POST",
      list: (after) => keysetRows<OuraSourceRow>((last, size) => {
        let q = admin.from("health_sources").select(SOURCE_COLUMNS).eq("kind", "oura").is("revoked_at", null);
        if (last !== null) q = q.gt("id", last);
        return q.order("id", { ascending: true }).range(0, size - 1);
      }, (s) => s.id, after),
      byKeys: (ids) => sourcesById(admin, ids), keyOf: (s) => s.id,
      concurrency: 6, deadline: startedAt + BUDGET_MS, hardStop: startedAt + HARD_STOP_MS,
      work: async (source) => {
        const lock = await claimLock(admin, JOB_NAME, source.user_id, localDate);
        if (lock !== "taken") return lock === "done" ? "skip" : "retry";
        try {
          const counts = await pullTwoDays(admin, source, localDate);
          results.push({ user_id: source.user_id, ...counts });
          await releaseLock(admin, JOB_NAME, source.user_id, localDate, "ok", counts);
          return "ok";
        } catch (e) {
          const message = e instanceof Error ? e.message : "unknown";
          results.push({ user_id: source.user_id, inserted: 0, updated: 0, skipped: 0, error: message });
          await releaseLock(admin, JOB_NAME, source.user_id, localDate, "error", { message });
          return "retry";
        }
      },
      onError: (source, error) => {
        results.push({ user_id: source.user_id, inserted: 0, updated: 0, skipped: 0,
          error: error instanceof Error ? error.message : "unknown" });
        console.error("oura pull failed for source", { sourceId: source.id, error });
      },
    }).catch((e: unknown) => {
      console.error("oura pull could not list sources", { error: e });
      throw new HttpError(500, "internal", "could not list Oura sources");
    });
    return Response.json({
      users: new Set(results.map((r) => r.user_id)).size, sources: results.length, results,
      ...(pass.busy ? { busy: true as const } : pass.passDone ? {} : { incomplete: true as const }),
    } satisfies OuraPullResponse);
  });
}

export const GET = POST;
