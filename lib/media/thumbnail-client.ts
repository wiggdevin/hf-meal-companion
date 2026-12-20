/** Cached signed read URLs for plate-photo thumbnails (55 min TTL; 30 s for missing). */
import { useEffect, useState } from "react";
import { captureMetaFrom } from "@/lib/capture-client";
import { accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { getRow } from "@/lib/sync/idb";
const THUMBNAIL_URL = "/api/media/thumbnail";
const HOLD_MS = 55 * 60_000;
const NONE_HOLD_MS = 30_000;
const held = new Map<string, { url: string | null; until: number }>();
const inFlight = new Map<string, Promise<string | null>>();
export function resetThumbnailCache(): void { held.clear(); inFlight.clear(); }
export async function entryThumbnailUrl(
  entryId: string, opts: { account?: AccountHandle; fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<string | null> {
  const now = opts.now ?? Date.now;
  let h: AccountHandle;
  try { h = opts.account ?? accountHandle(); } catch { return null; }
  const key = `${h.userId}:${entryId}`;
  const hit = held.get(key);
  if (hit && hit.until > now()) return hit.url;
  const running = inFlight.get(key);
  if (running) return running;
  const work = (async () => {
    try {
      const res = await accountFetch(h, `${THUMBNAIL_URL}?entry=${encodeURIComponent(entryId)}`,
        { headers: { accept: "application/json" } }, { budget: "search", fetchImpl: opts.fetchImpl });
      if (!res.ok) return null;
      const body = await accountJson<{ url?: unknown }>(h, res);
      const url = typeof body.url === "string" && body.url.startsWith("https://") ? body.url : null;
      held.set(key, { url, until: now() + (url === null ? NONE_HOLD_MS : HOLD_MS) });
      return url;
    } catch { return null; }
    finally { inFlight.delete(key); }
  })();
  inFlight.set(key, work);
  return work;
}
export function useEntryThumbnail(entryId: string | null): string | null {
  const [found, setFound] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (entryId === null) return;
    let live = true;
    void entryThumbnailUrl(entryId).catch(() => null).then((url) => { if (live) setFound({ id: entryId, url }); });
    return () => { live = false; };
  }, [entryId]);
  return found?.id === entryId ? found.url : null;
}
export function useEntryPhoto(entryId: string | null): string | null {
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => {
    if (entryId === null) return;
    let live = true;
    void (async () => {
      try {
        const row = await getRow(accountHandle(), "log_entries", entryId);
        if (live && captureMetaFrom(row)?.method === "photo") setPhoto(entryId);
      } catch {}
    })();
    return () => { live = false; };
  }, [entryId]);
  return useEntryThumbnail(photo === entryId ? entryId : null);
}
