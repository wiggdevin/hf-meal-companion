// A post that the coach wrote. Only a tap of the person on the card publishes it in Community, or shares it in another app.
import { z } from "zod";
import { mealPhotoSchema, type MealPhoto } from "@/lib/coach/blocks/photos";

export const MAX_CAPTION = 800, MAX_CHOICES = 8;
export const postDraftBlockV1Schema = z.object({
  kind: z.literal("post_draft"), v: z.literal(1), id: z.string().min(1),
  caption: z.string().trim().min(1).max(MAX_CAPTION), photos: z.array(mealPhotoSchema).max(MAX_CHOICES),
  /** For another app: nothing goes to Community. */
  place: z.literal("other").optional(),
  /** They named days, and no meal of these has a photo. */
  noPhoto: z.literal(true).optional(),
}).strict();
export type PostDraftBlockV1 = z.infer<typeof postDraftBlockV1Schema>;

/** The meal they mean comes first and is the one on the card: the one at that time, else the newest. The others can be picked. */
export function photoChoices(photos: readonly MealPhoto[], at?: string): MealPhoto[] {
  const first = photos.find((p) => p.at === at) ?? photos.at(-1);
  return first ? [first, ...photos.filter((p) => p !== first).slice(1 - MAX_CHOICES)] : [];
}

export const POST_LINE = "[post on a card,";
/** What the model reads later, so that it can change its own words. Whether they published it is not known here. */
export function postDraftLine(blocks: unknown): string | null {
  const drafts = (Array.isArray(blocks) ? blocks : []).flatMap((b) => { const p = postDraftBlockV1Schema.safeParse(b); return p.success ? [p.data] : []; });
  return drafts.length ? `${POST_LINE} for them to ${drafts[0].place ? "share" : "publish"}: ${drafts[0].caption}]` : null;
}
