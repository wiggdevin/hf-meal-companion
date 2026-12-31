/** A workout or program that someone chose under a post in Community, on its way to Train. In memory only and for their own sign-in, so it is
 *  gone after a reload and nobody else gets it. */
import type { AccountHandle } from "@/lib/device/account";
import type { SharedWorkout } from "@/lib/social/workout";
import { keepDraft, readDraft } from "@/lib/training/kept-drafts";

const KEY = "from-post";
export const handToTrain = (h: AccountHandle, workout: SharedWorkout): void => keepDraft(h, KEY, workout);
/** Gives it once. */
export function takeFromPost(h: AccountHandle): SharedWorkout | null {
  const workout = readDraft<SharedWorkout>(h, KEY);
  if (workout) keepDraft(h, KEY, null);
  return workout;
}
