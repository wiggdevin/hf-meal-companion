/** POST /api/shopping/kroger/start: seals the picked products in a cookie and answers with Kroger's own sign-in page. */
import { authorizeUrl, requireKroger } from "@/lib/server/kroger";
import { cartCookie, sealCart } from "@/lib/server/kroger-state";
import { cartRequestSchema } from "@/lib/shopping/kroger/contract";
import { enforceRateLimit, noStoreAll, readJson, requireRecipeUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => noStoreAll(async () => {
  const { userId } = await requireRecipeUser(req);
  await enforceRateLimit(`shopping-kroger-start:${userId}`, 10, 600);
  const { items } = await readJson(req, cartRequestSchema, 4096), config = requireKroger();
  const { state, value } = sealCart(userId, items, config.secret);
  return Response.json({ url: authorizeUrl(config, state) }, { headers: { "set-cookie": cartCookie(value, new URL(req.url).protocol === "https:") } });
});
