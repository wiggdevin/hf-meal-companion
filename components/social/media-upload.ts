import { formatUserError } from "@/lib/errors/user-message";

/**
 * Uploads a media blob or file directly to a pre-signed Supabase Storage upload URL.
 * Kept separate from `social-client.ts` so `accountFetch` enforcement applies cleanly to every
 * `/api/` call while external signed storage URLs use plain `fetch`.
 */
export async function uploadMediaToSignedUrl(
  signedUrl: string,
  file: Blob,
  contentType: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl(signedUrl, {
    method: "PUT",
    headers: { "content-type": contentType },
    body: file,
  });
  if (!res.ok) {
    throw new Error(formatUserError({
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      subject: "Media upload",
      fallback: "Media upload failed. Try again.",
    }));
  }
}
