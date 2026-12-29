import { adminClient } from "@/lib/server/admin";
import { readPost, withdrawOwnPost } from "@/lib/server/social-store";
import { enforceRateLimit, type IdContext, parseUuid, readySocial, requireUser, socialRun } from "../../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:posts:read:${auth.userId}`, 60, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  const social = await readySocial(req, auth);
  return { post: await readPost(social.admin, social.publicProfileId, postId) };
});

/** Private exit action: opted-out or unverified members can still withdraw their own post. */
export const DELETE = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:posts:write:${auth.userId}`, 20, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  return withdrawOwnPost(adminClient(), auth.userId, postId);
});
