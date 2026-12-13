import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { interactWithPost } from "@/lib/server/social-store";
import { parseUuid } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024;
type Context = { params: Promise<{ id: string }> };

const interactSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("like") }),
  z.object({ action: z.literal("unlike") }),
  z.object({ action: z.literal("save_recipe") }),
  z.object({ action: z.literal("follow") }),
  z.object({ action: z.literal("unfollow") }),
  z.object({ action: z.literal("not_interested") }),
  z.object({ action: z.literal("block") }),
  z.object({
    action: z.literal("report"),
    reason: z.string().trim().max(200).optional(),
  }),
  z.object({
    action: z.literal("watch_event"),
    watchMs: z.number().min(0).max(3_600_000),
    completed: z.boolean().optional(),
  }),
]);

export async function POST(req: Request, ctx: Context): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:interact:${auth.userId}`, 60, 60);

    const postId = parseUuid((await ctx.params).id, "post id");
    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, interactSchema, MAX_BYTES);
    const result = await interactWithPost(social.admin, social.client, social, postId, input);
    return socialJson(result);
  } catch (err) {
    return socialError(err);
  }
}
