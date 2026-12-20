// Recall matching on exact UPC/GTIN-14 only; brand+name hits become non-alert notes.
import { toGtin14 } from "@/lib/search/gtin";

export type RecallRecord = {
  recall_number: string; product_description?: string; code_info?: string;
  recalling_firm?: string; reason_for_recall?: string; classification?: string; report_date?: string;
};
export type RecallItem = { id: string; gtin14?: string | null; brand?: string | null; name?: string | null };
export type RecallAlert = { itemId: string; recallNumber: string; gtin14: string };
export type RecallNote = { itemId: string; recallNumber: string; reason: "brand_and_name" };
export type IndexedRecall = RecallRecord & { gtin14: string[] };

const UPC_LABELED = /\b(?:UPC|U\.P\.C\.|GTIN|EAN)\s*(?:code|no\.?|number|#)?\s*[:#-]?\s*(\d+(?:[ -]\d+)*)(?![A-Za-z0-9]|[ -]\d|[.,]\d)/gi;
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Only labeled 12–14 digit runs with valid check digits; skips 8-digit UPC-E/GTIN-8. */
export function extractGtins(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const m of text.matchAll(UPC_LABELED)) {
    if (m[1].replace(/\D/g, "").length === 8) continue;
    const gtin = toGtin14(m[1]);
    if (gtin) found.add(gtin);
  }
  return [...found];
}
export const indexRecall = (r: RecallRecord): IndexedRecall => ({
  ...r, gtin14: [...new Set([...extractGtins(r.product_description), ...extractGtins(r.code_info)])],
});
function brandAndNameMatch(item: RecallItem, r: RecallRecord): boolean {
  const brand = norm(item.brand); const name = norm(item.name);
  if (!brand || !name) return false;
  const hay = ` ${norm(r.recalling_firm)} ${norm(r.product_description)} `;
  return hay.includes(` ${brand} `) && hay.includes(` ${name} `);
}
export function matchRecalls(items: RecallItem[], recalls: IndexedRecall[]): { alerts: RecallAlert[]; notes: RecallNote[] } {
  const alerts: RecallAlert[] = []; const notes: RecallNote[] = [];
  for (const item of items) {
    const g = item.gtin14 ? toGtin14(item.gtin14) : null;
    for (const r of recalls) {
      if (g && r.gtin14.includes(g)) alerts.push({ itemId: item.id, recallNumber: r.recall_number, gtin14: g });
      else if (brandAndNameMatch(item, r)) notes.push({ itemId: item.id, recallNumber: r.recall_number, reason: "brand_and_name" });
    }
  }
  return { alerts, notes };
}
