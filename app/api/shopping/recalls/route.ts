/**
 * GET /api/shopping/recalls?periodId= : FDA recall reports that name a product on this period's
 * list or in the account's pantry (Phase 20 2a, S9, spec D8). Pilot-gated like every Shopping route.
 * The period is owner-checked; a failed read answers 503 and the phone shows nothing. The answer
 * is a report to check against the package, never a verdict: see lib/shopping/recall-alerts.ts.
 */
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { readRecallAlerts } from "@/lib/server/recall-alerts";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { getPeriod, listPantry } from "@/lib/shopping/repository";
import type { RecallRowInput } from "@/lib/shopping/recall-alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({ periodId: z.uuid() });

export async function GET(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-recalls:${userId}`, 60, 60);
    const parsed = Query.safeParse({ periodId: new URL(req.url).searchParams.get("periodId") });
    if (!parsed.success) throw new HttpError(400, "invalid_request", "periodId must be a period id.");
    const { period, lines } = await getPeriod(client, userId, parsed.data.periodId);
    const pantry = await listPantry(client, userId);
    const rows: RecallRowInput[] = [
      ...lines.map((l) => ({ kind: "line" as const, id: l.id, identity: l.identity })),
      ...pantry.map((p) => ({ kind: "pantry" as const, id: p.id, identity: p.identity })),
    ];
    const alerts = await readRecallAlerts(client, rows);
    return Response.json({ periodId: period.id, alerts }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return jsonError(error); }
}
