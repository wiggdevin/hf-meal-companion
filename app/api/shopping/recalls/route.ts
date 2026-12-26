import { z } from "zod";
import { readPantryRows, readRecallAlerts } from "@/lib/server/recall-alerts";
import type { RecallRowInput } from "@/lib/shopping/recall-alerts";
import { getPeriod } from "@/lib/shopping/repository";
import { HttpError, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Query = z.object({ periodId: z.uuid().optional() });
export const GET = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-recalls:${userId}`, 60, 60);
  const parsed = Query.safeParse({ periodId: new URL(req.url).searchParams.get("periodId") ?? undefined });
  if (!parsed.success) throw new HttpError(400, "invalid_request", "periodId must be a period id.");
  const rows: RecallRowInput[] = [];
  let periodId: string | null = null;
  if (parsed.data.periodId) {
    const { period, lines, readComplete } = await getPeriod(client, userId, parsed.data.periodId);
    if (!readComplete) throw new HttpError(503, "recalls_unavailable", "Recall reports could not be read.");
    periodId = period.id;
    // A line counts by its food record. A food that the person typed or renamed has none, so no report is matched to it.
    rows.push(...lines.map((l) => ({ kind: "line" as const, id: l.id, identity: l.identity })));
  }
  rows.push(...await readPantryRows(client, userId));
  return { periodId, alerts: await readRecallAlerts(client, rows) };
});
