/**
 * Pantry remaining level chips & account-scoped pack-size ("full grams") memory (Blueprint §3.4).
 *
 * The server `shopping_pantry` row stores `confirmed_grams` as the single synced truth. Each chip
 * writes `Math.round(fullGrams * fraction)` through `PUT /api/shopping/pantry`. The per-item full
 * pack size lives on this device under `smc:u:<userId>:pantry-full-grams`.
 */
import { accountKey, assertCurrent, type AccountHandle } from "@/lib/device/account";

export type PantryLevelKey = "full" | "three_quarters" | "half" | "quarter" | "almost_out";

export type PantryLevelOption = {
  key: PantryLevelKey;
  label: string;
  fraction: number;
  fillPct: number;
};

export const PANTRY_LEVELS: readonly PantryLevelOption[] = [
  { key: "full", label: "Full", fraction: 1, fillPct: 100 },
  { key: "three_quarters", label: "¾", fraction: 0.75, fillPct: 75 },
  { key: "half", label: "Half", fraction: 0.5, fillPct: 50 },
  { key: "quarter", label: "¼", fraction: 0.25, fillPct: 25 },
  { key: "almost_out", label: "Almost out", fraction: 0.08, fillPct: 8 },
];

export const PANTRY_FULL_GRAMS_KEY = "pantry-full-grams";

export function levelOption(key: PantryLevelKey): PantryLevelOption {
  return PANTRY_LEVELS.find((item) => item.key === key) ?? PANTRY_LEVELS[0];
}

/** Grams to store for a known full pack size and level chip. */
export function gramsForLevel(fullGrams: number, level: PantryLevelKey): number {
  if (!Number.isFinite(fullGrams) || fullGrams <= 0) return 0;
  return Math.max(0, Math.round(fullGrams * levelOption(level).fraction));
}

/** Nearest level chip for a confirmed amount against a known full pack size. */
export function nearestLevel(
  confirmedGrams: number | null,
  fullGrams: number | null,
): PantryLevelKey | null {
  if (confirmedGrams === null || fullGrams === null) return null;
  if (!Number.isFinite(confirmedGrams) || !Number.isFinite(fullGrams) || fullGrams <= 0) return null;
  const ratio = Math.max(0, confirmedGrams) / fullGrams;
  let best = PANTRY_LEVELS[0];
  let bestDiff = Math.abs(ratio - best.fraction);
  for (const opt of PANTRY_LEVELS.slice(1)) {
    const diff = Math.abs(ratio - opt.fraction);
    if (diff < bestDiff) {
      best = opt;
      bestDiff = diff;
    }
  }
  return best.key;
}

/** Plain summary for a pantry row: "Half · 200 g", "500 g", or "quantity not confirmed". */
export function formatLevelSummary(
  confirmedGrams: number | null,
  fullGrams: number | null,
): string {
  if (confirmedGrams === null) return "quantity not confirmed";
  const rounded = Math.round(confirmedGrams);
  const level = nearestLevel(confirmedGrams, fullGrams);
  if (level) return `${levelOption(level).label} · ${rounded} g`;
  return `${rounded} g`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readFullGramsMap(h: AccountHandle | null): Record<string, number> {
  if (!h) return {};
  try {
    const raw = storage()?.getItem(accountKey(h, PANTRY_FULL_GRAMS_KEY));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function writeFullGramsMap(h: AccountHandle, map: Record<string, number>): void {
  assertCurrent(h);
  try {
    const store = storage();
    if (!store) return;
    const key = accountKey(h, PANTRY_FULL_GRAMS_KEY);
    if (Object.keys(map).length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(map));
  } catch {
    // Storage blocked or full; grams still sync to the server.
  }
}

export function getFullGrams(h: AccountHandle | null, itemId: string): number | null {
  const value = readFullGramsMap(h)[itemId];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

export function setFullGrams(h: AccountHandle, itemId: string, grams: number): void {
  if (!Number.isFinite(grams) || grams <= 0) return;
  const next = { ...readFullGramsMap(h), [itemId]: Math.round(grams) };
  writeFullGramsMap(h, next);
}

export function removeFullGrams(h: AccountHandle, itemId: string): void {
  const current = readFullGramsMap(h);
  if (!(itemId in current)) return;
  const { [itemId]: _removed, ...rest } = current;
  writeFullGramsMap(h, rest);
}
