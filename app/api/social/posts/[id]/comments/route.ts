import { z } from "zod";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { parseOptionalIsoBefore, socialError, socialJson } from "@/lib/server/social-http";
import { createPostComment, listPostComments } from "@/lib/server/social-store";
import { parseUuid } from "@/lib/server/validate";
import { socialFreeTextEnabled } from "@/lib/social/launch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024;
type Context = { params: Promise<{ id: string }> };

const commentCreateSchema = z.object({
  body: z.string().trim().min(1).max(500),
});

export async function GET(req: Request, ctx: Context): Promise<Response> {
  try {
    const auth = await requireUser(req);
    if (!socialFreeTextEnabled()) {
      throw new HttpError(
        403,
        "launch_restricted",
        "Free-text comments and direct messages are not enabled at launch.",
      );
    }
    await enforceRateLimit(`social:comments:read:${auth.userId}`, 60, 60);

    const postId = parseUuid((await ctx.params).id, "post id");
    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const before = parseOptionalIsoBefore(new URL(req.url).searchParams.get("before"));
    const items = await listPostComments(social.admin, social.publicProfileId, postId, { before });
    return socialJson({ items });
  } catch (err) {
    return socialError(err);
  }
}

export async function POST(req: Request, ctx: Context): Promise<Response> {
  try {
    const auth = await requireUser(req);
    if (!socialFreeTextEnabled()) {
      throw new HttpError(
        403,
        "launch_restricted",
        "Free-text comments and direct messages are not enabled at launch.",
      );
    }
    await enforceRateLimit(`social:comments:write:${auth.userId}`, 30, 60);

    const postId = parseUuid((await ctx.params).id, "post id");
    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, commentCreateSchema, MAX_BYTES);
    const comment = await createPostComment(social.admin, social, postId, input.body);
    return socialJson({ comment }, { status: 201 });
  } catch (err) {
    return socialError(err);
  }
}
