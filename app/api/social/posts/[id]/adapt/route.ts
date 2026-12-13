import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { previewAdaptRecipe, saveAdaptedRecipe } from "@/lib/server/social-adapt";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { parseUuid } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 16 * 1024;
type Context = { params: Promise<{ id: string }> };

const adaptChoiceSchema = z.discriminatedUnion("action", [
  z.object({
    seq: z.number().int().min(0).max(100),
    action: z.literal("keep"),
  }).strict(),
  z.object({
    seq: z.number().int().min(0).max(100),
    action: z.literal("replace"),
    foodRefId: z.string().trim().min(1).max(128),
  }).strict(),
  z.object({
    seq: z.number().int().min(0).max(100),
    action: z.literal("omit"),
  }).strict(),
]);

const adaptSaveSchema = z.object({
  requestId: z.string().trim().min(1).max(128),
  rulesToken: z.object({
    rulesVersion: z.number().int().min(0),
    evidenceVersion: z.number().int().min(0),
  }).strict(),
  choices: z
    .array(adaptChoiceSchema)
    .max(100)
    .refine(
      (rows) => new Set(rows.map((row) => row.seq)).size === rows.length,
      "Each ingredient may only have one choice.",
    ),
}).strict();

export async function GET(req: Request, ctx: Context): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:adapt:read:${auth.userId}`, 60, 60);

    const postId = parseUuid((await ctx.params).id, "post id");
    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const preview = await previewAdaptRecipe(social.admin, social.client, social, postId);
    return socialJson(preview);
  } catch (err) {
    return socialError(err);
  }
}

export async function POST(req: Request, ctx: Context): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:adapt:save:${auth.userId}`, 20, 60);

    const postId = parseUuid((await ctx.params).id, "post id");
    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, adaptSaveSchema, MAX_BYTES);
    const saved = await saveAdaptedRecipe(social.admin, social.client, social, postId, input);
    return socialJson(saved);
  } catch (err) {
    return socialError(err);
  }
}
