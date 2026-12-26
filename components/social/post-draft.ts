import { uploadMediaToSignedUrl } from "@/components/social/media-upload";
import { createSocialPost, requestUploadUrl } from "@/components/social/social-client";
import type { MealPhoto } from "@/lib/coach/blocks/photos";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { uuidV5 } from "@/lib/foods/uuid5";
import { resizeImage } from "@/lib/media/resize";
import { entryThumbnailUrl } from "@/lib/media/thumbnail-client";
import type { SocialPostView, Tribe } from "@/lib/social/types";

export type PickedPhoto = MealPhoto | File | null;
/** What became of a post that the coach wrote. The chat keeps only the draft, so this phone remembers the rest. */
export type PostOutcome = { id: string; state: "published" | "removed"; caption: string };
const ITEM = "coach-posts", KEPT = 50, REQUEST_NS = "0b6a7f0e-5f0c-4d43-9c1e-8a3f7f6f2d51";

function outcomes(account: AccountHandle): Record<string, PostOutcome> {
  try {
    const all: unknown = JSON.parse(readAccountItem(account, ITEM) ?? "{}");
    return all && typeof all === "object" && !Array.isArray(all) ? all as Record<string, PostOutcome> : {};
  } catch { return {}; }
}
export const readOutcome = (account: AccountHandle, draftId: string): PostOutcome | null =>
  Object.entries(outcomes(account)).find(([id]) => id === draftId)?.[1] ?? null;
export function keepOutcome(account: AccountHandle, draftId: string, outcome: PostOutcome): void {
  const others = Object.entries(outcomes(account)).filter(([id]) => id !== draftId);
  writeAccountItem(account, ITEM, JSON.stringify(Object.fromEntries([...others.slice(1 - KEPT), [draftId, outcome]])));
}

const PICTURE_MAX_MS = 20_000;
export async function pictureAt(url: string | null): Promise<Blob> {
  try {
    const res = url ? await fetch(url, { signal: AbortSignal.timeout(PICTURE_MAX_MS) }) : null;
    if (res?.ok) return await res.blob();
  } catch { /* Said below. */ }
  throw new Error("That photo could not be loaded. Check your connection, or choose another photo.");
}
/** Drawn again as a JPEG: a smaller file, and nothing in it but the picture. */
const phonePicture = (file: File): Promise<Blob> => resizeImage(file).catch(() => {
  throw new Error("That photo could not be read. Choose a JPEG, PNG or WebP photo.");
});
/** A Blob that is no File is the published photo, as it is. */
export const pictureOf = async (photo: MealPhoto | Blob): Promise<Blob> =>
  photo instanceof File ? phonePicture(photo) : photo instanceof Blob ? photo : pictureAt(await entryThumbnailUrl(photo.entryId));

/** `account` is the one the card was opened for. */
export async function publishDraft({ account, draftId, caption, photo, tribe }: {
  account: AccountHandle; draftId: string; caption: string; photo: PickedPhoto; tribe: Tribe;
}): Promise<SocialPostView> {
  // One card makes one post, on whichever phone, and also when an answer was lost: the server gives the first one back.
  const requestId = await uuidV5(REQUEST_NS, draftId);
  // Someone else can sign in on this phone while a step runs. Nothing of this person goes on under their name.
  assertCurrent(account);
  if (!photo) return (await createSocialPost({ kind: "tip", caption, tribe, requestId })).post;
  const picture = await pictureOf(photo);
  assertCurrent(account);
  const mimeType = ["image/png", "image/webp"].find((type) => type === picture.type) ?? "image/jpeg";
  const upload = await requestUploadUrl({ mimeType, byteLength: picture.size });
  await uploadMediaToSignedUrl(upload.signedUrl, picture, mimeType);
  assertCurrent(account);
  return (await createSocialPost({ kind: "photo", caption, tribe, mediaPath: upload.path, mimeType, requestId })).post;
}
