/** Attaches media inline below 4 MB or via a single Files API upload above it. */
import type { Part } from "@google/genai";
import type { Media } from "@/lib/ai/payloads";

export type UploadedFile = { uri: string; name: string };
export const INLINE_LIMIT_BYTES = 4 * 1024 * 1024;
export async function withMediaPart(
  parts: readonly Part[], media: Media | undefined, uploadMedia: (media: Media) => Promise<UploadedFile>,
): Promise<{ parts: Part[]; uploaded: UploadedFile | null }> {
  if (!media) return { parts: [...parts], uploaded: null };
  // Read `media.bytes` once because the payload getter returns a fresh defensive copy each read.
  const bytes = media.bytes;
  if (bytes.byteLength < INLINE_LIMIT_BYTES) {
    return { parts: [...parts, { inlineData: { mimeType: media.mimeType, data: Buffer.from(bytes).toString("base64") } }], uploaded: null };
  }
  const uploaded = await uploadMedia(media);
  return { parts: [...parts, { fileData: { mimeType: media.mimeType, fileUri: uploaded.uri } }], uploaded };
}
