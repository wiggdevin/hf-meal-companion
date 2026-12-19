import { formatUserError } from "@/lib/errors/user-message";

/** Uploads directly to a pre-signed storage URL using plain `fetch` (outside `accountFetch`). */
export async function uploadMediaToSignedUrl(
  signedUrl: string,
  file: Blob,
  contentType: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl(signedUrl, { method: "PUT", headers: { "content-type": contentType }, body: file });
  if (!res.ok) {
    throw new Error(formatUserError({
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      subject: "Media upload",
      fallback: "Media upload failed. Try again.",
    }));
  }
}
