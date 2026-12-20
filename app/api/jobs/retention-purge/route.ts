/** GET|POST /api/jobs/retention-purge — daily bounded retention purge across growing log/history tables. */
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { BUDGET_MS, HARD_STOP_MS } from "@/lib/server/job-cursor";
import { runWithinBudget } from "@/lib/server/job-sweep";
import { cronSecretOk } from "@/lib/server/jobs";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCronSecret, rpcNumber, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PASS_MAX = 5_000;
const COUNT_MS = 15_000;
const REPORT_END_MS = 290_000;
const RETENTION_TABLES = ["client_timings", "ai_calls", "job_runs", "recipe_plan_previews"] as const;
type Table = (typeof RETENTION_TABLES)[number];
type TableResult = { purged: number; passes: number; before: number | null; after: number | null; incomplete?: true };

async function rowCount(admin: ReturnType<typeof adminClient>, table: Table, until: number): Promise<number | null> {
  const ms = Math.min(COUNT_MS, until - Date.now());
  if (ms <= 0) return null;
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => { abort.abort(); resolve(null); }, ms);
  });
  const read = (async () => {
    try {
      const { count, error } = await admin.from(table).select("*", { count: "exact", head: true }).abortSignal(abort.signal);
      return !error && typeof count === "number" ? count : null;
    } catch { return null; }
  })();
  try { return await Promise.race([read, late]); } finally { clearTimeout(timer); }
}

async function run(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return runRoute(async () => {
    assertCronSecret(cronSecretOk(req));
    await enforceRateLimit("jobs:retention-purge", 12, 3600);
    const admin = adminClient();
    const state = Object.fromEntries(RETENTION_TABLES.map((t) => [t,
      { purged: 0, passes: 0, more: true, failed: false }])) as Record<Table,
      { purged: number; passes: number; more: boolean; failed: boolean }>;
    const reportEnd = startedAt + REPORT_END_MS;
    const before = await Promise.all(RETENTION_TABLES.map((t) => rowCount(admin, t, reportEnd)));
    async function* passes(): AsyncGenerator<{ table: Table; n: number }> {
      for (const table of RETENTION_TABLES) {
        for (let n = 1; state[table].more; n += 1) yield { table, n };
      }
    }
    const outcome = await runWithinBudget({
      items: passes(), keyOf: (p) => `${p.table}:${p.n}`, concurrency: 1,
      deadline: startedAt + BUDGET_MS, hardStop: startedAt + HARD_STOP_MS,
      work: async ({ table }) => {
        state[table].passes += 1;
        const deleted = await rpcNumber(admin, `${table}_purge`, { p_max: PASS_MAX }, "count");
        state[table].purged += deleted;
        if (deleted < PASS_MAX) state[table].more = false;
      },
      onError: ({ table }, error) => {
        state[table].more = false;
        state[table].failed = true;
        console.error("retention purge pass failed", {
          table, code: (error as { cause?: { code?: string } })?.cause?.code ?? "unknown",
        });
      },
    });
    const after = await Promise.all(RETENTION_TABLES.map((t) => rowCount(admin, t, reportEnd)));
    const tables = {} as Record<Table, TableResult>;
    let purged = 0;
    RETENTION_TABLES.forEach((t, i) => {
      const s = state[t];
      purged += s.purged;
      tables[t] = { purged: s.purged, passes: s.passes, before: before[i], after: after[i],
        ...(s.more || s.failed ? { incomplete: true as const } : {}) };
    });
    if (outcome.failed > 0 && purged === 0) throw new HttpError(500, "internal", "retention purge failed");
    const incomplete = RETENTION_TABLES.some((t) => tables[t].incomplete);
    if (incomplete) console.warn("retention purge stopped early; the next run continues", { purged });
    return Response.json({ purged, passes: outcome.started, tables, ...(incomplete ? { incomplete: true } : {}) });
  });
}

export const GET = run;
export const POST = run;
