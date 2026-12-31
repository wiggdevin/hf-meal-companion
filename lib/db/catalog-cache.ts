/** Account-scoped IndexedDB cache of touched catalog revisions for offline snapshots. */
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { toGtin14 } from "@/lib/search/gtin";
import { CATALOG_STORE, openAccountDb } from "@/lib/sync/idb";
import type { Portion } from "@/lib/foods/portions";
import type { PolicyVerdict } from "@/lib/policy/constraints";
export type CachedPortion = { id: number; description: string; gramWeight: number; isDefault: boolean };
export type CachedRevision = {
  revision_id: number; catalog_food_id: number; description: string; brand: string | null;
  source: string; version_label: string; per_100g: Record<string, number | null>;
  portions: CachedPortion[]; kcalPer100g?: number | null;
  per100g?: { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null } | null;
  servingPortions?: Portion[]; defaultPortion?: Portion | null;
  gtin14?: string; food_ref_id?: string; allergen_tags?: string[]; policy?: PolicyVerdict;
  /** Absent on rows saved before it was kept; null when the product has no list. */
  ingredients_text?: string | null;
  rules_epoch?: number; membership_epoch?: number; verdict_epoch?: number; cached_at: string;
  /** When the scan was answered, once later details have moved `cached_at` on. */
  scanned_at?: string;
};
export async function getRevision(id: number, h: AccountHandle = accountHandle()): Promise<CachedRevision | undefined> {
  const row = (await (await openAccountDb(h)).get(CATALOG_STORE, id)) as CachedRevision | undefined;
  assertCurrent(h);
  return row;
}
/** The one form of a barcode on this phone, saved or asked for: 14 digits. A code that fails its check digit stays as it came. */
export const savedCode = (code: string): string => toGtin14(code) ?? code;
/** Pick highest `revision_id` for a GTIN so a newer scan always supersedes an older verdict. */
export async function getByGtin(code: string, h: AccountHandle = accountHandle()): Promise<CachedRevision | undefined> {
  const rows = (await (await openAccountDb(h)).getAll(CATALOG_STORE)) as CachedRevision[];
  assertCurrent(h);
  const gtin14 = savedCode(code);
  return rows.filter((r) => r.gtin14 !== undefined && savedCode(r.gtin14) === gtin14)
    // Details read over a scan keep its code only while no other scan of it is later.
    .filter((r, _, all) => !r.scanned_at || all.every((o) => (o.scanned_at ?? o.cached_at) <= r.scanned_at!))
    .reduce<CachedRevision | undefined>((best, r) => (!best || r.revision_id > best.revision_id ? r : best), undefined);
}
export async function putRevision(row: CachedRevision, h: AccountHandle = accountHandle()): Promise<void> {
  const db = await openAccountDb(h);
  assertCurrent(h);
  await db.put(CATALOG_STORE, row.gtin14 === undefined ? row : { ...row, gtin14: savedCode(row.gtin14) });
}
/** Read and write in one transaction, so a scan saved in between is not written over. */
export async function updateRevision(id: number, next: (old?: CachedRevision) => CachedRevision, h: AccountHandle = accountHandle()): Promise<CachedRevision> {
  const db = await openAccountDb(h);
  assertCurrent(h);
  const tx = db.transaction(CATALOG_STORE, "readwrite");
  const row = next((await tx.store.get(id)) as CachedRevision | undefined);
  await tx.store.put(row);
  await tx.done;
  return row;
}
/** Evict only barcode-cached rows (`gtin14 !== undefined`), keeping search-detail rows intact. */
export async function evictOlderThan(days: number, now: number = Date.now(), h: AccountHandle = accountHandle()): Promise<number> {
  const cutoff = now - days * 86_400_000;
  const db = await openAccountDb(h);
  const tx = db.transaction(CATALOG_STORE, "readwrite");
  const rows = (await tx.store.getAll()) as CachedRevision[];
  assertCurrent(h);
  let removed = 0;
  for (const row of rows) {
    if (row.gtin14 !== undefined && row.scanned_at === undefined && Date.parse(row.cached_at) < cutoff) {
      await tx.store.delete(row.revision_id);
      removed += 1;
    }
  }
  await tx.done;
  return removed;
}
