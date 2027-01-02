/** POST /api/health/oura/start — binds OAuth state for the session user and returns the Oura URL. */
import { healthIngestEnabled } from "@/lib/capabilities";
import { safeReturnTo } from "@/lib/health/oura-return";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { startOura } from "@/lib/server/oura";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { readLimited, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    if (!healthIngestEnabled()) throw new HttpError(503, "unavailable", "Health ingest is off.");
    const { userId } = await requireUser(req);
    await enforceRateLimit(`health:oura:start:${userId}`, 10, 3600);
    const raw = await readLimited(req, 1024, "Body too large.");
    let requested: unknown, spo2 = false, workout = false;
    if (raw) {
      try {
        const body: unknown = JSON.parse(raw);
        if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("invalid body");
        requested = (body as { returnTo?: unknown }).returnTo;
        if ("spo2" in body && typeof body.spo2 !== "boolean") throw new Error("invalid opt-in");
        spo2 = "spo2" in body && body.spo2 === true;
        if ("workout" in body && typeof body.workout !== "boolean") throw new Error("invalid opt-in");
        workout = "workout" in body && body.workout === true;
      } catch { throw new HttpError(400, "bad_request", "Invalid request body."); }
    }
    const returnTo = requested === undefined ? "/settings" : safeReturnTo(requested, new URL(req.url).origin);
    if (!returnTo) throw new HttpError(400, "bad_request", "Invalid return path.");
    const { url } = !spo2 && !workout && returnTo === "/settings"
      ? await startOura(adminClient(), userId)
      : await startOura(adminClient(), userId, new Date(), returnTo, spo2, workout);
    return Response.json({ url });
  });
}
