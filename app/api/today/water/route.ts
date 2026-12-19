import { z } from "zod";
import { isCalendarDate } from "@/lib/server/validate";
import { writeWaterCups } from "@/lib/server/water";
import { MAX_CUPS } from "@/lib/today/water-gesture";
import { requireUser, readJson, enforceRateLimit, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const WaterBody = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCalendarDate, "Invalid calendar date."),
  cups: z.number().int().min(0).max(MAX_CUPS),
  requestId: z.string().uuid(),
}).strict();
export const POST = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`today:water:${userId}`, 60, 60);
  const body = await readJson(req, WaterBody, 4096);
  const { status, requestId, cups, date } = await writeWaterCups(client, userId, { ...body, namespace: "today-water" });
  return { status, requestId, cups, date };
});
