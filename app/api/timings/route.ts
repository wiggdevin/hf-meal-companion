import { z } from "zod";
import { recordClientTimings } from "@/lib/server/client-timings";
import { TIMING_PATHS, TIMING_STEPS } from "@/lib/timing";
import { requireUser, readJson, enforceRateLimit, requestIp, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({
  rows: z.array(z.object({
    run_id: z.uuid(), path: z.enum(TIMING_PATHS), step: z.enum(TIMING_STEPS),
    ms: z.number().int().min(0).max(600_000), at: z.iso.datetime(), device: z.string().max(200).optional(),
  })).min(1).max(200),
});
export const POST = (req: Request) => route(async () => {
  await enforceRateLimit(`timings:ip:${requestIp(req)}`, 120, 60);
  const { userId } = await requireUser(req);
  await enforceRateLimit(`timings:user:${userId}`, 60, 60);
  const body = await readJson(req, Body, 8 * 1024);
  const code = await recordClientTimings(userId, body.rows.map((r) => ({ ...r, device: r.device ?? null })));
  if (code) console.error("client_timings insert failed", { userId, code });
  return new Response(null, { status: 202 });
});
