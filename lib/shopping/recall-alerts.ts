// Exact single-GTIN recall alert matching (fail-closed: ambiguous identities return no alerts).
import { DAY_MS } from "@/lib/shopping/shared";
import type { IngredientIdentity } from "@/lib/shopping/types";

export const REPORT_WINDOW_DAYS = 365;
export type RecallRowInput = { kind: "line" | "pantry" | "food"; id: string; identity: IngredientIdentity | null };
export type CatalogLookup = { refs: Map<string, { kind: "catalog" | "user"; catalogFoodId: number | null }>; revisions: Map<number, number> };
export type StoredRecall = {
  recall_number: string; gtin14: string[]; reason: string | null; classification: string | null;
  status: string | null; code_info: string | null; report_date: string | null;
};
export type RecallReportAlert = {
  kind: RecallRowInput["kind"]; id: string; identityKey: string; recallNumber: string; reason: string | null;
  classification: string | null; status: string | null; codeInfo: string | null; reportDate: string | null; link: string;
};

/** A product the person ate or saved, by its food reference. `ateOn`: the last day they ate it, null when they only saved it. */
export type OwnFood = { id: string; ateOn: string | null };
export type OwnFoodReport = OwnFood & { name: string; alerts: RecallReportAlert[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const canonicalUuid = (value: string) => { const lower = value.toLowerCase(); return UUID.test(lower) ? lower : null; };
export const identityKey = (id: IngredientIdentity | null) => {
  if (!id) return "";
  const ref = id.foodRefId == null ? "" : (canonicalUuid(id.foodRefId) ?? `bad:${id.foodRefId}`);
  return `${ref}|${id.catalogFoodRevisionId ?? ""}|${id.foodDbId ?? ""}`;
};
export const windowStartDate = (now: Date) => new Date(now.getTime() - REPORT_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
export const windowEndDate = (now: Date) => now.toISOString().slice(0, 10);
export const fdaRecordLink = (recallNumber: string) =>
  `https://api.fda.gov/food/enforcement.json?search=recall_number:%22${encodeURIComponent(recallNumber)}%22`;

export function catalogFoodOf(identity: IngredientIdentity | null, lookup: CatalogLookup): number | null {
  if (!identity || identity.foodDbId) return null;
  let fromRef: number | null = null;
  if (identity.foodRefId != null) {
    const k = canonicalUuid(identity.foodRefId);
    const ref = k ? lookup.refs.get(k) : undefined;
    if (!ref || ref.kind !== "catalog" || ref.catalogFoodId === null) return null;
    fromRef = ref.catalogFoodId;
  }
  let fromRev: number | null = null;
  if (identity.catalogFoodRevisionId != null) {
    const food = lookup.revisions.get(identity.catalogFoodRevisionId);
    if (food === undefined) return null;
    fromRev = food;
  }
  return fromRef === null ? fromRev : fromRev === null ? fromRef : fromRef === fromRev ? fromRef : null;
}
export function identityKeys(rows: RecallRowInput[]): { refIds: string[]; revisionIds: number[] } {
  const refIds = new Set<string>(); const revisionIds = new Set<number>();
  for (const { identity: id } of rows) {
    if (!id || id.foodDbId) continue;
    const ref = typeof id.foodRefId === "string" ? canonicalUuid(id.foodRefId) : null;
    if (ref) refIds.add(ref);
    if (typeof id.catalogFoodRevisionId === "number") revisionIds.add(id.catalogFoodRevisionId);
  }
  return { refIds: [...refIds], revisionIds: [...revisionIds] };
}
export function singleGtinFoods(rows: { gtin14: string; catalog_food_id: number }[]): Map<number, string> {
  const codes = new Map<number, Set<string>>();
  for (const r of rows) (codes.get(r.catalog_food_id) ?? codes.set(r.catalog_food_id, new Set()).get(r.catalog_food_id)!).add(r.gtin14);
  return new Map([...codes].flatMap(([food, set]) => set.size === 1 ? [[food, [...set][0]]] : []));
}
const alertOf = (row: Pick<RecallReportAlert, "kind" | "id" | "identityKey">, r: StoredRecall): RecallReportAlert => ({
  ...row, recallNumber: r.recall_number, reason: r.reason, classification: r.classification, status: r.status, codeInfo: r.code_info,
  reportDate: r.report_date, link: fdaRecordLink(r.recall_number),
});
const newestFirst = (a: StoredRecall, b: StoredRecall) => (b.report_date ?? "").localeCompare(a.report_date ?? "") || a.recall_number.localeCompare(b.recall_number);
/** The reports on one barcode that was just scanned. */
export const scannedAlerts = (gtin14: string, recalls: readonly StoredRecall[]) =>
  recalls.filter((r) => r.gtin14.includes(gtin14)).sort(newestFirst).map((r) => alertOf({ kind: "food", id: gtin14, identityKey: "" }, r));
export function buildAlerts(rows: RecallRowInput[], lookup: CatalogLookup, gtinByFood: Map<number, string>,
  recalls: StoredRecall[], now: Date): RecallReportAlert[] {
  const since = windowStartDate(now); const until = windowEndDate(now);
  const byGtin = new Map<string, StoredRecall[]>();
  for (const recall of recalls) {
    if (!recall.report_date || recall.report_date < since || recall.report_date > until) continue;
    for (const g of recall.gtin14) byGtin.set(g, [...(byGtin.get(g) ?? []), recall]);
  }
  const alerts: RecallReportAlert[] = [];
  for (const row of rows) {
    const food = catalogFoodOf(row.identity, lookup);
    const gtin = food === null ? undefined : gtinByFood.get(food);
    if (!gtin) continue;
    const seen = new Set<string>();
    for (const r of (byGtin.get(gtin) ?? []).sort(newestFirst)) {
      if (seen.has(r.recall_number)) continue;
      seen.add(r.recall_number);
      alerts.push(alertOf({ kind: row.kind, id: row.id, identityKey: identityKey(row.identity) }, r));
    }
  }
  return alerts;
}
