import { signAndUpload } from "@/lib/capture-client";
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";

export const THUMBNAIL_RESIZE = { longEdge: 512, quality: 0.7 } as const;
/** Upload a 512 px plate thumbnail; returns null on any non-account-change failure. */
export async function uploadThumbnail(
  blob: Blob, fetchFn: typeof fetch = fetch, account?: AccountHandle,
): Promise<string | null> {
  try {
    const uploaded = await signAndUpload("image", blob, fetchFn, account ? { account } : {});
    return uploaded.kind === "uploaded" ? uploaded.path : null;
  } catch (error) {
    rethrowAccountChanged(error);
    return null;
  }
}
