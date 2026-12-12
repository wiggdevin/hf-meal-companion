/**
 * W159 recall matching (research spike, docs/research/2026-10-17-food-recall-alerts.md).
 *
 * Pure. A recall is matched to a bought or pantry item on UPC/GTIN-14 only. A brand + name match is
 * recorded as a `note` for review and never becomes an alert: a shared brand is not the same
 * product, and a false recall alert about food someone eats is worse than a missed one.
 */
import { toGtin14 } from "@/lib/search/gtin";

/** The part of an openFDA food enforcement record this module reads. */
export type RecallRecord = {
  recall_number: string;
  product_description?: string;
  code_info?: string;
  recalling_firm?: string;
  reason_for_recall?: string;
  classification?: string;
  report_date?: string;
};

export type RecallItem = { id: string; gtin14?: string | null; brand?: string | null; name?: string | null };

export type RecallAlert = { itemId: string; recallNumber: string; gtin14: string };
export type RecallNote = { itemId: string; recallNumber: string; reason: "brand_and_name" };

/** A recall with the GTIN-14s found in its text. */
export type IndexedRecall = RecallRecord & { gtin14: string[] };

/**
 * A label, then one run of digits. Groups join only by one space or one hyphen ("0 12345 67890 5",
 * "6 94161-25911 9"); anything else (a comma, a letter, two spaces, a period) ends the run. The run
 * must END there: a letter, a digit group or a decimal after it means it is not the whole code
 * ("UPC 036000291452A", "UPC 036000291452 2701"), so backtracking to a prefix is refused.
 */
const UPC_LABELED =
  /\b(?:UPC|U\.P\.C\.|GTIN|EAN)\s*(?:code|no\.?|number|#)?\s*[:#-]?\s*(\d+(?:[ -]\d+)*)(?![A-Za-z0-9]|[ -]\d|[.,]\d)/gi;

/**
 * GTINs named in free text, only after a UPC/GTIN/EAN label. The whole run after the label is one
 * code: it is read only when its digit count is exactly 12, 13 or 14 (8 is skipped as UPC-E or GTIN-8) and its check digit is
 * valid (`toGtin14`). A longer or shorter run is rejected, never cut to a prefix: "UPC 036000291452
 * 2701" is a UPC followed by a number, or one wrong code, and no label printed the 14 digits a cut
 * would make. A bare digit run is never read either (about one random 12-14 digit run in ten
 * passes the check digit). A recall that names several codes after one label ("UPC 1..., 2...")
 * yields the first only, the safe side of a miss.
 */
export function extractGtins(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const m of text.matchAll(UPC_LABELED)) {
    // An 8-digit code is skipped: UPC-E ("UPC 0 123455 8") and GTIN-8 look alike, and reading a
    // UPC-E as GTIN-8 names a different product.
    if (m[1].replace(/\D/g, "").length === 8) continue;
    const gtin = toGtin14(m[1]);
    if (gtin) found.add(gtin);
  }
  return [...found];
}

/** The recall with its GTIN-14s read from `product_description` and `code_info`. */
export function indexRecall(r: RecallRecord): IndexedRecall {
  const gtin14 = [...new Set([...extractGtins(r.product_description), ...extractGtins(r.code_info)])];
  return { ...r, gtin14 };
}

const norm = (s: string | null | undefined) =>
  (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function brandAndNameMatch(item: RecallItem, r: RecallRecord): boolean {
  const brand = norm(item.brand);
  const name = norm(item.name);
  if (!brand || !name) return false;
  const hay = ` ${norm(r.recalling_firm)} ${norm(r.product_description)} `;
  // Whole-word brand and whole phrase name: "Kind" does not match "Kindred".
  return hay.includes(` ${brand} `) && hay.includes(` ${name} `);
}

/**
 * Alerts are exact GTIN-14 equality (an item's code is padded the same way, so a UPC-A and its
 * EAN-13 form agree). Notes are brand + name only, never alerts, and only for an item with no
 * alert on that recall.
 */
export function matchRecalls(
  items: RecallItem[],
  recalls: IndexedRecall[]
): { alerts: RecallAlert[]; notes: RecallNote[] } {
  const alerts: RecallAlert[] = [];
  const notes: RecallNote[] = [];
  for (const item of items) {
    const g = item.gtin14 ? toGtin14(item.gtin14) : null;
    for (const r of recalls) {
      if (g && r.gtin14.includes(g)) {
        alerts.push({ itemId: item.id, recallNumber: r.recall_number, gtin14: g });
      } else if (brandAndNameMatch(item, r)) {
        notes.push({ itemId: item.id, recallNumber: r.recall_number, reason: "brand_and_name" });
      }
    }
  }
  return { alerts, notes };
}
