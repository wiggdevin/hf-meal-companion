"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { aisleLabel, type Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { StoreRequestFailed, type StoreOp } from "@/lib/shopping/stores-client";
import { fullOrder, moveSection } from "@/lib/shopping/walk-order";

/**
 * "Section order" for the store Shop mode is set to (Phase 20 2a, S7): the 12 sections in this
 * store's walk order, moved with up and down buttons (no drag). Save sends the whole order with the
 * store's revision; Reset to default sends no order. A stale revision reloads the store, puts the
 * newer order on the screen and says so.
 */
export default function SectionOrderSheet({ store, editStore, onSaved }: {
  store: SavedStore;
  editStore: (change: StoreOp) => Promise<SavedStore>;
  /** The order the store has now, once a save or reset landed; Shop mode follows it at once. */
  onSaved: (order: Aisle[] | null) => void;
}) {
  const [draft, setDraft] = useState<Aisle[]>(() => fullOrder(store.aisleOrder));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A newer revision of this store (another device, or a stale save's reload) replaces the draft.
  const revision = `${store.placeId}:${store.rev}`;
  const [seen, setSeen] = useState(revision);
  if (seen !== revision) { setSeen(revision); setDraft(fullOrder(store.aisleOrder)); }

  const changed = draft.join() !== fullOrder(store.aisleOrder).join();
  async function send(order: Aisle[] | null) {
    setBusy(true);
    setProblem(null);
    try {
      const saved = await editStore({ op: "set_order", placeId: store.placeId, order, rev: store.rev });
      onSaved(saved.aisleOrder);
    } catch (cause) {
      setProblem(cause instanceof StoreRequestFailed ? cause.message : "That order didn't save. Try again.");
    } finally { setBusy(false); }
  }

  return <Disclosure variant="row" title="Section order" heading={3}>
    <div className="flex flex-col gap-2">
      <p className="m-0 text-tiny text-muted">Sections as you walk {store.name}.</p>
      <ol className="m-0 flex list-none flex-col gap-1 p-0">
        {draft.map((aisle, index) => <li key={aisle} className="flex items-center justify-between gap-2">
          <span className="text-body-md">{aisleLabel(aisle)}</span>
          <span className="flex gap-1">
            <Button variant="secondary" shape="circle" disabled={busy || index === 0}
              aria-label={`Move ${aisleLabel(aisle)} up`} onClick={() => setDraft(moveSection(draft, index, -1))}>
              <ArrowUp size={18} aria-hidden="true" /></Button>
            <Button variant="secondary" shape="circle" disabled={busy || index === draft.length - 1}
              aria-label={`Move ${aisleLabel(aisle)} down`} onClick={() => setDraft(moveSection(draft, index, 1))}>
              <ArrowDown size={18} aria-hidden="true" /></Button>
          </span>
        </li>)}
      </ol>
      {problem && <p role="alert" className="m-0 text-caption text-alert">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy || !changed} onClick={() => void send(draft)}>Save order</Button>
        <Button variant="tertiary" disabled={busy || store.aisleOrder === null} onClick={() => void send(null)}>
          Reset to default</Button>
      </div>
    </div>
  </Disclosure>;
}
