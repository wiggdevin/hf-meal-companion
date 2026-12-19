import { z } from "zod";
import { createPostComment, listPostComments } from "@/lib/server/social-store";
import {
  assertFreeTextEnabled, enforceRateLimit, type IdContext, parseOptionalIsoBefore, parseUuid, readJson, readySocial, requireUser, socialRun,
} from "../../../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const commentCreateSchema = z.object({ body: z.string().trim().min(1).max(500) });

export const GET = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  assertFreeTextEnabled();
  await enforceRateLimit(`social:comments:read:${auth.userId}`, 60, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  const social = await readySocial(req, auth);
  const before = parseOptionalIsoBefore(new URL(req.url).searchParams.get("before"));
  return { items: await listPostComments(social.admin, social.publicProfileId, postId, { before }) };
});

export const POST = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  assertFreeTextEnabled();
  await enforceRateLimit(`social:comments:write:${auth.userId}`, 30, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  const social = await readySocial(req, auth);
  const input = await readJson(req, commentCreateSchema, 4096);
  return { comment: await createPostComment(social.admin, social, postId, input.body) };
}, 201);
