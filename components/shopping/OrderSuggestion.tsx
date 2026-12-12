"use client";

import { useState } from "react";
import Notice from "@/components/ui/Notice";
import { aisleLabel, type Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { StoreRequestFailed, type StoreOp } from "@/lib/shopping/stores-client";

/**
 * "Use the order from your last trip?" (Phase 20 2a, S7). The last trip at this store implied an
 * order that differs from the one in use; Use keeps it as the store's order, Keep mine drops the
 * suggestion. Either way the answer names the suggestion's own timestamp, so a newer one is never
 * lost to a stale tap.
 */
export default function OrderSuggestion({ store, offer, editStore, onUsed }: {
  store: SavedStore;
  offer: { order: Aisle[]; suggestedAt: string };
  editStore: (change: StoreOp) => Promise<SavedStore>;
  onUsed: (order: Aisle[] | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function answer(kind: "accept_suggestion" | "dismiss_suggestion") {
    setBusy(true);
    setProblem(null);
    try {
      const saved = await editStore({ op: kind, placeId: store.placeId, suggestedAt: offer.suggestedAt });
      if (kind === "accept_suggestion") onUsed(saved.aisleOrder);
    } catch (cause) {
      setProblem(cause instanceof StoreRequestFailed ? cause.message : "That didn't save. Try again.");
    } finally { setBusy(false); }
  }
  return <Notice tone="info" title="Use the order from your last trip?"
    action={{ label: "Use", onClick: () => void answer("accept_suggestion"), disabled: busy }}>
    <span className="block">{offer.order.map(aisleLabel).join(", ")}</span>
    <button type="button" disabled={busy} onClick={() => void answer("dismiss_suggestion")}
      className="tap mt-1 min-h-11 text-caption font-medium underline">Keep mine</button>
    {problem && <span role="alert" className="block text-caption text-alert">{problem}</span>}
  </Notice>;
}
