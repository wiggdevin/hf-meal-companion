import { ownedShareIds, revokeShare } from "@/lib/server/activity-share-store";
import { activityFeed, readSharedActivity, shareAction } from "@/lib/server/activity-shares";
import { adminClient } from "@/lib/server/admin";
import { requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { shareActionSchema } from "@/lib/training/shares";
import { requireUser, readJson, enforceRateLimit, parseUuid, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const socialOpts = { onError: (error: unknown) => socialError(error) };
export async function GET(req: Request): Promise<Response> {
  return route(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:shares:read:${userId}`, 120, 60);
    const params = new URL(req.url).searchParams;
    // Owners can always list their active share IDs to withdraw access, even after opting out or blocks.
    if (params.get("manage") === "1" && !params.has("id")) {
      return socialJson({ owned: await ownedShareIds(adminClient(), userId) });
    }
    const ctx = await requireAdultSocialUser(req, { userId, client });
    const id = params.get("id");
    return socialJson(id === null ? await activityFeed(ctx) : { card: await readSharedActivity(ctx, parseUuid(id, "id")) });
  }, socialOpts);
}
export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:shares:write:${userId}`, 60, 60);
    const input = await readJson(req, shareActionSchema, 4096);
    // Revoking access must still work if the owner has since left the community or been blocked.
    if (input.action === "revoke") {
      await revokeShare(adminClient(), userId, input.id);
      return socialJson({ revoked: true });
    }
    return socialJson(await shareAction(await requireAdultSocialUser(req, { userId, client }), input));
  }, socialOpts);
}
