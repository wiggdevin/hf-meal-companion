"use client";
import { useState } from "react";
import { refreshOura } from "@/lib/oura/sync-client";
import { accountHandle } from "@/lib/device/account";

export function RefreshRing() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function sync() {
    setBusy(true); setNotice("Checking Oura…");
    try { setNotice((await refreshOura(accountHandle(), false)).message); }
    catch { setNotice("Couldn’t confirm the sync. Check your connection and try again."); }
    finally { setBusy(false); }
  }
  return <>
    <p>Refresh 30 days of available Oura readings in your health history. No separate routine copy is needed.</p>
    <button type="button" className="rw-button" disabled={busy} onClick={() => void sync()}>Sync Oura now</button>
    {notice && <p role="status">{notice}</p>}
  </>;
}
