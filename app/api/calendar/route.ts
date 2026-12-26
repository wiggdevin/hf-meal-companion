/** Google Calendar of the signed-in person: is it connected (GET), connect it (POST, answers the page of Google), forget it (DELETE). */
import { z } from "zod";
import { safeReturnTo } from "@/lib/health/oura-return";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { assertCalendar, disconnectCalendar, readCalendarStatus, startCalendar } from "@/lib/server/google-calendar";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Start = z.object({ returnTo: z.string().max(512) }).strict();

export function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`calendar:read:${userId}`, 60, 60);
    return privateNoStoreJson(await readCalendarStatus(adminClient(), userId));
  });
}
export function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    assertCalendar();
    await enforceRateLimit(`calendar:start:${userId}`, 10, 3600);
    const returnTo = safeReturnTo((await readJson(req, Start, 1_024)).returnTo, new URL(req.url).origin);
    if (!returnTo) throw new HttpError(400, "bad_request", "Invalid return path.");
    return privateNoStoreJson(await startCalendar(adminClient(), userId, returnTo));
  });
}
export function DELETE(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`calendar:forget:${userId}`, 20, 3600);
    return privateNoStoreJson(await disconnectCalendar(adminClient(), userId));
  });
}
