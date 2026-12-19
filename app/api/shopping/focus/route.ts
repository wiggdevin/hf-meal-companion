import { z } from "zod";
import { focusDay, readShoppingFocusState, resolveFocusEnd, setShoppingFocus } from "@/lib/server/shopping-focus";
import { FOCUS_MAX_DAYS, shoppingFocusActive } from "@/lib/shopping/focus";
import { readJson, enforceRateLimit, requireRecipeUser, privateRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({
  on: z.boolean(),
  days: z.number().int().min(1).max(FOCUS_MAX_DAYS).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  zone: z.string().max(64).optional(),
}).strict();
export const GET = (req: Request) => privateRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-focus:${userId}`, 60, 60);
  const params = new URL(req.url).searchParams;
  const now = new Date();
  const day = await focusDay(client, userId, { clientDay: params.get("date"), requestZone: params.get("zone") }, now);
  const state = await readShoppingFocusState(client, userId, day, now);
  return { until: state.until, active: shoppingFocusActive(state.until, now), keys: state.keys };
});
export const POST = (req: Request) => privateRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-focus:${userId}`, 30, 60);
  const body = await readJson(req, Body, 500);
  const now = new Date();
  const until = body.on
    ? await resolveFocusEnd(client, userId, now,
      await focusDay(client, userId, { clientDay: body.date, requestZone: body.zone }, now), body.days)
    : null;
  return setShoppingFocus(userId, until);
});
