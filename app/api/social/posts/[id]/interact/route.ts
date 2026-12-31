import { z } from "zod";
import { partClubTies } from "@/lib/server/social-clubs";
import { interactWithPost } from "@/lib/server/social-store";
import { enforceRateLimit, type IdContext, parseUuid, readJson, readySocial, requireUser, socialRun } from "../../../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const interactSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("like") }), z.object({ action: z.literal("unlike") }),
  z.object({ action: z.literal("save_recipe"), removed: z.array(z.string().max(64)).max(100).optional() }),
  z.object({ action: z.literal("follow") }),
  z.object({ action: z.literal("unfollow") }), z.object({ action: z.literal("not_interested") }), z.object({ action: z.literal("interested") }),
  z.object({ action: z.literal("block") }),
  z.object({ action: z.literal("report"), reason: z.string().trim().max(200).optional() }),
  z.object({ action: z.literal("watch_event"), watchMs: z.number().min(0).max(3_600_000), completed: z.boolean().optional() }),
]);

export const POST = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:interact:${auth.userId}`, 60, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  const social = await readySocial(req, auth);
  const input = await readJson(req, interactSchema, 8192);
  const done = await interactWithPost(social.admin, social.client, social, postId, input);
  return typeof done.blockedProfileId === "string" ? { ...done, ...await partClubTies(social.admin, social.publicProfileId, done.blockedProfileId) } : done;
});
