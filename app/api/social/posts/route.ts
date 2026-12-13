import { z } from "zod";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { createPublishedPost, listPosts } from "@/lib/server/social-store";
import { parseLimit } from "@/lib/server/validate";
import type { PostKind, Tribe } from "@/lib/social/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES_WITH_FRAMES = 2 * 1024 * 1024;
const MAX_BYTES_NO_FRAMES = 512 * 1024;

const ALLOWED_KINDS = new Set<PostKind>(["photo", "video", "recipe", "routine", "tip"]);
const ALLOWED_TRIBES = new Set<Tribe>(["sweet", "salty"]);

const recipeIngredientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  grams: z.number().positive().max(10000).nullable().optional(),
});

const recipePayloadSchema = z.object({
  title: z.string().trim().min(1).max(120),
  kcal: z.number().min(0).max(10000).nullable().optional(),
  proteinG: z.number().min(0).max(1000).nullable().optional(),
  carbsG: z.number().min(0).max(1000).nullable().optional(),
  fatG: z.number().min(0).max(1000).nullable().optional(),
  ingredients: z.array(recipeIngredientSchema).max(30).optional(),
  steps: z.array(z.string().trim().min(1).max(400)).max(25).optional(),
});

const postCreateSchema = z.object({
  kind: z.enum(["photo", "video", "recipe", "routine", "tip"]),
  caption: z.string().trim().min(1).max(800),
  mediaPath: z.string().trim().min(1).max(240).nullable().optional(),
  posterPath: z.string().trim().min(1).max(240).nullable().optional(),
  mimeType: z
    .enum(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"])
    .nullable()
    .optional(),
  durationSec: z.number().min(0).max(65).nullable().optional(),
  previewFramesBase64: z.array(z.string().min(1).max(1_800_000)).max(6).optional(),
  tribe: z.enum(["sweet", "salty"]),
  city: z.string().trim().max(60).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  recipePayload: recipePayloadSchema.nullable().optional(),
  mealCostCents: z.number().int().min(0).max(50000).nullable().optional(),
});

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:posts:read:${auth.userId}`, 60, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const url = new URL(req.url);
    const authorHandle = url.searchParams.get("authorHandle")?.trim() || undefined;
    const rawKind = url.searchParams.get("kind")?.trim() || undefined;
    const rawTribe = url.searchParams.get("tribe")?.trim() || undefined;
    const limit = parseLimit(url.searchParams.get("limit"), { max: 50, fallback: 20 });

    if (rawKind && !ALLOWED_KINDS.has(rawKind as PostKind)) {
      throw new HttpError(400, "invalid_kind", "Invalid post kind.");
    }
    if (rawTribe && !ALLOWED_TRIBES.has(rawTribe as Tribe)) {
      throw new HttpError(400, "invalid_tribe", "tribe must be sweet or salty.");
    }

    const items = await listPosts(social.admin, social.publicProfileId, {
      authorHandle,
      kind: rawKind as PostKind | undefined,
      tribe: rawTribe as Tribe | undefined,
      limit,
    });

    return socialJson({ items });
  } catch (err) {
    return socialError(err);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:posts:write:${auth.userId}`, 20, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, postCreateSchema, MAX_BYTES_WITH_FRAMES);
    if (!input.previewFramesBase64 || input.previewFramesBase64.length === 0) {
      const approxBytes = Buffer.byteLength(JSON.stringify(input), "utf8");
      if (approxBytes > MAX_BYTES_NO_FRAMES) {
        throw new HttpError(413, "payload_too_large", "Post payload exceeds 512 KB without frames.");
      }
    }

    const post = await createPublishedPost(social.admin, social, input);
    return socialJson({ post }, { status: 201 });
  } catch (err) {
    return socialError(err);
  }
}
