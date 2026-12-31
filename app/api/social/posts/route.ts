import { z } from "zod";
import { createPublishedPost, listPosts } from "@/lib/server/social-store";
import { parseLimit } from "@/lib/server/validate";
import { creditLink, MAX_LINK_CHARS, MAX_SERVINGS, MAX_STEP_CHARS, MAX_STEPS } from "@/lib/social/recipe";
import type { PostKind, Tribe } from "@/lib/social/types";
import { enforceRateLimit, HttpError, readJson, readySocial, requireUser, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const ALLOWED_KINDS = new Set<PostKind>(["photo", "video", "recipe", "routine", "tip"]);
const ALLOWED_TRIBES = new Set<Tribe>(["sweet", "salty"]);
const recipePayloadSchema = z.object({
  title: z.string().trim().min(1).max(120),
  kcal: z.number().min(0).max(10000).nullable().optional(), proteinG: z.number().min(0).max(1000).nullable().optional(),
  carbsG: z.number().min(0).max(1000).nullable().optional(), fatG: z.number().min(0).max(1000).nullable().optional(),
  ingredients: z.array(z.object({
    name: z.string().trim().min(1).max(120), grams: z.number().positive().max(10000).nullable().optional(),
  })).max(30).optional(),
  servings: z.number().int().min(1).max(MAX_SERVINGS).nullable().optional(),
  steps: z.array(z.string().trim().min(1).max(MAX_STEP_CHARS)).max(MAX_STEPS).optional(),
  credit: z.object({
    name: z.string().trim().min(1).max(80),
    url: z.string().max(MAX_LINK_CHARS).refine((url) => creditLink(url) !== null, "The link of the recipe has to be an https page.")
      .transform((url) => creditLink(url)!.href).nullable().optional(),
  }).nullable().optional(),
});
// `social-store.ts` always moderates stored mediaPath/posterPath bytes; previewFramesBase64 is capped at 6 frames / 2 MiB body.
const postCreateSchema = z.object({
  kind: z.enum(["photo", "video", "recipe", "routine", "tip"]), caption: z.string().trim().min(1).max(800),
  mediaPath: z.string().trim().min(1).max(240).nullable().optional(), posterPath: z.string().trim().min(1).max(240).nullable().optional(),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"]).nullable().optional(),
  durationSec: z.number().min(0).max(65).nullable().optional(),
  previewFramesBase64: z.array(z.string().min(1).max(1_800_000)).max(6).optional(),
  tribe: z.enum(["sweet", "salty"]), city: z.string().trim().max(60).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(), requestId: z.uuid().optional(),
  recipePayload: recipePayloadSchema.nullable().optional(), mealCostCents: z.number().int().min(0).max(50000).nullable().optional(),
});

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:posts:read:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind")?.trim() || undefined;
  const tribe = sp.get("tribe")?.trim() || undefined;
  if (kind && !ALLOWED_KINDS.has(kind as PostKind)) throw new HttpError(400, "invalid_kind", "Invalid post kind.");
  if (tribe && !ALLOWED_TRIBES.has(tribe as Tribe)) throw new HttpError(400, "invalid_tribe", "tribe must be sweet or salty.");
  return { items: await listPosts(social.admin, social.publicProfileId, {
    authorHandle: sp.get("authorHandle")?.trim() || undefined,
    kind: kind as PostKind | undefined, tribe: tribe as Tribe | undefined, limit: parseLimit(sp.get("limit"), { max: 50, fallback: 20 }),
  }) };
});

export const POST = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:posts:write:${auth.userId}`, 20, 60);
  const social = await readySocial(req, auth);
  const input = await readJson(req, postCreateSchema, 2 * 1024 * 1024);
  if (!input.previewFramesBase64?.length && Buffer.byteLength(JSON.stringify(input), "utf8") > 512 * 1024) {
    throw new HttpError(413, "payload_too_large", "Post payload exceeds 512 KB without frames.");
  }
  return { post: await createPublishedPost(social.admin, social, input) };
}, 201);
