/** A workout or program that someone chose under a post in Community, on its way to Train. In memory only and for their own sign-in, so it is
 *  gone after a reload and nobody else gets it. */
import type { AccountHandle } from "@/lib/device/account";
import type { SharedWorkout } from "@/lib/social/workout";
import { keepDraft, readDraft } from "@/lib/training/kept-drafts";

const KEY = "from-post", FRESH_MS = 60_000;
export const handToTrain = (h: AccountHandle, workout: SharedWorkout, now = Date.now()): void => keepDraft(h, KEY, { workout, at: now });
/** Gives it once, and only right after it was chosen: whoever went elsewhere first does not want it to start when they open Train later. */
export function takeFromPost(h: AccountHandle, now = Date.now()): SharedWorkout | null {
  const held = readDraft<{ workout: SharedWorkout; at: number }>(h, KEY);
  if (held) keepDraft(h, KEY, null);
  return held && now - held.at < FRESH_MS ? held.workout : null;
}
