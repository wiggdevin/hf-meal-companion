// A post that the coach wrote. Only a tap of the person on the card publishes it in Community, or shares it in another app.
import { z } from "zod";
import { mealPhotoSchema, type MealPhoto } from "@/lib/coach/blocks/photos";

export const MAX_CAPTION = 800, MAX_CHOICES = 8;
export const postDraftBlockV1Schema = z.object({
  kind: z.literal("post_draft"), v: z.literal(1), id: z.string().min(1),
  caption: z.string().trim().min(1).max(MAX_CAPTION), photos: z.array(mealPhotoSchema).max(MAX_CHOICES),
  place: z.literal("other").optional(),
}).strict();
export type PostDraftBlockV1 = z.infer<typeof postDraftBlockV1Schema>;

/** The meal they mean comes first and is the one on the card: the one at that time, else the newest. The others can be picked. */
export function photoChoices(photos: readonly MealPhoto[], at?: string): MealPhoto[] {
  const first = photos.find((p) => p.at === at) ?? photos.at(-1);
  return first ? [first, ...photos.filter((p) => p !== first).slice(1 - MAX_CHOICES)] : [];
}

/** What the model reads later, so that it can change its own words. Whether they published it is not known here. */
export function postDraftLine(blocks: unknown): string | null {
  const drafts = (Array.isArray(blocks) ? blocks : []).flatMap((b) => { const p = postDraftBlockV1Schema.safeParse(b); return p.success ? [p.data] : []; });
  return drafts.length ? `[post on a card, for them to ${drafts[0].place ? "share" : "publish"}: ${drafts[0].caption}]` : null;
}

const CLAIM = /(?:^|\bI(?:['’]ve| have)?\s+(?:just\s+|already\s+|now\s+)?)(?:posted|published)\b|\bI(?:['’]ve| have)?\s+(?:just\s+|already\s+)?shared\b.*\b(?:community|instagram|facebook|tiktok)\b|\b(?:post|photo|picture|it|that)(?:['’]s| is| was| has been)\s+(?:now\s+|already\s+)?(?:posted|published|live|up)\b(?=.*\b(?:community|feed|instagram)\b|\s*$)/i;
const NOT_YET = /\b(?:once|when|until|after|before|if|not|never|nothing|tap)\b|n['’]t\b/i;
/** The coach cannot publish, so an answer that says it did is never true. */
export const claimsPosted = (text: string): boolean => text.split(/[.!?\n]+/).some((s) => CLAIM.test(s.trim()) && !NOT_YET.test(s));
export const POST_CORRECTION = "SYSTEM: You cannot publish, and nothing is posted. Reply again. When a post is on the card, say that they publish it with a tap on Publish, or on Share for another app.";
export const notPosted = (card: { place?: "other" } | undefined): string => card ? `Your post is on the card. Nothing is posted until you ${card.place ? "tap Share" : "tap Publish"}.`
  : "I have not posted anything. I can write a post, and you publish it with a tap.";
