/**
 * Saved stores (Phase 20 2a, spec D2/D3): the shape one saved store has on the wire and the pure
 * rules both sides share. A store's `aisleOrder` is the person's own walk order; `suggestedOrder`
 * is what the last trip implied, offered and never applied unasked. Both hold section ids only.
 */
import { AISLES, type Aisle } from "@/lib/foods/aisle";

export const MAX_SAVED_STORES = 12;
export const STORE_NAME_MAX = 120;
export const STORE_ID_MAX = 200;

export type SavedStore = {
  placeId: string;
  name: string;
  lat: number | null;
  lon: number | null;
  aisleOrder: Aisle[] | null;
  suggestedOrder: Aisle[] | null;
  suggestedAt: string | null;
  rev: number;
};

const AISLE_IDS: ReadonlySet<string> = new Set(AISLES.map((row) => row.id));

/** True for a non-empty list of distinct, known section ids (at most one of each). */
export function validOrder(value: unknown): value is Aisle[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > AISLES.length) return false;
  return value.every((id) => typeof id === "string" && AISLE_IDS.has(id)) && new Set(value).size === value.length;
}

/** The same order, ignoring a section id this build does not know (a stale row). */
export function sameOrder(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** One saved store from a wire row; null when the row is not usable. */
export function parseSavedStore(value: unknown): SavedStore | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.placeId !== "string" || row.placeId.length === 0) return null;
  if (typeof row.name !== "string" || row.name.length === 0) return null;
  if (typeof row.rev !== "number" || !Number.isInteger(row.rev)) return null;
  const order = (field: unknown) => validOrder(field) ? field : null;
  const num = (field: unknown) => typeof field === "number" && Number.isFinite(field) ? field : null;
  return {
    placeId: row.placeId, name: row.name, lat: num(row.lat), lon: num(row.lon),
    aisleOrder: order(row.aisleOrder), suggestedOrder: order(row.suggestedOrder),
    suggestedAt: typeof row.suggestedAt === "string" ? row.suggestedAt : null, rev: row.rev,
  };
}
