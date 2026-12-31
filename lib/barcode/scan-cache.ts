/** Account-scoped offline barcode cache and reconnect retry queue. */
import { evictOlderThan, getByGtin, putRevision, savedCode, type CachedRevision } from "@/lib/db/catalog-cache";
import { accountHandle, accountKey, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";

export const PENDING_SCANS_NAME = "pending_scans";
export const SCAN_CACHE_RETENTION_DAYS = 30;
export type PendingScan = { gtin14: string; at: string };

export const pendingScansKey = (): string | null => {
  const h = currentAccountOrNull();
  return h === null ? null : accountKey(h, PENDING_SCANS_NAME);
};

export async function rememberScan(
  gtin14: string, revision: CachedRevision, h: AccountHandle = accountHandle(),
): Promise<void> {
  await putRevision({ ...revision, gtin14 }, h);
  await evictOlderThan(SCAN_CACHE_RETENTION_DAYS, Date.now(), h);
}

export async function resolveOffline(gtin14: string, h: AccountHandle = accountHandle()): Promise<CachedRevision | null> {
  const row = await getByGtin(gtin14, h);
  return row && Date.now() - Date.parse(row.scanned_at ?? row.cached_at) <= SCAN_CACHE_RETENTION_DAYS * 86_400_000 ? row : null;
}

export function readPendingScans(): PendingScan[] {
  const key = pendingScansKey();
  if (key === null) return [];
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as PendingScan[]) : [];
  } catch { return []; }
}

function writePendingScans(rows: PendingScan[]): void {
  const key = pendingScansKey();
  if (key === null) return;
  try { localStorage.setItem(key, JSON.stringify(rows)); } catch { /* convenience queue */ }
}

export function addPendingScan(code: string, at: string = new Date().toISOString()): void {
  const rows = readPendingScans(), gtin14 = savedCode(code);
  if (!rows.some((r) => savedCode(r.gtin14) === gtin14)) writePendingScans([...rows, { gtin14, at }]);
}

export const clearPendingScan = (code: string): void =>
  writePendingScans(readPendingScans().filter((r) => savedCode(r.gtin14) !== savedCode(code)));

export function startPendingScanReplay(replay: (gtin14: string) => Promise<void>): () => void {
  if (typeof window === "undefined") return () => {};
  const onOnline = (): void => {
    const h = currentAccountOrNull();
    for (const row of readPendingScans()) {
      void replay(row.gtin14).then(
        () => { if (h !== null && isCurrent(h)) clearPendingScan(row.gtin14); },
        () => {},
      );
    }
  };
  window.addEventListener("online", onOnline);
  return () => window.removeEventListener("online", onOnline);
}
