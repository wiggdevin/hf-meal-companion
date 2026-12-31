/** PATCH/DELETE /api/health/sleep/[id] — optimistic-rev change or soft delete of one typed night. */
import { z } from "zod";
import { ianaTimeZoneSchema } from "@/lib/health/contract";
import { MAX_SLEEP_MINUTES, type SleepPatch } from "@/lib/health/workouts";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { deleteManualSleep, updateManualSleep } from "@/lib/server/workouts";
import { noContent, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };
// Here and not with the other bodies, which every page of the app loads.
const sleepPatchSchema: z.ZodType<SleepPatch> = z.object({
  rev: z.number().int().min(1), minutes: z.number().int().min(1).max(MAX_SLEEP_MINUTES),
  quality: z.number().int().min(1).max(5).nullable(), tz: ianaTimeZoneSchema,
});

export async function PATCH(req: Request, ctx: Context): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:sleep:user:${userId}`, 60, 60);
    const id = parseUuid((await ctx.params).id, "sleep id");
    return Response.json({ sleep: await updateManualSleep(client, userId, id, await readJson(req, sleepPatchSchema, 8 * 1024)) });
  });
}

export async function DELETE(req: Request, ctx: Context): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`health:sleep:user:${userId}`, 60, 60);
    const id = parseUuid((await ctx.params).id, "sleep id");
    const raw = new URL(req.url).searchParams.get("rev");
    const rev = raw === null ? null : Number(raw);
    if (rev !== null && !(Number.isInteger(rev) && rev >= 1)) throw new HttpError(400, "bad_request", "Invalid rev.");
    await deleteManualSleep(client, userId, id, rev);
    return noContent();
  });
}
