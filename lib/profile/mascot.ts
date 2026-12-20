export const MASCOT_KEYS = ["sprout", "blueberry", "mushroom", "peapod"] as const;
export type MascotKey = (typeof MASCOT_KEYS)[number];
export const DEFAULT_MASCOT: MascotKey = "sprout";
export const MASCOT_NAMES: Record<MascotKey, string> = {
  sprout: "Sprout", blueberry: "Blu", mushroom: "Button", peapod: "Pod",
};
export const COMPANIONS_HIDDEN_CAP = 8;
export const isMascotKey = (value: unknown): value is MascotKey =>
  typeof value === "string" && (MASCOT_KEYS as readonly string[]).includes(value);
export const mascotKeyOf = (value: unknown): MascotKey => (isMascotKey(value) ? value : DEFAULT_MASCOT);
export const mascotNameOf = (value: unknown): string => MASCOT_NAMES[mascotKeyOf(value)];
export const companionKeysOf = (value: unknown): MascotKey[] =>
  Array.isArray(value) ? [...new Set(value.filter(isMascotKey))] : [];
// Keep unknown valid keys (1-40 code points, max 8) so older clients never drop newer companions.
export function storedCompanionKeysOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys = value.filter((k): k is string => typeof k === "string" && [...k].length >= 1 && [...k].length <= 40);
  return [...new Set(keys)].slice(0, COMPANIONS_HIDDEN_CAP);
}
