import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { socialError, socialJson } from "@/lib/server/social-http";
import { withdrawOwnPost } from "@/lib/server/social-store";
import { parseUuid } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Private exit action (same pattern as DELETE /api/social/profile): an opted-out, suspended, or
 * non-adult-verified member can withdraw their own post without gaining any community read.
 */
export async function DELETE(req: Request, ctx: Context): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:posts:write:${auth.userId}`, 20, 60);

    const postId = parseUuid((await ctx.params).id, "post id");
    const result = await withdrawOwnPost(adminClient(), auth.userId, postId);
    return socialJson(result);
  } catch (err) {
    return socialError(err);
  }
}
