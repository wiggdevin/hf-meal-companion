import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { requireDemo } from "@/lib/server/prototype-demo";
import { ownedShareIds, revokeShare } from "@/lib/server/prototype-share-store";
import { activityFeed, readSharedActivity, shareAction } from "@/lib/server/prototype-shares";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requireAdultSocialUser } from "@/lib/server/social-auth";
import { parseUuid } from "@/lib/server/validate";
import { shareActionSchema } from "@/lib/training/shares";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    requireDemo();
    await enforceRateLimit(`prototype:shares:read:${userId}`, 120, 60);
    const params = new URL(req.url).searchParams;
    if (params.get("manage") === "1" && !params.has("id")) {
      res = Response.json({ owned: await ownedShareIds(adminClient(), userId) });
    } else {
      const ctx = await requireAdultSocialUser(req, { userId, client });
      const id = params.get("id");
      res = Response.json(id === null ? await activityFeed(ctx)
        : { card: await readSharedActivity(ctx, parseUuid(id, "id")) });
    }
  } catch (error) {
    res = jsonError(error);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export async function POST(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    requireDemo();
    await enforceRateLimit(`prototype:shares:write:${userId}`, 60, 60);
    const input = await readJson(req, shareActionSchema, 4096);
    if (input.action === "revoke") {
      // Revoking access must still work if the owner has since left the community.
      await revokeShare(adminClient(), userId, input.id);
      res = Response.json({ revoked: true });
    } else {
      res = Response.json(await shareAction(await requireAdultSocialUser(req, { userId, client }), input));
    }
  } catch (error) {
    res = jsonError(error);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}
