// Informational micronutrient DRI context and 20-25 g fiber band (mirrors catalog_dri seed).
import { FIBER_BAND_G, type NutrientCode } from "./codes";
import type { NutrientTotal } from "./totals";

export type DriRow = { code: NutrientCode; refType: "RDA" | "AI" | "UL" | "EAR"; value: number; unit: string };
const GRAMS_PER_UNIT: Record<string, number> = { g: 1, mg: 1e-3, "µg": 1e-6, ug: 1e-6 };

export function percentDri(total: NutrientTotal | undefined, dri: DriRow | undefined): number | null {
  if (!total || !dri || total.itemsWithValue === 0 || !(dri.value > 0)) return null;
  const [from, to] = [GRAMS_PER_UNIT[total.unit], GRAMS_PER_UNIT[dri.unit]];
  if (from === undefined || to === undefined) return null;
  return Math.round((((total.amount * from) / to) / dri.value) * 1000) / 10;
}

export function fiberBandState(fiberG: number | null): "under" | "in-band" | "over" | "unknown" {
  if (fiberG === null || !Number.isFinite(fiberG)) return "unknown";
  return fiberG < FIBER_BAND_G.min ? "under" : fiberG > FIBER_BAND_G.max ? "over" : "in-band";
}

const r = (code: NutrientCode, refType: DriRow["refType"], value: number, unit: string): DriRow => ({ code, refType, value, unit });
export const DRI_FEMALE_19_30: readonly DriRow[] = [
  r("fiber_total", "AI", 25, "g"), r("iron", "RDA", 18, "mg"), r("calcium", "RDA", 1000, "mg"), r("potassium", "AI", 2600, "mg"),
  r("magnesium", "RDA", 310, "mg"), r("zinc", "RDA", 8, "mg"), r("vitamin_c", "RDA", 75, "mg"), r("vitamin_d", "RDA", 15, "µg"),
  r("vitamin_b12", "RDA", 2.4, "µg"), r("folate_dfe", "RDA", 400, "µg"), r("vitamin_a_rae", "RDA", 700, "µg"), r("sodium", "AI", 1500, "mg"),
];
