/** Next instant a confirmed hard rule can change via expiry or calendar window (`undefined` if unparseable). */
import type { ProfileInstance } from "@/lib/policy/profiles/types";

export function nextRuleBoundary(instances: readonly ProfileInstance[], now: Date): Date | null | undefined {
  const t = now.getTime();
  let next: number | null = null;
  let unreadable = false;
  const consider = (iso: string) => {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) { unreadable = true; return; }
    if (at > t && (next === null || at < next)) next = at;
  };
  for (const inst of instances) {
    for (const item of inst.rules) {
      if (item.strength !== "never" || item.hardBasis === null || item.confirmation !== "confirmed") continue;
      if (item.expiresAt !== null) consider(item.expiresAt);
      if (item.window === "calendar") {
        for (const w of item.activeWindows ?? []) { consider(w.start); consider(w.end); }
      }
    }
  }
  return unreadable ? undefined : next === null ? null : new Date(next);
}
