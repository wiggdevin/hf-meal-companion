import { randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { SOCIAL_MEDIA_BUCKET } from "@/lib/server/social-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

const EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

const uploadUrlSchema = z.object({
  mimeType: z.enum([
    "image/jpeg",
    "image/png",
    "image/webp",
    "video/mp4",
    "video/quicktime",
    "video/webm",
  ]),
  byteLength: z.number().int().positive().max(MAX_VIDEO_BYTES),
  durationSec: z.number().positive().max(60).optional(),
});

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:media:upload:${auth.userId}`, 20, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, uploadUrlSchema, MAX_BODY_BYTES);
    if (input.mimeType.startsWith("image/") && input.byteLength > MAX_IMAGE_BYTES) {
      throw new HttpError(400, "file_too_large", "Image uploads must be 12 MiB or smaller.");
    }

    const ext = EXT_BY_MIME[input.mimeType];
    const path = `${social.publicProfileId}/${randomUUID()}.${ext}`;

    const { data, error } = await social.admin.storage
      .from(SOCIAL_MEDIA_BUCKET)
      .createSignedUploadUrl(path);

    if (error || !data?.signedUrl) {
      throw new HttpError(503, "storage_unavailable", "Could not create signed upload URL.");
    }

    return socialJson({
      bucket: SOCIAL_MEDIA_BUCKET,
      path,
      signedUrl: data.signedUrl,
      token: (data as { token?: string }).token ?? null,
    });
  } catch (err) {
    return socialError(err);
  }
}
