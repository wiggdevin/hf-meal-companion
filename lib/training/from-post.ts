/** A workout or program that someone chose under a post in Community, on its way to Train. Kept on this phone for their account only, until
 *  they start it or put it away there, or for a day. */
import type { AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { isSharedWorkout, type SharedWorkout } from "@/lib/social/workout";

const KEY = "training-from-post", DAY_MS = 86_400_000;
/** False when this phone keeps nothing. */
export const handToTrain = (h: AccountHandle, workout: SharedWorkout, now = Date.now()): boolean =>
  writeAccountItem(h, KEY, JSON.stringify({ workout, at: now }));
export const dropFromPost = (h: AccountHandle): void => removeAccountItem(h, KEY);
export function readFromPost(h: AccountHandle, now = Date.now()): SharedWorkout | null {
  try {
    const { workout, at } = JSON.parse(readAccountItem(h, KEY) ?? "{}") as { workout?: unknown; at?: unknown };
    return typeof at === "number" && now - at < DAY_MS && isSharedWorkout(workout) ? workout : null;
  } catch { return null; }
}
