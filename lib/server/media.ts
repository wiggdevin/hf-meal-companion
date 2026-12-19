// Private media bucket helpers: server mints paths and verifies exact `media/<uid>/<uuid>.<ext>` ownership.
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SignRequest, SignResponse } from "@/lib/capture/types";
import { HttpError } from "@/lib/server/auth";

export const MEDIA_BUCKET = "media";
export const SIGNED_UPLOAD_MAX_SECONDS = 2 * 60 * 60; // Supabase Storage fixed upload URL lifetime fallback.
const MAX_OBJECT_BYTES = 8 * 1024 * 1024;
const MIME_INFO: Record<string, { ext: string; kind: "image" | "audio" }> = {
  "image/jpeg": { ext: "jpg", kind: "image" }, "image/png": { ext: "png", kind: "image" },
  "audio/mp4": { ext: "m4a", kind: "audio" }, "audio/aac": { ext: "aac", kind: "audio" },
  "audio/mpeg": { ext: "mp3", kind: "audio" }, "audio/wav": { ext: "wav", kind: "audio" },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEGMENT = /^[0-9A-Za-z-]+$/;
const OBJECT_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|m4a|aac|mp3|wav)$/i;

const objectKey = (path: string): string => path.startsWith(`${MEDIA_BUCKET}/`) ? path.slice(MEDIA_BUCKET.length + 1) : path;

export function ownedObjectKey(path: string, userId: string): string | null {
  if (!SEGMENT.test(userId) || !path.startsWith(`${MEDIA_BUCKET}/`)) return null;
  const parts = path.slice(MEDIA_BUCKET.length + 1).split("/");
  return parts.length === 2 && parts[0] === userId && OBJECT_NAME.test(parts[1]) ? `${parts[0]}/${parts[1]}` : null;
}

export function signedUploadSeconds(uploadUrl: string, now = Date.now()): number {
  try {
    const payload = (new URL(uploadUrl).searchParams.get("token") ?? "").split(".")[1];
    if (!payload) return SIGNED_UPLOAD_MAX_SECONDS;
    const exp = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown }).exp;
    const left = typeof exp === "number" ? Math.floor(exp - now / 1000) : NaN;
    return Number.isFinite(left) && left > 0 ? left : SIGNED_UPLOAD_MAX_SECONDS;
  } catch {
    return SIGNED_UPLOAD_MAX_SECONDS;
  }
}

export function draftIdFromPath(path: string): string | null {
  const name = objectKey(path).split("/")[1] ?? "";
  const id = name.slice(0, name.lastIndexOf("."));
  return UUID.test(id) ? id.toLowerCase() : null;
}

async function tombstoneRow(admin: SupabaseClient, path: string, label: string): Promise<void> {
  const { error } = await admin.from("media_objects").update({ deleted_at: new Date().toISOString() }).eq("path", path);
  if (error) console.error(label, { path, error });
}

export async function signUpload(admin: SupabaseClient, userId: string, req: SignRequest): Promise<SignResponse> {
  const info = MIME_INFO[req.contentType];
  if (!info || info.kind !== req.kind) throw new HttpError(415, "unsupported_media", "That file type cannot be uploaded.");
  if (!Number.isFinite(req.bytes) || req.bytes <= 0 || req.bytes > MAX_OBJECT_BYTES) throw new HttpError(413, "too_large", "That file is too large.");
  const path = `${MEDIA_BUCKET}/${userId}/${randomUUID()}.${info.ext}`;
  // Insert tracking row before signing so abandoned uploads are visible to the 24h sweep.
  const row = await admin.from("media_objects").insert({ path, user_id: userId, kind: req.kind, bytes: req.bytes });
  if (row.error) throw new HttpError(500, "internal", "Could not record the upload.");
  const signed = await admin.storage.from(MEDIA_BUCKET).createSignedUploadUrl(objectKey(path));
  if (signed.error || !signed.data) {
    await tombstoneRow(admin, path, "media_objects tombstone after sign failure failed");
    throw new HttpError(500, "internal", "Could not prepare the upload.");
  }
  return { path, uploadUrl: signed.data.signedUrl, expiresInSeconds: signedUploadSeconds(signed.data.signedUrl) };
}

export async function fetchOwnedObject(admin: SupabaseClient, userId: string, path: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const key = ownedObjectKey(path, userId);
  if (key === null) throw new HttpError(403, "media_not_owned", "That file is not yours.");
  const { data, error } = await admin.storage.from(MEDIA_BUCKET).download(key);
  if (error || !data) throw new HttpError(404, "not_found", "That file is no longer there.");
  return { bytes: new Uint8Array(await data.arrayBuffer()), mimeType: data.type };
}

// Keep row live when Storage removal fails so the sweep retries; failed tombstones only log.
export async function deleteMedia(admin: SupabaseClient, path: string): Promise<void> {
  const { error } = await admin.storage.from(MEDIA_BUCKET).remove([objectKey(path)]);
  if (error) {
    console.error("media object delete failed; the row stays for the sweep", { path, error });
    throw new Error(`media object delete failed: ${path}`);
  }
  await tombstoneRow(admin, path, "media_objects tombstone failed");
}
