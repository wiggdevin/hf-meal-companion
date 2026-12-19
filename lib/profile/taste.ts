import { baseFoodName } from "@/lib/foods/base-name";
import { SENSORY_TAGS, type SensoryTag } from "@/lib/foods/universe/vocabulary";

export { SENSORY_TAGS, type SensoryTag };
export const TASTE_DISLIKES_MAX = 50;
const FAMILY_MAX = 80;
export type TasteDislike = `f:${string}` | `t:${SensoryTag}`;
export type TastePrefs = { dislikes?: TasteDislike[] };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const storableInJsonb = (point: string) => {
  const code = point.codePointAt(0) ?? 0;
  return code !== 0 && (code < 0xd800 || code > 0xdfff);
};
// Matches DB check diet_prefs_taste_valid; readers keep every stored key unchanged.
export function storedTasteKey(value: unknown): TasteDislike | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("t:")) return (SENSORY_TAGS as readonly string[]).includes(value.slice(2)) ? value as TasteDislike : null;
  if (!value.startsWith("f:")) return null;
  const points = [...value.slice(2)];
  return points.length > 0 && points.length <= FAMILY_MAX && points.every(storableInJsonb) ? value as TasteDislike : null;
}

export function tasteDislike(value: unknown): TasteDislike | null {
  const key = storedTasteKey(value);
  if (!key || key.startsWith("t:")) return key;
  const family = key.slice(2);
  return baseFoodName(family) === family ? key : null;
}

export function tasteFrom(value: unknown): TastePrefs | null {
  if (!isRecord(value)) return null;
  if (!Array.isArray(value.dislikes)) return {};
  const keys = [...new Set(value.dislikes.map(storedTasteKey).filter((k): k is TasteDislike => k !== null))];
  return { dislikes: keys.slice(0, TASTE_DISLIKES_MAX) };
}

export function parseTaste(value: unknown): TastePrefs | null {
  if (!isRecord(value) || Object.keys(value).some((k) => k !== "dislikes")) return null;
  if (!("dislikes" in value)) return {};
  const raw = value.dislikes;
  if (!Array.isArray(raw) || raw.length > TASTE_DISLIKES_MAX) return null;
  const keys = raw.map(tasteDislike);
  return keys.some((k) => k === null) || new Set(keys).size !== keys.length ? null : { dislikes: keys as TasteDislike[] };
}

export function tasteToStore(taste: unknown): TastePrefs | undefined {
  const read = tasteFrom(taste);
  return read ? { ...(read.dislikes ? { dislikes: [...read.dislikes] } : {}) } : undefined;
}
