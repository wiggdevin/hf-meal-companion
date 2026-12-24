"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { shoppingFocusActive } from "@/lib/shopping/focus";
import { heldShoppingFocus, refreshShoppingFocus, ShoppingFocusSuperseded, undoShoppingFocusWrite, writeShoppingFocus } from "@/lib/shopping/focus-client";

export const focusEndLabel = (until: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" }).format(new Date(until));

export default function ShoppingFocusToggle() {
  const [until, setUntil] = useState<string | null>(() => heldShoppingFocus()?.until ?? null);
  const [busy, setBusy] = useState(false);
  const [undoId, setUndoId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const h = currentAccountOrNull();
    if (!h) return;
    const sync = () => setUntil(heldShoppingFocus(h.userId)?.until ?? null);
    window.addEventListener(SYNCED_EVENT, sync);
    let live = true;
    void refreshShoppingFocus(h).then(() => { if (live && isCurrent(h)) sync(); });
    return () => { live = false; window.removeEventListener(SYNCED_EVENT, sync); };
  }, []);

  // The server keeps the last end date after it passes, and a past date is off.
  const on = until !== null && shoppingFocusActive(until, new Date());
  async function run(kind: "toggle" | "undo") {
    const h = currentAccountOrNull();
    if (!h || busy || (kind === "undo" && !undoId)) return;
    setBusy(true); setMessage(null);
    if (kind === "toggle") setUndoId(null);
    try {
      if (kind === "toggle") {
        const answer = await writeShoppingFocus(h, !on);
        if (!isCurrent(h)) return;
        setUntil(answer.until); setUndoId(answer.actionId);
      } else {
        await undoShoppingFocusWrite(h, undoId!);
        if (!isCurrent(h)) return;
        setUndoId(null); setUntil(heldShoppingFocus(h.userId)?.until ?? null);
      }
    } catch (cause) {
      if (!isCurrent(h)) return;
      if (kind === "undo") { if (cause instanceof ShoppingFocusSuperseded) setUndoId(null); setUntil(heldShoppingFocus(h.userId)?.until ?? null); }
      setMessage(kind === "undo"
        ? (cause instanceof ShoppingFocusSuperseded ? "A newer choice is already in place, so nothing was changed." : "That did not undo. Try again.")
        : "That did not save. Try again.");
    } finally { if (isCurrent(h)) setBusy(false); }
  }

  return (
    <section aria-label="Use my list" className="flex flex-col gap-2">
      <p className="m-0 text-caption text-charcoal">
        {on ? `Meal ideas favor what is on your list and in your pantry until ${focusEndLabel(until)}.`
          : "Turn on to have meal ideas favor what is on your list and in your pantry."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" role="switch" aria-label="Use my list" aria-checked={on} disabled={busy} onClick={() => void run("toggle")}>
          {on ? "Stop using my list" : "Use my list"}
        </Button>
        {undoId && <Button variant="ghost" disabled={busy} onClick={() => void run("undo")}>Undo</Button>}
      </div>
      {message && <Notice tone="attention" title={message} />}
    </section>
  );
}
