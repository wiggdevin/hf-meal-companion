import { z } from "zod";
import { judgeDayCompleteness } from "@/lib/server/day-completeness";
import { requireUser, readJson, enforceRateLimit, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const hour = z.number().int().min(0).max(23);
const Body = z.object({
  isToday: z.boolean(), localHour: hour.nullable(),
  mealsEaten: z.number().int().min(0).max(12),
  entryCount: z.number().int().min(0).max(100),
  lastEntryHour: hour.nullable(),
}).strict();
export async function POST(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`today:day-completeness:${userId}`, 30, 60);
    return { nudge: await judgeDayCompleteness(await readJson(req, Body, 512), userId) };
  });
}
