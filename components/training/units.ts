import type { AccountHandle } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { readTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";

/** The unit last used on this phone, else the one that goes with the weight unit of the account. */
export function preferredDistance(h: AccountHandle): DistanceUnit {
  return readTrainingPrefs(h).distanceUnit ?? (loadStore().settings.weightUnit === "kg" ? "km" : "mi");
}
