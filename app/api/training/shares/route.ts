import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { ownedShareIds, revokeShare } from "@/lib/server/activity-share-store";
import { activityFeed, readSharedActivity, shareAction } from "@/lib/server/activity-shares";
import { requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { parseUuid } from "@/lib/server/validate";
import { shareActionSchema } from "@/lib/training/shares";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:shares:read:${userId}`, 120, 60);
    const params = new URL(req.url).searchParams;
    if (params.get("manage") === "1" && !params.has("id")) {
      // Owners can always list their active share IDs to withdraw access, even after opting out or blocks.
      return socialJson({ owned: await ownedShareIds(adminClient(), userId) });
    }
    const ctx = await requireAdultSocialUser(req, { userId, client });
    const id = params.get("id");
    return socialJson(
      id === null
        ? await activityFeed(ctx)
        : { card: await readSharedActivity(ctx, parseUuid(id, "id")) },
    );
  } catch (error) {
    return socialError(error);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:shares:write:${userId}`, 60, 60);
    const input = await readJson(req, shareActionSchema, 4096);
    if (input.action === "revoke") {
      // Revoking access must still work if the owner has since left the community or been blocked.
      await revokeShare(adminClient(), userId, input.id);
      return socialJson({ revoked: true });
    }
    const ctx = await requireAdultSocialUser(req, { userId, client });
    return socialJson(await shareAction(ctx, input));
  } catch (error) {
    return socialError(error);
  }
}
