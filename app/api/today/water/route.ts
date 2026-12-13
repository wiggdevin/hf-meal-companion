/**
 * POST /api/today/water — JWT, 4 KB, 60/min/user.
 *
 * Sets total water cups for a calendar date idempotently via `apply_sync_op` on the caller's
 * RLS-scoped client.
 */
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { isCalendarDate } from "@/lib/server/validate";
import { writeWaterCups } from "@/lib/server/water";
import { MAX_CUPS } from "@/lib/today/water-gesture";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WaterBody = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCalendarDate, "Invalid calendar date."),
  cups: z.number().int().min(0).max(MAX_CUPS),
  requestId: z.string().uuid(),
}).strict();

export async function POST(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`today:water:${userId}`, 60, 60);
    const body = await readJson(req, WaterBody, 4096);
    const result = await writeWaterCups(client, userId, {
      date: body.date,
      cups: body.cups,
      requestId: body.requestId,
      namespace: "today-water",
    });
    return Response.json(
      { status: result.status, requestId: result.requestId, cups: result.cups, date: result.date },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return jsonError(e);
  }
}
