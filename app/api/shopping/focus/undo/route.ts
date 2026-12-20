import { z } from "zod";
import { undoShoppingFocus } from "@/lib/server/shopping-focus";
import { readJson, enforceRateLimit, requireRecipeUser, privateRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ actionId: z.string().uuid() }).strict();
export const POST = (req: Request) => privateRoute(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-focus:${userId}`, 30, 60);
  return undoShoppingFocus(userId, (await readJson(req, Body, 200)).actionId);
});
