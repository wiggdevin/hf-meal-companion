"use client";
import { useRef } from "react";
import { useRoutine } from "./useRoutine";
import Pantry from "./Pantry";
import type { StoreAlertProps } from "./StoreAlert";
import { duePickups } from "@/lib/health-week/supplements";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { PlannedPart } from "@/lib/shopping/week/foods";

export type ShopRoutineProps = {
  today: string;
  store?: SavedStore | null;
  stores?: readonly SavedStore[];
  onArrive?: StoreAlertProps["onArrive"];
  onSaveStore?: StoreAlertProps["onSaveStore"];
  onClearedParts?: (parts: readonly PlannedPart[]) => void;
};

export default function ShopRoutine({ today, store, stores, onArrive, onSaveStore, onClearedParts }: ShopRoutineProps) {
  const { s, error, busy, change } = useRoutine();
  const heading = useRef<HTMLElement>(null);
  const pickups = s ? duePickups(s) : [];
  return <details open className="min-w-0 w-full rounded-2xl border border-hairline bg-surface p-4 text-charcoal">
    <summary ref={heading} className="min-h-11 cursor-pointer py-2 text-body-md font-medium">
      Weekly costs &amp; reminders
      {!!pickups.length && <span className="mt-1 block text-caption font-normal text-graphite">
        {pickups.length} private {pickups.length === 1 ? "pickup" : "pickups"}
      </span>}
    </summary>
    {error && <p role="status" className="text-caption text-muted">{error}</p>}
    {s && pickups.map((item, i) => <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline py-2" key={i}>
      <span className="min-w-0 flex-1 break-words text-body">{item.name}</span>
      <button type="button" className="tap min-h-11 shrink-0 rounded-full bg-fog px-3 text-caption font-medium text-charcoal" aria-label={`Picked up ${item.name}`} disabled={busy}
        onClick={() => { heading.current?.focus(); void change(s.items.indexOf(item), "remove_pickup", today); }}>Picked up</button>
    </div>)}
    <div className="mt-2">
      <Pantry
        today={today}
        inShop
        store={store}
        stores={stores}
        onArrive={onArrive}
        onSaveStore={onSaveStore}
        onClearedParts={onClearedParts}
        pendingSupplements={pickups.map((x) => x.name)}
      />
    </div>
  </details>;
}
