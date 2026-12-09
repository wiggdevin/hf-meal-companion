/**
 * Audit L4-6 (Sol review): a plate photo's kept thumbnail (W125, `linkThumbnail` in
 * lib/server/log.ts) outlives the capture, so its EXIF/GPS is stripped here, on the server, before
 * it is linked — not left to the phone's canvas re-encode alone. The same `stripImageMetadata` the
 * capture, plan and pantry photos go through.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { stripImageMetadata } from "@/lib/media/strip-metadata";
import { validateImage } from "@/lib/media/validate";
import { fetchOwnedObject, MEDIA_BUCKET } from "@/lib/server/media";

/**
 * True when the stored copy at `path` (bucket key `key`) is a JPEG/PNG of at most `maxBytes`
 * that now carries no metadata block: rewritten in place when the strip removed anything. False,
 * logged, for a copy that is too big or not an image. Throws when the object cannot be read or
 * parsed (`UnparseableImage`); the caller logs that and links nothing.
 */
export async function strippedThumbnail(
  admin: SupabaseClient, userId: string, path: string, key: string, maxBytes: number,
): Promise<boolean> {
  const stored = await fetchOwnedObject(admin, userId, path);
  if (stored.bytes.byteLength > maxBytes) return false;
  const checked = validateImage(stored.bytes, stored.mimeType);
  if (!checked.ok) {
    console.error("thumbnail not linked", { reason: checked.reason });
    return false;
  }
  const clean = stripImageMetadata(stored.bytes, stored.mimeType as "image/jpeg" | "image/png");
  // The strip only ever removes bytes, so the same length means nothing was there to remove.
  if (clean.byteLength === stored.bytes.byteLength) return true;
  const rewritten = await admin.storage.from(MEDIA_BUCKET).upload(key,
    new Blob([clean.slice()], { type: stored.mimeType }), { contentType: stored.mimeType, upsert: true });
  if (rewritten.error) {
    console.error("thumbnail strip failed", { error: rewritten.error });
    return false;
  }
  return true;
}
