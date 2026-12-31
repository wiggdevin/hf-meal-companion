/** The distance unit picked in Train, for a place that shows a distance and needs none of the other state in `device-prefs`. */
import type { AccountHandle } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";

export const PREFS_KEY = "training-prefs";
export function readDistanceUnit(h: AccountHandle): "km" | "mi" | undefined {
  try {
    const unit = (JSON.parse(readAccountItem(h, PREFS_KEY) ?? "null") as { distanceUnit?: unknown } | null)?.distanceUnit;
    return unit === "km" || unit === "mi" ? unit : undefined;
  } catch { return undefined; }
}
