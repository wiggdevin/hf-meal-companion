import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { withRuleChecks } from "@/lib/server/social-rule-check";
import { editOwnPost, readPost, withdrawOwnPost } from "@/lib/server/social-store";
import { postTextFields } from "../../_post-fields";
import { enforceRateLimit, type IdContext, parseUuid, readJson, readySocial, requireUser, socialRun } from "../../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The review of a changed text can take as long as that of a new post.
export const maxDuration = 120;

const postEditSchema = z.strictObject(postTextFields).partial();

export const GET = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:posts:read:${auth.userId}`, 60, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  const social = await readySocial(req, auth);
  return { post: await readPost(social.admin, social.publicProfileId, postId) };
});

/** Changes the text of the member's own post. It passes the same review as a new post. */
export const PATCH = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:posts:write:${auth.userId}`, 20, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  const social = await readySocial(req, auth);
  const post = await editOwnPost(social.admin, social, postId, await readJson(req, postEditSchema, 128 * 1024));
  // The card keeps standing where it is, so its food rule mark has to fit the new text.
  return { post: (await withRuleChecks(social.client, social.userId, [post]))[0] };
});

/** Private exit action: opted-out or unverified members can still withdraw their own post. */
export const DELETE = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:posts:write:${auth.userId}`, 20, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  return withdrawOwnPost(adminClient(), auth.userId, postId);
});
