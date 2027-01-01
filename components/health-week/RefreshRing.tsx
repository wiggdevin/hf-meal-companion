"use client";
import { ReviewReadings } from "./ReviewReadings";
import { useState } from "react";
import type { Snapshot } from "@/lib/health-week/schema";
import { withNights } from "@/lib/health-week/import";
import { refreshOura } from "@/lib/oura/sync-client";
import { accountHandle } from "@/lib/device/account";

export function RefreshRing({ s, today, save }: {
  s: Snapshot; today: string; save: (s: Snapshot) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [pending, preview] = useState<{ base: Snapshot; next: Snapshot } | null>(null);
  async function sync() {
    setBusy(true); preview(null); setNotice("Checking Oura…");
    try {
      const { result, message } = await refreshOura(accountHandle(), true);
      setNotice(message);
      if (result?.nights.length) {
        const next = withNights(s, result.nights.filter(n => n.date <= today), today);
        preview({ base: s, next });
      }
    } catch { setNotice("Couldn’t confirm the sync. Check your connection and try again."); }
    finally { setBusy(false); }
  }
  return <>
    <p>Sync the past 30 days into your health history. Then review sleep stages, temperature and other available details before saving them to this routine.</p>
    <button type="button" className="rw-button" disabled={busy} onClick={() => void sync()}>Sync Oura and review</button>
    {notice && <p role="status">{notice}</p>}
    {pending && <article className="rw-note">
      <strong>Save these readings to your routine?</strong>
      <p>Matching values will update. Empty fields leave your data in place. Only the latest 120 dates are kept.</p>
      {s.nights.some(n => !pending.next.nights.some(x => x.date === n.date)) &&
        <p role="alert">Saving removes older readings. Download your records first if you want a copy.</p>}
      <details><summary>Review merged readings</summary><ReviewReadings nights={pending.next.nights} /></details>
      {JSON.stringify(pending.base) !== JSON.stringify(s) ? <p>The routine changed. Sync again to review the latest version.</p> :
        <button type="button" className="rw-button" onClick={async () => {
          if (await save(pending.next)) { preview(null); setNotice("Saved ring details."); }
        }}>Save ring details</button>}
      <button type="button" className="rw-text" onClick={() => preview(null)}>Cancel</button>
    </article>}
  </>;
}
