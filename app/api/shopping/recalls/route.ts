import { z } from "zod";
import { readBoughtRows, readOwnFoodReports, readPantryRows, readRecallAlerts } from "@/lib/server/recall-alerts";
import { onList } from "@/lib/server/shared-list";
import type { RecallRowInput } from "@/lib/shopping/recall-alerts";
import { getPeriod } from "@/lib/shopping/repository";
import { HttpError, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Query = z.object({ periodId: z.uuid().optional(), of: z.literal("foods").optional() });
/** The reports on the lines of one list and on the kitchen, or with `of=foods` on what the person ate or saved. */
export const GET = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-recalls:${userId}`, 60, 60);
  const asked = new URL(req.url).searchParams;
  const parsed = Query.safeParse({ periodId: asked.get("periodId") ?? undefined, of: asked.get("of") ?? undefined });
  if (!parsed.success) throw new HttpError(400, "invalid_request", "periodId must be a period id, and of can only be foods.");
  if (parsed.data.of) return { foods: await readOwnFoodReports(client, userId) };
  const rows: RecallRowInput[] = [];
  let periodId: string | null = null;
  if (parsed.data.periodId) {
    const listId = parsed.data.periodId, { period, lines, readComplete } = await onList({ client, userId }, listId, (at) => getPeriod(at.client, at.ownerId, listId));
    if (!readComplete) throw new HttpError(503, "recalls_unavailable", "Recall reports could not be read.");
    periodId = period.id;
    // A line counts by its food record. A food that the person typed or renamed has none, so no report is matched to it.
    rows.push(...lines.map((l) => ({ kind: "line" as const, id: l.id, identity: l.identity })));
  }
  rows.push(...(await Promise.all([readPantryRows(client, userId), readBoughtRows(client, userId)])).flat());
  return { periodId, alerts: await readRecallAlerts(client, rows) };
});
