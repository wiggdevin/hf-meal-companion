"use client";

import { useEffect, useRef, type MutableRefObject } from "react";
import type { ActionFeedbackNotice } from "@/components/ui/ActionFeedback";
import type { RelogStart } from "@/components/today/useRelogBatches";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import type { FavoriteRow } from "@/lib/favorites";
import { batchMessage } from "@/lib/log/relog-batch";
import { favoriteRelog, savedMealRefs } from "@/lib/log/quick-relog";
import type { LoggedFood, SlotId, StoredDay } from "@/lib/types";

/** Log sheet adapter for one-tap re-log sharing the sheet's `inFlightRef` guard. */
export function useSheetRelog({ onRelog, onClose, notify, inFlightRef, setSubmitting, at, slot, days }: {
  onRelog?: RelogStart; onClose: () => void; notify: (notice: ActionFeedbackNotice) => void;
  inFlightRef: MutableRefObject<boolean>; setSubmitting: (on: boolean) => void;
  at?: Date; slot: SlotId; days: Record<string, StoredDay>;
}) {
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function relog(entries: LoggedFood[], durableKey?: string, claimed = false) {
    if (!onRelog || (!claimed && inFlightRef.current)) return;
    inFlightRef.current = true; setSubmitting(true);
    try {
      const batch = await onRelog(entries, { at, slot, durableKey });
      if (!alive.current) return;
      if (batch?.receipts.some((r) => r.state === "done" || r.state === "replayed")) { onClose(); return; }
      notify({ tone: "error", message: batch ? batchMessage(batch) : "That did not log. Try again." });
    } finally { inFlightRef.current = false; if (alive.current) setSubmitting(false); }
  }

  async function relogFavorite(fav: FavoriteRow): Promise<boolean> {
    if (!onRelog || fav.kind === "recipe") return false;
    if (inFlightRef.current) return true;
    inFlightRef.current = true;
    const account = currentAccountOrNull();
    let handedOn = false;
    try {
      const refs = fav.kind === "meal" ? await savedMealRefs(fav.id, account) : null;
      if (!alive.current || !account || !isCurrent(account)) return true;
      const before = favoriteRelog(fav, days, refs);
      if (!before) return false;
      handedOn = true; await relog([before.entry], undefined, true); return true;
    } finally { if (!handedOn) inFlightRef.current = false; }
  }

  return { relog, relogFavorite, canRelog: (fav: FavoriteRow) => Boolean(onRelog) && fav.kind !== "recipe" };
}
