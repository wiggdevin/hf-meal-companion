import { CUISINE_LABELS, CUISINE_PAIRING_GROUP, CUISINES, type CuisineKey } from "@/lib/foods/universe/vocabulary";

export type { CuisineKey };
export { CUISINES, CUISINE_LABELS, CUISINE_PAIRING_GROUP };
export const CUISINES_MAX = 6;
const COUNTRY_CODE = /^[A-Z]{2}$/;
const isCuisine = (v: unknown): v is CuisineKey =>
  typeof v === "string" && (CUISINES as readonly string[]).includes(v);
export function parseCuisines(value: unknown): CuisineKey[] | null {
  if (!Array.isArray(value) || value.length > CUISINES_MAX || !value.every(isCuisine)) return null;
  return new Set(value).size === value.length ? [...value] : null;
}

export function cuisinesFrom(value: unknown): CuisineKey[] {
  return Array.isArray(value) ? [...new Set(value.filter(isCuisine))].slice(0, CUISINES_MAX) : [];
}

export function parseCountryCode(value: unknown): string | null {
  return typeof value === "string" && COUNTRY_CODE.test(value) ? value : null;
}
