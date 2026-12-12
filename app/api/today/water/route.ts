/**
 * POST /api/today/water — JWT, 4 KB, 60/min/user.
 *
 * Sets total water cups for a calendar date idempotently via `apply_sync_op` on the caller's
 * RLS-scoped client.
 */
import { z } from "zod";
import { uuidV5 } from "@/lib/foods/uuid5";
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { isCalendarDate } from "@/lib/server/validate";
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
    const current = await client.from("water_log").select("rev")
      .eq("user_id", userId).eq("local_date", body.date).maybeSingle();
    if (current.error) throw current.error;
    const opId = await uuidV5(userId, `today-water:${body.requestId}`);
    const { data, error } = await client.rpc("apply_sync_op", {
      p_user_id: userId,
      p_op: {
        op_id: opId,
        entity: "water_log",
        entity_id: body.date,
        payload: { cups: body.cups },
        kind: current.data ? "update" : "create",
        base_rev: current.data?.rev ?? 0,
        client_ts: new Date().toISOString(),
      },
    });
    if (error) throw error;
    if (data?.status === "conflict") {
      throw new HttpError(409, "conflict", "Water changed. Read again.");
    }
    if (data?.status !== "applied" && data?.status !== "duplicate") {
      throw new Error("Water unavailable");
    }
    return Response.json(
      { status: data.status, requestId: body.requestId, cups: body.cups, date: body.date },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return jsonError(e);
  }
}
