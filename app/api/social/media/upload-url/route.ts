import { randomUUID } from "node:crypto";
import { z } from "zod";
import { SOCIAL_MEDIA_BUCKET } from "@/lib/server/social-store";
import { enforceRateLimit, HttpError, readJson, readySocial, requireUser, socialRun } from "../../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
};

const uploadUrlSchema = z.object({
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"]),
  byteLength: z.number().int().positive().max(MAX_VIDEO_BYTES),
  durationSec: z.number().positive().max(60).optional(),
});

export const POST = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:media:upload:${auth.userId}`, 20, 60);
  const social = await readySocial(req, auth);
  const input = await readJson(req, uploadUrlSchema, 4096);
  if (input.mimeType.startsWith("image/") && input.byteLength > MAX_IMAGE_BYTES) {
    throw new HttpError(400, "file_too_large", "Image uploads must be 12 MiB or smaller.");
  }
  const path = `${social.publicProfileId}/${randomUUID()}.${EXT_BY_MIME[input.mimeType]}`;
  const { data, error } = await social.admin.storage.from(SOCIAL_MEDIA_BUCKET).createSignedUploadUrl(path);
  if (error || !data?.signedUrl) throw new HttpError(503, "storage_unavailable", "Could not create signed upload URL.");
  return { bucket: SOCIAL_MEDIA_BUCKET, path, signedUrl: data.signedUrl, token: (data as { token?: string }).token ?? null };
});
