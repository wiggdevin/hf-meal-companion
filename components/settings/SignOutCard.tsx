"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import { currentAccountOrNull } from "@/lib/device/account";
import { signOutHere, signOutNotice } from "@/lib/device/sign-out";
import { browserClient } from "@/lib/supabase/client";
import { CAPTION } from "./settings-styles";

export default function SignOutCard() {
  const [notice, setNotice] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const signOut = async () => {
    const h = currentAccountOrNull(); if (busy || !h) return;
    if (notice === null) { const text = await signOutNotice(h.userId); if (text !== null) { setNotice(text); return; } }
    setBusy(true); void signOutHere(browserClient().auth, h.userId);
  };
  return <section aria-label="Sign out" className="flex flex-col gap-2 py-3">
    {notice && <p role="status" className="m-0 text-caption text-graphite">{notice}</p>}
    <div className="flex items-center justify-between gap-3">
      <p className={`m-0 min-w-0 ${CAPTION}`}>Your meals stay on this phone and come back when you sign in again.</p>
      <Button variant={notice ? "danger" : "secondary"} size="sm" className="shrink-0" disabled={busy}
        data-armed={notice ? "true" : undefined} onClick={() => { void signOut(); }}>
        {notice ? "Sign out anyway" : "Sign out"}</Button>
    </div>
  </section>;
}
