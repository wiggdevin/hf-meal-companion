"use client";
import { useState } from "react";
import PantryPanel from "@/components/shopping/PantryPanel";
import { errMsg, ShopCard } from "@/components/shopping/shared";
import Notice from "@/components/ui/Notice";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import { formatMoney } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PantryItem, ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { pantryNeedsReconfirm, pantrySavings } from "@/lib/shopping/value";

const PantryPhotoSheet = lazySheet(() => import("@/components/shopping/PantryPhotoSheet"), "Snap your pantry");
export type PantryTabProps = {
  pantry: readonly PantryItem[]; removing: ReadonlySet<string>; pantryError: string | null;
  recalls: ReadonlyMap<string, readonly RecallReportAlert[]>; onRemove?: (item: PantryItem) => void;
  onUpdateGrams?: (item: PantryItem, grams: number | null) => Promise<void>;
  onReconfirm?: (item: PantryItem) => Promise<void>; onPantryPhoto?: (items: PantryItem[]) => void;
  lines: readonly ShoppingLine[]; windows: readonly ShoppingPurchaseWindow[];
  prices?: PriceBookState; currency: string | null; today: string;
};

/** Pantry tab: PantryPanel ("Have already") and StillHaveIt / PantrySavingsLine card. */
export default function PantryTab({
  pantry, removing, pantryError, recalls, onRemove, onUpdateGrams, onReconfirm, onPantryPhoto,
  lines, windows, prices, currency, today,
}: PantryTabProps) {
  const [photoOpen, setPhotoOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  useIdlePreload([PantryPhotoSheet]);
  const due = onReconfirm ? pantry.filter((i) => pantryNeedsReconfirm(i, today)) : [];
  const savings = prices?.status === "ready" ? pantrySavings({ lines, windows, quotes: prices.quotes, currency, asOf: today }) : null;
  const [mounted, setMounted] = useState(due.length > 0);
  if (due.length > 0 && !mounted) setMounted(true);
  async function confirm(item: PantryItem) {
    setBusyId(item.id); setErr(null);
    try { await onReconfirm!(item); } catch (c) { setErr(errMsg(c, `${item.name} was not confirmed. Try again.`)); }
    finally { setBusyId(null); }
  }
  const savingsText = savings ? [
    savings.pricedLines ? `Your stock saved about ${formatMoney(savings.amount, currency)} on this list.` : "",
    savings.unpricedLines ? `${savings.unpricedLines} stocked ${savings.unpricedLines === 1 ? "item has" : "items have"} no price yet.` : "",
  ].filter(Boolean).join(" ") : "";

  return <div className="flex flex-col gap-4">
    <PantryPanel primaryCard pantry={pantry} removing={removing} error={pantryError} recalls={recalls}
      onRemove={onRemove} onUpdateGrams={onUpdateGrams} onSnapPantry={onPantryPhoto ? () => setPhotoOpen(true) : undefined} />
    {(mounted || due.length > 0 || Boolean(savings)) && <ShopCard label="Still have it?" card="pantry-reconfirm">
      {(due.length > 0 || err) && <div className="flex flex-col gap-2">
        {due.length > 0 && <><h3 className="m-0 text-base font-semibold">Still have it?</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">{due.map((i) => (
            <li key={i.id} className="flex min-h-11 items-center justify-between gap-2">
              <span>{i.name}{i.confirmedGrams === null ? "" : ` · ${i.confirmedGrams} g`}</span>
              <button type="button" className="tap min-h-11 rounded-full px-4 text-sm font-medium"
                data-pantry-reconfirm={i.id} disabled={busyId !== null} aria-busy={busyId === i.id || undefined}
                aria-label={`Yes, I still have ${i.name}`} onClick={() => void confirm(i)}>Yes, still have it</button></li>
          ))}</ul></>}
        {err && <Notice tone="error" title={err} />}
      </div>}
      {savingsText && <p className="m-0 text-sm">{savingsText}</p>}
    </ShopCard>}
    {photoOpen && onPantryPhoto && <PantryPhotoSheet onConfirmed={onPantryPhoto} onClose={() => setPhotoOpen(false)} />}
  </div>;
}
