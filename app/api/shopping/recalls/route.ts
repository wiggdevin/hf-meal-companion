/**
 * GET /api/shopping/recalls[?periodId=] : FDA recall reports that name a product on this period's
 * list or in the account's pantry (Phase 20 2a, S9, spec D8). Pilot-gated like every Shopping route.
 * With no periodId only the pantry is read. A given period is owner-checked; a failed or incomplete
 * read answers 503 and the phone shows nothing. A manual line is never matched: its name can be
 * edited apart from the identity it kept from the plan, so the identity no longer describes it.
 * The answer is a report to check against the package, never a verdict: see lib/shopping/recall-alerts.ts.
 */
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { readPantryRows, readRecallAlerts } from "@/lib/server/recall-alerts";
import { requireRecipeUser } from "@/lib/server/recipe-access";
import { getPeriod } from "@/lib/shopping/repository";
import type { RecallRowInput } from "@/lib/shopping/recall-alerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({ periodId: z.uuid().optional() });

export async function GET(req: Request): Promise<Response> {
  try {
    const { client, userId } = await requireRecipeUser(req);
    await enforceRateLimit(`shopping-recalls:${userId}`, 60, 60);
    const raw = new URL(req.url).searchParams.get("periodId");
    const parsed = Query.safeParse({ periodId: raw ?? undefined });
    if (!parsed.success) throw new HttpError(400, "invalid_request", "periodId must be a period id.");
    const rows: RecallRowInput[] = [];
    let periodId: string | null = null;
    if (parsed.data.periodId) {
      const { period, lines, readComplete } = await getPeriod(client, userId, parsed.data.periodId);
      if (!readComplete) throw new HttpError(503, "recalls_unavailable", "Recall reports could not be read.");
      periodId = period.id;
      rows.push(...lines.filter((l) => l.origin !== "manual")
        .map((l) => ({ kind: "line" as const, id: l.id, identity: l.identity })));
    }
    rows.push(...await readPantryRows(client, userId));
    const alerts = await readRecallAlerts(client, rows);
    return Response.json({ periodId, alerts }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return jsonError(error); }
}
