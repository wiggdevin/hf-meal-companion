/** PUT bytes to a signed storage URL without app account headers. */
import { fetchWithDeadline } from "@/lib/fetch-with-deadline";

export async function putSignedUpload(
  uploadUrl: string, blob: Blob, fetchFn: typeof fetch, signal?: AbortSignal,
): Promise<number | null> {
  try {
    const put = await fetchWithDeadline("upload", uploadUrl, {
      method: "PUT", headers: { "content-type": blob.type }, body: blob, ...(signal ? { signal } : {}),
    }, { fetchImpl: fetchFn });
    return put.ok ? null : put.status;
  } catch { return 0; }
}
