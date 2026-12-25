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

/** What the model reads later, so that it can change its own words. Whether they published it is not known here. */
export function postDraftLine(blocks: unknown): string | null {
  const drafts = (Array.isArray(blocks) ? blocks : []).flatMap((b) => { const p = postDraftBlockV1Schema.safeParse(b); return p.success ? [p.data] : []; });
  return drafts.length ? `[post on a card, for them to ${drafts[0].place ? "share" : "publish"}: ${drafts[0].caption}]` : null;
}

/** The words under a post card are always these: the card has the post, and only their tap publishes or shares it. */
export const postReady = ({ place }: { place?: "other" }) => `Your post is on the card. Change what you like. Nothing is posted until you tap ${place ? "Share" : "Publish"}.`;
const ASKED = /\bpost(?:s|ed|ing)?\b(?![\s-]?(?:work|train|exercise|ride|run|race|gym|meal))|\b(?:publish|upload)(?:es|s|ed|ing)?\b|\b(?:community|instagram|facebook|tiktok)\b|\bshar(?:e|ing)\b.*\b(?:photos?|pictures?|pics?|meals?|breakfast|lunch|dinner)\b/i;
const ABOUT = /\b(?:your (?:\w+ )?(?:post|photo|picture)|community|instagram|facebook|tiktok)\b/i;
const NOT = /\b(?:not|never|nothing|cannot|no|once|until|before|when|after|if|you(?:['’]ve| have)?|who|they|others?)\b[^,;]*$|\b(?:your|the|an?|recently)\s+$|n['’]t\b[^,;]*$/i;
const CLAIM = /\b(?:posted|published|shared|uploaded)\b|(?:\b(?:is|are|went|goes|now)|['’]s)\s+(?:now\s+)?(?:live|up|out)\b|(?:\b(?:now|is|it)|['’]s)\s+(?:now\s+)?(?:in|on)\s+(?:the\s+)?(?:community|instagram|facebook|tiktok|card)\b/i;
const DONE = /^(?:\W|\b(?:done|ok(?:ay)?|all set|yes|great|sure|and|its?|s|i|ve|have|has|been|is|just|already|now|went|ahead)\b)*(?:posted|published)(?:\W*$|\s+(?:it|that|this|them|your)\b)/i;
/** The coach cannot publish, and here no card has a post either: an answer that says so is never true. */
export const claimsPosted = (text: string, asked: string): boolean => text.split(/[.!?\n]+/).some((s) => {
  if (DONE.test(s)) return true;
  const claim = ASKED.test(asked) || ABOUT.test(text) ? CLAIM.exec(s) : null;
  return claim !== null && !NOT.test(s.slice(0, claim.index));
});
export const POST_CORRECTION = "SYSTEM: You cannot publish, nothing is posted, and no card has a post. Call draft_post to put one on a card, or say plainly that you did not.";
export const NOT_POSTED = "I have not posted anything. I can write a post, and you publish it with a tap.";
