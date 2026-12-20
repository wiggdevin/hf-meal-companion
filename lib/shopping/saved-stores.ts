import { AISLES, type Aisle } from "@/lib/foods/aisle";
import { finite } from "@/lib/shopping/shared";

export const MAX_SAVED_STORES = 12;
export const STORE_NAME_MAX = 120;
export const STORE_ID_MAX = 200;
export type SavedStore = {
  placeId: string; name: string; lat: number | null; lon: number | null;
  aisleOrder: Aisle[] | null; suggestedOrder: Aisle[] | null; suggestedAt: string | null; rev: number;
};

const AISLE_IDS: ReadonlySet<string> = new Set(AISLES.map((r) => r.id));
export const validOrder = (v: unknown): v is Aisle[] =>
  Array.isArray(v) && v.length >= 1 && v.length <= AISLES.length
  && v.every((id) => typeof id === "string" && AISLE_IDS.has(id)) && new Set(v).size === v.length;
export const sameOrder = (a: readonly string[] | null, b: readonly string[] | null) =>
  a === null || b === null ? a === b : a.length === b.length && a.every((id, i) => id === b[i]);

export function parseSavedStore(value: unknown): SavedStore | null {
  if (typeof value !== "object" || value === null) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.placeId !== "string" || !r.placeId || typeof r.name !== "string" || !r.name
    || typeof r.rev !== "number" || !Number.isInteger(r.rev)) return null;
  return {
    placeId: r.placeId, name: r.name,
    lat: finite(r.lat) ? r.lat : null, lon: finite(r.lon) ? r.lon : null,
    aisleOrder: validOrder(r.aisleOrder) ? r.aisleOrder : null,
    suggestedOrder: validOrder(r.suggestedOrder) ? r.suggestedOrder : null,
    suggestedAt: typeof r.suggestedAt === "string" ? r.suggestedAt : null, rev: r.rev,
  };
}
