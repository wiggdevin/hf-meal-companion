/**
 * S9 recall reports on list lines and pantry rows (Phase 20 2a, spec D8). Pure: the server reader
 * (lib/server/recall-alerts.ts) loads the rows, this module decides. When anything is unsure the
 * answer is nothing: a false "this is recalled" about food someone eats is worse than a missed one.
 *
 * A row is matched only when ALL hold:
 *   1. its identity names exactly one catalog food, consistently (`catalogFoodOf`);
 *   2. that food has exactly ONE distinct GTIN in `catalog_barcodes` (a food with two is many
 *      products under one name, and the code of one says nothing about the other);
 *   3. that GTIN is in an FDA report filed in the last 365 days (`REPORT_WINDOW_DAYS`).
 * A report names a code and a scope (`codeInfo`: lots and dates); the app shows both and never
 * decides the lot: the person checks the package.
 */
import type { IngredientIdentity } from "@/lib/shopping/types";

export const REPORT_WINDOW_DAYS = 365;

/** A row to check: a list line or a pantry item, with the identity it carries. */
export type RecallRowInput = { kind: "line" | "pantry"; id: string; identity: IngredientIdentity | null };

/** What the reader found for the identities in play. A key that is missing was not found. */
export type CatalogLookup = {
  /** `food_refs.id` to `{ kind, catalogFoodId }`. */
  refs: Map<string, { kind: "catalog" | "user"; catalogFoodId: number | null }>;
  /** `catalog_food_revisions.id` to its `catalog_food_id`. */
  revisions: Map<number, number>;
};

export type StoredRecall = {
  recall_number: string; gtin14: string[]; reason: string | null; classification: string | null;
  status: string | null; code_info: string | null; report_date: string | null;
};

export type RecallReportAlert = {
  kind: "line" | "pantry"; id: string;
  /** `identityKey` of the identity the server matched: the phone shows the report only for a row that still has it. */
  identityKey: string; recallNumber: string; reason: string | null;
  classification: string | null; status: string | null; codeInfo: string | null;
  reportDate: string | null; link: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A UUID in the one form the database keys use, or null when it is not a UUID (empty string included). */
export const canonicalUuid = (value: string): string | null => {
  const lower = value.toLowerCase();
  return UUID.test(lower) ? lower : null;
};

/** The identity fields a match rests on, in one canonical string. Server and phone compute it the same way. */
export function identityKey(identity: IngredientIdentity | null): string {
  if (!identity) return "";
  const ref = identity.foodRefId === null || identity.foodRefId === undefined ? ""
    : (canonicalUuid(identity.foodRefId) ?? `bad:${identity.foodRefId}`);
  return `${ref}|${identity.catalogFoodRevisionId ?? ""}|${identity.foodDbId ?? ""}`;
}

/**
 * The one catalog food an identity names, or null. A user food, a bundled food (`foodDbId`, which
 * may sit beside a ref and then makes the identity ambiguous), a ref or revision the read did not
 * find, and a ref and a revision that name different foods all resolve to nothing.
 */
export function catalogFoodOf(identity: IngredientIdentity | null, lookup: CatalogLookup): number | null {
  if (!identity || identity.foodDbId) return null;
  let fromRef: number | null = null;
  if (identity.foodRefId !== null && identity.foodRefId !== undefined) {
    // A stored ref that is not a UUID (an empty string too) is a conflict, not an absent ref.
    const key = canonicalUuid(identity.foodRefId);
    if (!key) return null;
    const ref = lookup.refs.get(key);
    if (!ref || ref.kind !== "catalog" || ref.catalogFoodId === null) return null;
    fromRef = ref.catalogFoodId;
  }
  let fromRevision: number | null = null;
  if (identity.catalogFoodRevisionId !== null && identity.catalogFoodRevisionId !== undefined) {
    const food = lookup.revisions.get(identity.catalogFoodRevisionId);
    if (food === undefined) return null;
    fromRevision = food;
  }
  if (fromRef === null) return fromRevision;
  if (fromRevision === null) return fromRef;
  return fromRef === fromRevision ? fromRef : null;
}

/** The catalog food ids the rows name, for the reader's queries (resolution still checks them). */
export function identityKeys(rows: RecallRowInput[]): { refIds: string[]; revisionIds: number[] } {
  const refIds = new Set<string>();
  const revisionIds = new Set<number>();
  for (const row of rows) {
    if (!row.identity || row.identity.foodDbId) continue;
    const ref = typeof row.identity.foodRefId === "string" ? canonicalUuid(row.identity.foodRefId) : null;
    if (ref) refIds.add(ref);
    if (typeof row.identity.catalogFoodRevisionId === "number") revisionIds.add(row.identity.catalogFoodRevisionId);
  }
  return { refIds: [...refIds], revisionIds: [...revisionIds] };
}

/** The earliest report date (YYYY-MM-DD) a report may have, 365 days before `now`. */
export function windowStartDate(now: Date): string {
  return new Date(now.getTime() - REPORT_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** The latest report date a report may have: today in UTC. A report dated tomorrow is not shown. */
export function windowEndDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function fdaRecordLink(recallNumber: string): string {
  return `https://api.fda.gov/food/enforcement.json?search=recall_number:%22${encodeURIComponent(recallNumber)}%22`;
}

/** `food id -> its one GTIN`, only for foods with exactly one distinct code. */
export function singleGtinFoods(rows: { gtin14: string; catalog_food_id: number }[]): Map<number, string> {
  const codes = new Map<number, Set<string>>();
  for (const row of rows) {
    const set = codes.get(row.catalog_food_id) ?? new Set<string>();
    set.add(row.gtin14);
    codes.set(row.catalog_food_id, set);
  }
  const single = new Map<number, string>();
  for (const [food, set] of codes) if (set.size === 1) single.set(food, [...set][0]);
  return single;
}

/** Foods the rows resolve to, and the alerts for rows whose single GTIN is in a recent report. */
export function buildAlerts(rows: RecallRowInput[], lookup: CatalogLookup, gtinByFood: Map<number, string>,
  recalls: StoredRecall[], now: Date): RecallReportAlert[] {
  const since = windowStartDate(now);
  const until = windowEndDate(now);
  const byGtin = new Map<string, StoredRecall[]>();
  for (const recall of recalls) {
    if (!recall.report_date || recall.report_date < since || recall.report_date > until) continue;
    for (const gtin of recall.gtin14) byGtin.set(gtin, [...(byGtin.get(gtin) ?? []), recall]);
  }
  const alerts: RecallReportAlert[] = [];
  for (const row of rows) {
    const food = catalogFoodOf(row.identity, lookup);
    const gtin = food === null ? undefined : gtinByFood.get(food);
    if (!gtin) continue;
    const seen = new Set<string>();
    for (const recall of (byGtin.get(gtin) ?? [])
      .sort((a, b) => (b.report_date ?? "").localeCompare(a.report_date ?? "")
        || a.recall_number.localeCompare(b.recall_number))) {
      if (seen.has(recall.recall_number)) continue;
      seen.add(recall.recall_number);
      alerts.push({ kind: row.kind, id: row.id, identityKey: identityKey(row.identity), recallNumber: recall.recall_number, reason: recall.reason,
        classification: recall.classification, status: recall.status, codeInfo: recall.code_info,
        reportDate: recall.report_date, link: fdaRecordLink(recall.recall_number) });
    }
  }
  return alerts;
}
