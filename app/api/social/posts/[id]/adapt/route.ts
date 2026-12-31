import { z } from "zod";
import { previewAdaptRecipe, saveAdaptedRecipe } from "@/lib/server/social-adapt";
import { enforceRateLimit, type IdContext, parseUuid, readJson, readySocial, requireUser, socialRun } from "../../../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const seq = z.number().int().min(0).max(100);
const adaptSaveSchema = z.object({
  requestId: z.string().trim().min(1).max(128),
  rulesToken: z.object({ rulesVersion: z.number().int().min(0), evidenceVersion: z.number().int().min(0) }).strict(),
  choices: z.array(z.discriminatedUnion("action", [
    z.object({ seq, action: z.literal("keep") }).strict(),
    z.object({ seq, action: z.literal("replace"), foodRefId: z.string().trim().min(1).max(128) }).strict(),
    z.object({ seq, action: z.literal("omit") }).strict(),
  ])).max(100).refine((rows) => new Set(rows.map((r) => r.seq)).size === rows.length, "Each ingredient may only have one choice."),
  recipeKey: z.string().max(64).optional(),
}).strict();

export const GET = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:adapt:read:${auth.userId}`, 60, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  const social = await readySocial(req, auth);
  return previewAdaptRecipe(social.admin, social.client, social, postId);
});

export const POST = (req: Request, ctx: IdContext): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:adapt:save:${auth.userId}`, 20, 60);
  const postId = parseUuid((await ctx.params).id, "post id");
  const social = await readySocial(req, auth);
  const input = await readJson(req, adaptSaveSchema, 16384);
  return saveAdaptedRecipe(social.admin, social.client, social, postId, input);
});
