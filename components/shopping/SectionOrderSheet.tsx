"use client";
import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useBusyError } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { aisleLabel, type Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { StoreRequestFailed, type StoreOp } from "@/lib/shopping/stores-client";
import { fullOrder, moveSection } from "@/lib/shopping/walk-order";

/** Reorders a saved store's 12 aisle sections using accessible up/down buttons. */
export default function SectionOrderSheet({ store, editStore, onSaved }: {
  store: SavedStore; editStore: (change: StoreOp) => Promise<SavedStore>; onSaved: (order: Aisle[] | null) => void;
}) {
  const [draft, setDraft] = useState<Aisle[]>(() => fullOrder(store.aisleOrder));
  const { busy, error: problem, run } = useBusyError();
  const revision = `${store.placeId}:${store.rev}`; const [seen, setSeen] = useState(revision);
  if (seen !== revision) { setSeen(revision); setDraft(fullOrder(store.aisleOrder)); }
  const send = (order: Aisle[] | null) => void run(async () => {
    try { onSaved((await editStore({ op: "set_order", placeId: store.placeId, order, rev: store.rev })).aisleOrder); }
    catch (c) { throw new Error(c instanceof StoreRequestFailed ? c.message : "That order didn't save. Try again."); }
  }, "That order didn't save. Try again.");
  const changed = draft.join() !== fullOrder(store.aisleOrder).join();
  return <Disclosure variant="row" title="Section order" heading={3}><div className="flex flex-col gap-2">
    <p className="m-0 text-tiny text-muted">Sections as you walk {store.name}.</p>
    <ol className="m-0 flex list-none flex-col gap-1 p-0">{draft.map((a, i) => (
      <li key={a} className="flex items-center justify-between gap-2"><span className="text-body-md">{aisleLabel(a)}</span>
        <span className="flex gap-1"><Button variant="secondary" shape="circle" disabled={busy || i === 0}
          aria-label={`Move ${aisleLabel(a)} up`} onClick={() => setDraft(moveSection(draft, i, -1))}>
          <ArrowUp size={18} aria-hidden="true" /></Button>
          <Button variant="secondary" shape="circle" disabled={busy || i === draft.length - 1}
            aria-label={`Move ${aisleLabel(a)} down`} onClick={() => setDraft(moveSection(draft, i, 1))}>
            <ArrowDown size={18} aria-hidden="true" /></Button></span></li>))}</ol>
    {problem && <p role="alert" className="m-0 text-caption text-alert">{problem}</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="primary" disabled={busy || !changed} onClick={() => send(draft)}>Save order</Button>
      <Button variant="tertiary" disabled={busy || store.aisleOrder === null} onClick={() => send(null)}>Reset to default</Button>
    </div></div></Disclosure>;
}
