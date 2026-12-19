import { z } from "zod";
import { createPeriod, listPeriods } from "@/lib/shopping/repository";
import { date, periodDraft, requestId } from "@/lib/shopping/validation";
import { HttpError, readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ requestId, period: periodDraft });
export const GET = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-period-list:${userId}`, 60, 60);
  const params = new URL(req.url).searchParams;
  const start = params.get("start") ?? undefined;
  const end = params.get("end") ?? undefined;
  if ((start && !date.safeParse(start).success) || (end && !date.safeParse(end).success)) {
    throw new HttpError(400, "bad_request", "Check shopping dates.");
  }
  return { periods: await listPeriods(client, userId, start, end) };
});
export const POST = (req: Request) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-period:${userId}`, 30, 60);
  const body = await readJson(req, Body, 5000);
  return { period: await createPeriod(client, userId, body.period, body.requestId) };
}, 201);
