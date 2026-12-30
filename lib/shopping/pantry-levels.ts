import { accountKey, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { positiveNum } from "@/lib/shopping/shared";

export type PantryLevelKey = "full" | "three_quarters" | "half" | "quarter" | "almost_out";
export type PantryLevelOption = { key: PantryLevelKey; label: string; fraction: number; fillPct: number };
export const PANTRY_LEVELS: readonly PantryLevelOption[] = [
  { key: "full", label: "Full", fraction: 1, fillPct: 100 },
  { key: "three_quarters", label: "¾", fraction: 0.75, fillPct: 75 },
  { key: "half", label: "Half", fraction: 0.5, fillPct: 50 },
  { key: "quarter", label: "¼", fraction: 0.25, fillPct: 25 },
  { key: "almost_out", label: "Almost out", fraction: 0.08, fillPct: 8 },
];
export const PANTRY_FULL_GRAMS_KEY = "pantry-full-grams";
export const levelOption = (key: PantryLevelKey) => PANTRY_LEVELS.find((i) => i.key === key) ?? PANTRY_LEVELS[0];
/** To a tenth of a gram, and an amount above zero never becomes zero (saffron, yeast). */
export const keepGrams = (grams: number) => grams > 0 ? Math.round(grams * 10) / 10 || 0.1 : 0;
const fineGrams = (grams: number) => Math.round(grams * 1000) / 1000 || 0.001;
/** An amount as it is held, for a box or a summary: under 1 g a tenth would show another amount than the one saved. */
export const shownGrams = (grams: number) => grams > 0 && grams < 1 ? fineGrams(grams) : keepGrams(grams);
const wholeGrams = (grams: number) => Math.round(grams) || shownGrams(grams);
/** A pack under 1 g keeps thousandths: a tenth is so large a part of it that a low level would read as a fuller one. */
export const gramsForLevel = (fullGrams: number, level: PantryLevelKey) =>
  positiveNum(fullGrams) ? (fullGrams < 1 ? fineGrams : keepGrams)(fullGrams * levelOption(level).fraction) : 0;

export function nearestLevel(confirmedGrams: number | null, fullGrams: number | null): PantryLevelKey | null {
  if (confirmedGrams === null || !Number.isFinite(confirmedGrams) || !positiveNum(fullGrams)) return null;
  const ratio = Math.max(0, confirmedGrams) / fullGrams;
  return PANTRY_LEVELS.reduce((best, opt) =>
    Math.abs(ratio - opt.fraction) < Math.abs(ratio - best.fraction) ? opt : best).key;
}
export function formatLevelSummary(confirmedGrams: number | null, fullGrams: number | null): string {
  if (confirmedGrams === null) return "quantity not confirmed";
  const rounded = wholeGrams(confirmedGrams);
  const level = nearestLevel(confirmedGrams, fullGrams);
  return level ? `${levelOption(level).label} · ${rounded} g` : `${rounded} g`;
}

const storage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
export function readFullGramsMap(h: AccountHandle | null): Record<string, number> {
  if (!h) return {};
  try {
    const raw = storage()?.getItem(accountKey(h, PANTRY_FULL_GRAMS_KEY));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (positiveNum(v)) out[k] = v;
    return out;
  } catch { return {}; }
}
function writeFullGramsMap(h: AccountHandle, map: Record<string, number>): void {
  assertCurrent(h);
  try {
    const store = storage();
    if (!store) return;
    const key = accountKey(h, PANTRY_FULL_GRAMS_KEY);
    if (!Object.keys(map).length) store.removeItem(key);
    else store.setItem(key, JSON.stringify(map));
  } catch { /* storage optional */ }
}
export const getFullGrams = (h: AccountHandle | null, itemId: string): number | null => {
  const v = readFullGramsMap(h)[itemId];
  return positiveNum(v) ? v : null;
};
export const setFullGrams = (h: AccountHandle, itemId: string, grams: number) => {
  if (positiveNum(grams)) writeFullGramsMap(h, { ...readFullGramsMap(h), [itemId]: keepGrams(grams) });
};
