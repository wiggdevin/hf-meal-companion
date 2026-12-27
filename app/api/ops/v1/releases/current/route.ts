/** GET /api/ops/v1/releases/current — which build answers here, and whether it can reach its membership tables. */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const READY_TIMEOUT_MS = 2_000;

/** Null outside a deployment made from a commit. */
function buildIdentity(): { commitSha: string; environment: "preview" | "production" } | null {
  const commitSha = process.env.VERCEL_GIT_COMMIT_SHA ?? "", environment = process.env.VERCEL_ENV;
  if (!/^[0-9a-f]{40}$/.test(commitSha)) return null;
  return environment === "production" || environment === "preview" ? { commitSha, environment } : null;
}

/** Reads no row: only whether the newest table this code needs is there and answers in time. */
async function ready(): Promise<boolean> {
  try {
    const { error } = await adminClient().from("billing_events").select("event_ref", { head: true }).limit(1)
      .abortSignal(AbortSignal.timeout(READY_TIMEOUT_MS));
    if (error) console.error("release check: database not ready", { code: error.code });
    return !error;
  } catch (e) {
    console.error("release check: database not ready", { error: e instanceof Error ? e.name : "unknown" });
    return false;
  }
}

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "release.read");
    await enforceRateLimit(`ops-release:ip:${requestIp(req)}`, 60, 60);
    const build = buildIdentity();
    if (!build) throw new HttpError(503, "release_unknown", "This build has no release identity.");
    // The caller refuses an answer with any other field.
    return noStoreJson({ version: 1, ...build, ready: await ready(), observedAt: new Date().toISOString() });
  });
}
