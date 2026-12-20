/** Strips EXIF/GPS from a kept plate thumbnail server-side before linking it to a log entry. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { stripImageMetadata } from "@/lib/media/strip-metadata";
import { validateImage } from "@/lib/media/validate";
import { fetchOwnedObject, MEDIA_BUCKET } from "@/lib/server/media";

export async function strippedThumbnail(
  admin: SupabaseClient, userId: string, path: string, key: string, maxBytes: number,
): Promise<boolean> {
  const stored = await fetchOwnedObject(admin, userId, path);
  if (stored.bytes.byteLength > maxBytes) return false;
  const checked = validateImage(stored.bytes, stored.mimeType);
  if (!checked.ok) { console.error("thumbnail not linked", { reason: checked.reason }); return false; }
  const clean = stripImageMetadata(stored.bytes, stored.mimeType as "image/jpeg" | "image/png");
  if (clean.byteLength === stored.bytes.byteLength) return true; // Strip only removes bytes.
  const rewritten = await admin.storage.from(MEDIA_BUCKET)
    .upload(key, new Blob([clean.slice()], { type: stored.mimeType }), { contentType: stored.mimeType, upsert: true });
  if (rewritten.error) { console.error("thumbnail strip failed", { error: rewritten.error }); return false; }
  return true;
}
