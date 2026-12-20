/** GET /api/health — unauthenticated DB liveness check (edge-cached 10 s when healthy). */
import { adminClient } from "@/lib/server/admin";
import { jsonError } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 5;

const NO_STORE = { "cache-control": "no-store" };
const EDGE_CACHED = { "cache-control": "public, max-age=0, s-maxage=10" };

async function pingDb(): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve(false); }, 2_000);
  });
  const ping = (async () => {
    const { error } = await adminClient().from("catalog_versions")
      .select("id", { head: true }).limit(1).abortSignal(controller.signal);
    if (error) console.error("health: db ping failed", { code: error.code, message: error.message });
    return !error;
  })().catch((e: unknown) => {
    console.error("health: db ping threw", e instanceof Error ? e.message : String(e));
    return false;
  });
  try { return await Promise.race([ping, late]); } finally { clearTimeout(timer); }
}

export async function GET(req: Request): Promise<Response> {
  try {
    await enforceRateLimit(`health:ip:${req.headers.get("x-real-ip") ?? "unknown"}`, 60, 60);
  } catch (e) {
    const limited = jsonError(e);
    limited.headers.set("cache-control", "no-store");
    return limited;
  }
  const dbOk = await pingDb();
  return Response.json(
    { ok: dbOk, db: dbOk ? "ok" : "down", version: process.env.VERCEL_GIT_COMMIT_SHA || null },
    { status: dbOk ? 200 : 503, headers: dbOk ? EDGE_CACHED : NO_STORE },
  );
}
