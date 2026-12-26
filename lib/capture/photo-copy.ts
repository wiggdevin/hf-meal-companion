/** The small copy of a photo sent to the coach. It waits here under its draft until the meal is logged, which links it to the entry.
 *  The server deletes the full photo at that moment, and a copy that no meal used after 24 hours. */
import { THUMBNAIL_RESIZE, uploadThumbnail } from "@/lib/capture/thumbnail";
import type { AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { resizeImage } from "@/lib/media/resize";

const KEY = "photo-copies:v1", MAX_WAITING = 20;
type Copy = { draftId: string; path: string };
const isCopy = (v: unknown): v is Copy => typeof v === "object" && v !== null && typeof (v as Copy).draftId === "string" && typeof (v as Copy).path === "string";

function waiting(h: AccountHandle): Copy[] {
  try {
    const rows: unknown = JSON.parse(readAccountItem(h, KEY) ?? "[]");
    return Array.isArray(rows) ? rows.filter(isCopy) : [];
  } catch { return []; }
}
/** The server names the draft after the photo's file. */
const draftIdOf = (mediaPath: string) => mediaPath.slice(mediaPath.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "").toLowerCase();

/** Best effort: a meal without a copy still logs. A write for an account that has left is refused by the storage. */
export async function keepPhotoCopy(h: AccountHandle, mediaPath: string, photo: Blob): Promise<void> {
  try {
    const path = await uploadThumbnail(await resizeImage(photo, THUMBNAIL_RESIZE), fetch, h), draftId = draftIdOf(mediaPath);
    if (path !== null) writeAccountItem(h, KEY, JSON.stringify([...waiting(h).filter((c) => c.draftId !== draftId), { draftId, path }].slice(-MAX_WAITING)));
  } catch { /* no copy */ }
}
export const photoCopyFor = (h: AccountHandle | null, draftId: string): string | null =>
  (h && waiting(h).find((c) => c.draftId === draftId.toLowerCase())?.path) ?? null;
