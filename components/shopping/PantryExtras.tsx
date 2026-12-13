"use client";

import { useState } from "react";
import Notice from "@/components/ui/Notice";
import { formatMoney } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import type { PantryItem, ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { pantryNeedsReconfirm, pantrySavings } from "@/lib/shopping/value";

/** B4 (D5): what confirmed stock saved on this list; only while the price book is ready. */
export function PantrySavingsLine({ lines, windows, prices, currency, asOf }: {
  lines: readonly ShoppingLine[]; windows?: readonly ShoppingPurchaseWindow[];
  prices: PriceBookState; currency: string | null; asOf: string;
}) {
  if (prices.status !== "ready") return null;
  const savings = pantrySavings({ lines, windows, quotes: prices.quotes, currency, asOf });
  if (!savings) return null;
  const unpriced = savings.unpricedLines
    ? ` ${savings.unpricedLines} stocked ${savings.unpricedLines === 1 ? "item has" : "items have"} no price yet.` : "";
  const lead = savings.pricedLines
    ? `Your stock saved about ${formatMoney(savings.amount, currency)} on this list.` : "";
  return <p className="m-0 text-sm">{`${lead}${unpriced}`.trim()}</p>;
}

/** B4 (D6) + JD-005: "Still have it?" for rows confirmed 11+ days ago (11–14 near expiry and
 *  >14 stale), re-confirmed as they are. */
export function StillHaveIt({ pantry, today, onReconfirm }: {
  pantry: readonly PantryItem[]; today: string; onReconfirm?: (item: PantryItem) => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!onReconfirm) return null;
  const due = pantry.filter((item) => pantryNeedsReconfirm(item, today));
  // A conflict refresh can clear the last due row; the notice stays so its explanation is not lost.
  if (due.length === 0 && !error) return null;
  async function reconfirm(item: PantryItem) {
    setBusy(item.id); setError(null);
    try { await onReconfirm!(item); }
    catch (cause) { setError(cause instanceof Error ? cause.message : `${item.name} was not confirmed. Try again.`); }
    finally { setBusy(null); }
  }
  return <div className="flex flex-col gap-2">
    {due.length > 0 && <>
      <h3 className="m-0 text-base font-semibold">Still have it?</h3>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">{due.map((item) => <li key={item.id}
        className="flex min-h-11 items-center justify-between gap-2">
        <span>{item.name}{item.confirmedGrams === null ? "" : ` · ${item.confirmedGrams} g`}</span>
        <button type="button" className="tap min-h-11 rounded-full px-4 text-sm font-medium"
          data-pantry-reconfirm={item.id}
          disabled={busy !== null} aria-busy={busy === item.id || undefined}
          aria-label={`Yes, I still have ${item.name}`} onClick={() => void reconfirm(item)}>Yes, still have it</button>
      </li>)}</ul>
    </>}
    {error && <Notice tone="error" title={error} />}
  </div>;
}
