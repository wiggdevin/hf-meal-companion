/** Typed classification for profile `time_window` rules (unclassified windows fail load). */
export const TIME_WINDOW_KINDS = ["none", "expiry", "calendar", "option_only"] as const;
export type TimeWindowKind = (typeof TIME_WINDOW_KINDS)[number];
export type ActiveWindow = { start: string; end: string };
export const PROFILE_TIME_WINDOWS: Readonly<Record<string, Exclude<TimeWindowKind, "none">>> = {
  eosinophilic_esophagitis: "expiry", ibs_low_fodmap: "expiry", low_residue_directive: "expiry",
  low_iodine_directive: "expiry", chewing_difficulty: "expiry", linezolid: "expiry",
  antibiotic_mineral_binding: "expiry", disulfiram: "expiry", metronidazole: "expiry", whole30: "expiry",
  kosher: "option_only",
  ramadan_fasting: "calendar", lent_catholic: "calendar", orthodox_fasting: "calendar",
  religious_fast_generic: "calendar", intermittent_fasting: "calendar",
};

export function timeWindowKind(profile: { id: string; time_window: unknown }): TimeWindowKind {
  if (profile.time_window == null) return "none";
  const kind = Object.hasOwn(PROFILE_TIME_WINDOWS, profile.id) ? PROFILE_TIME_WINDOWS[profile.id] : undefined;
  if (!kind) {
    throw new Error(`profile ${profile.id} has a time_window with no typed classification (lib/policy/profiles/time-windows.ts)`);
  }
  return kind;
}
export const insideAnyWindow = (windows: readonly ActiveWindow[] | undefined, now: Date): boolean =>
  (windows ?? []).some((w) => Date.parse(w.start) <= now.getTime() && now.getTime() < Date.parse(w.end));
