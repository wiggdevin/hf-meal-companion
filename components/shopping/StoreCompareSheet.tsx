"use client";
import { useState } from "react";
import Sheet from "@/components/Sheet";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import { errMsg, ShopCard } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { compareStores, formatQuoteAge, type StoreComparison } from "@/lib/shopping/compare-stores";
import { formatMoney } from "@/lib/shopping/labels";
import type { PriceBookState } from "@/lib/shopping/price-book-client";
import { normalizePriceMode, type PriceBookQuote, type PriceMode } from "@/lib/shopping/pricing";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { lineValue } from "@/lib/shopping/value";

export type StoreCompareSheetProps = {
  openLines: readonly ShoppingLine[]; windows: readonly ShoppingPurchaseWindow[];
  period: (Pick<ShoppingPeriod, "currency" | "budgetAmount"> & { priceMode?: PriceMode }) | null;
  stores: readonly SavedStore[]; prices: PriceBookState; today: string; readComplete: boolean;
  onRetryPrices?: () => void; onChooseStore?: (placeId: string) => Promise<void>;
  onChangePriceMode?: (mode: PriceMode) => Promise<void>; inline?: boolean;
  valueLines?: readonly ShoppingLine[]; weekChecked?: (line: ShoppingLine) => boolean | null; onClose: () => void;
};
const plural = (n: number) => n === 1 ? "item" : "items";

function ValueTable({ lines, quotes, currency, asOf, weekChecked }: {
  lines: readonly ShoppingLine[]; quotes: readonly PriceBookQuote[]; currency: string | null; asOf: string;
  weekChecked?: (line: ShoppingLine) => boolean | null;
}) {
  const open = lines.filter((l) => !((l.origin === "plan" ? weekChecked?.(l) ?? null : null) ?? l.checked));
  if (!open.length) return null;
  const cell = (v: number | null) => v === null ? "—" : formatMoney(v, currency);
  return <ShopCard label="Value">
    <h2 className="m-0 text-title font-semibold">Value</h2>
    <p className="ground-muted m-0 text-sm">From each item&apos;s latest price in the last 30 days, at its store when one is set.</p>
    <table className="w-full text-sm"><thead><tr className="text-left text-muted">
      <th scope="col" className="py-1 font-medium">Item</th><th scope="col" className="py-1 pl-3 text-right font-medium">Per 100 g</th>
      <th scope="col" className="py-1 pl-3 text-right font-medium">Per 30 g protein</th></tr></thead>
    <tbody>{open.map((l) => { const v = lineValue({ line: l, quotes, currency, asOf }); return <tr key={l.id}>
      <th scope="row" className="border-t border-hairline py-2 text-left font-normal">{l.name}</th>
      <td className="numeral border-t border-hairline py-2 text-right">{cell(v.per100g)}</td>
      <td className="numeral border-t border-hairline py-2 text-right">{cell(v.per30gProtein)}</td></tr>; })}</tbody></table>
  </ShopCard>;
}

function statusNotices(c: StoreComparison, count: number) {
  const n: { tone: "attention" | "info" | "neutral" | "success"; title: string; body: string }[] = [];
  const add = (tone: "attention" | "info" | "neutral" | "success", title: string, body: string) => n.push({ tone, title, body });
  const m = (v: number) => formatMoney(v, c.currency);
  if (!c.readComplete) add("attention", "Part of this list didn't load.", "Shown amounts are lower bounds and no whole-list winner is named.");
  if (count === 1) add("info", "Only one saved store.",
    "Save another store to compare baskets side by side. One store is never called cheapest on its own.");
  if (c.mixedCurrency) add("attention", `Prices are in more than one currency (${c.currencies.join(", ")}).`,
    "No store is named cheapest across mixed currencies.");
  if (!c.hasAnyFreshPrice && !c.mixedCurrency) add(c.hasStalePrices ? "attention" : "neutral",
    c.hasStalePrices ? "Only old prices are on file." : c.currency === null ? "No currency set yet." : "No prices on file for these items yet.",
    c.hasStalePrices ? "Prices older than 30 days are left out. Record fresh prices in Shop mode to compare stores."
      : c.currency === null ? "Set a currency on this list or record prices in Shop mode to compare stores."
        : "Record prices as you tick items in Shop mode to compare your saved stores.");
  if (c.hasStalePrices && c.hasAnyFreshPrice) add("attention", "Some saved prices are over 30 days old.",
    "Old prices are left out so totals stay accurate.");
  if (count >= 2 && c.winner?.kind === "cheapest") add("success",
    `${c.winner.storeName} is cheapest for all ${c.totalLines} ${plural(c.totalLines)} (${m(c.winner.total)}).`,
    `Every saved store has a fresh price for every open item in ${c.currency}. Choosing a store below is up to you.`);
  if (count >= 2 && c.winner?.kind === "tied") add("info",
    `Tied lowest at ${m(c.winner.total)} (${c.winner.storeNames.join(" and ")}).`,
    `Every saved store has a fresh price for all ${c.totalLines} ${plural(c.totalLines)} in ${c.currency}.`);
  return n;
}

/** On-demand or inline store basket comparison priced strictly per saved store from the price book. */
export default function StoreCompareSheet({
  openLines, windows, period, stores, prices, today, readComplete, onRetryPrices, onChooseStore,
  onChangePriceMode, inline = false, valueLines, weekChecked, onClose,
}: StoreCompareSheetProps) {
  const [busyId, setBusyId] = useState<string | null>(null); const [modeBusy, setModeBusy] = useState(false);
  const [localMode, setLocalMode] = useState<PriceMode | null>(null); const [err, setErr] = useState<string | null>(null);
  const mode = localMode ?? normalizePriceMode(period?.priceMode);
  const cmp = prices.status === "ready"
    ? compareStores({ period, openLines, windows, stores, quotes: prices.quotes, priceMode: mode, asOf: today, readComplete }) : null;
  async function run<T>(setBusy: (v: T) => void, on: T, off: T, work: () => Promise<void>, fb: string, onErr?: () => void) {
    setBusy(on); setErr(null);
    try { await work(); } catch (c) { onErr?.(); setErr(errMsg(c, fb)); } finally { setBusy(off); }
  }
  const body = <div className="flex flex-col gap-3">
    {err && <Notice tone="error" title={err} />}
    <PriceModeSelector value={mode} disabled={modeBusy} showDescription={false} onChange={(next) => {
      setLocalMode(next);
      if (onChangePriceMode) void run(setModeBusy, true, false, () => onChangePriceMode(next),
        "Could not save price mode. Try again.", () => setLocalMode(null));
    }} />
    {cmp && <p className="m-0 text-tiny text-muted">{cmp.modeNote}</p>}
    {prices.status === "off" ? <Notice tone="neutral" title="Store prices are turned off.">
      Store prices aren&apos;t available for this account yet, so stores can&apos;t be compared.</Notice>
      : prices.status === "loading" ? <p role="status" className="m-0 text-sm text-muted">Loading store prices…</p>
      : prices.status === "failed" ? <Notice tone="error" title="Store prices could not load."
        action={onRetryPrices ? { label: "Retry", onClick: onRetryPrices } : undefined}>
        Your saved prices couldn&apos;t be read right now. Try again to compare stores.</Notice>
      : !stores.length ? <Notice tone="neutral" title="No saved stores yet.">
        Save stores in Have AI build my list or Shop mode, then record prices to compare them here.</Notice>
      : !cmp || !cmp.totalLines ? <Notice tone="neutral" title="No open items to compare.">
        Everything on this list is already in the cart or covered by your pantry.</Notice>
      : <>
        {statusNotices(cmp, stores.length).map((n) => <Notice key={n.title} tone={n.tone} title={n.title}>{n.body}</Notice>)}
        {stores.length >= 2 && !cmp.winner && (cmp.hasAnyFreshPrice || cmp.mixedCurrency) && (
          <CardFrame as="section" size="sm" tone="recess" title="No whole-list winner" titleAs="h3"
            aria-label="Items priced at all stores"><div className="mt-2 flex flex-col gap-2">
            <p className="m-0 text-caption text-graphite">
              Not every store has a fresh price for every item in one currency, so no store is named cheapest for the whole list.</p>
            {cmp.sharedLines.length > 0 && cmp.currency ? <>
              <p className="m-0 text-caption font-medium text-charcoal">Compared on the same {cmp.sharedLines.length} of{" "}
                {cmp.totalLines} {plural(cmp.totalLines)} priced at all {cmp.stores.length} stores:</p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Shared items totals">{cmp.sharedRanking.map((r) => (
                <li key={r.storeId} className="flex min-w-0 items-baseline justify-between gap-2 border-t border-hairline pt-1.5 text-caption">
                  <span className="min-w-0 break-words text-charcoal">{r.storeName}</span>
                  <span className="numeral shrink-0 font-semibold text-charcoal">{formatMoney(r.subtotal, cmp.currency)}</span></li>
              ))}</ul>
              <p className="m-0 break-words text-tiny text-muted">Shared items: {cmp.sharedLines.map((l) => l.name).join(", ")}</p>
            </> : <p className="m-0 text-caption text-muted">0 of {cmp.totalLines} {cmp.totalLines === 1 ? "item has" : "items have"}{" "}
              fresh prices at all {cmp.stores.length} stores.</p>}
          </div></CardFrame>)}
        <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Saved store comparisons">{cmp.stores.map((e) => {
          const id = e.store.placeId; const assigned = openLines.filter((l) => l.storePlaceId === id).length;
          const allAssigned = openLines.length > 0 && assigned === openLines.length;
          const elsewhere = openLines.filter((l) => l.storePlaceId && l.storePlaceId !== id).length;
          const miss = e.missingLines.length > 0 ? <ul className="m-0 flex list-none flex-col gap-1 p-0 text-tiny text-muted">
            {e.missingLines.map((i) => <li key={i.lineId} className="break-words">
              <span className="font-medium text-graphite">{i.name}</span> — {i.reason}</li>)}</ul> : null;
          return <CardFrame key={id} as="li" size="sm" level="inset"><div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="m-0 min-w-0 break-words text-body font-semibold text-charcoal">{e.store.name}</h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {cmp.winner?.kind === "cheapest" && cmp.winner.storeId === id && <Tag tone="sage">Cheapest</Tag>}
                {cmp.winner?.kind === "tied" && cmp.winner.storeIds.includes(id) && <Tag tone="neutral">Tied lowest</Tag>}
                {allAssigned ? <Tag tone="olive">Current store</Tag>
                  : assigned > 0 ? <Tag tone="neutral">{assigned} of {openLines.length} set here</Tag> : null}</div></div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              {e.complete && e.completeTotal !== null ? <p className="m-0 flex flex-wrap items-baseline gap-1.5">
                <span className="numeral text-numeral-md text-charcoal">{formatMoney(e.completeTotal, cmp.currency)}</span>
                <span className="text-tiny text-muted">all items priced</span></p>
                : e.knownSubtotal !== null ? <p className="m-0 text-body font-semibold text-charcoal">
                  <span className="numeral">At least {formatMoney(e.knownSubtotal, cmp.currency)}</span></p>
                : <p className="m-0 text-body font-medium text-muted">No price</p>}
              <span className="text-caption text-muted">{e.pricedLines} of {e.totalLines} priced</span></div>
            <p className="m-0 text-tiny text-muted">{formatQuoteAge(e.oldestQuoteDays)}</p>
            {miss && (e.missingLines.length > 6 ? <div className="border-t border-hairline pt-2">
              <Disclosure variant="row" title="Not priced" count={e.missingLines.length}>{miss}</Disclosure></div>
              : <div className="flex flex-col gap-1 border-t border-hairline pt-2">
                <p className="m-0 text-tiny font-medium text-graphite">Not priced ({e.missingLines.length})</p>{miss}</div>)}
            {onChooseStore && !allAssigned && openLines.length > 0 && <div className="pt-1">
              <Button variant="secondary" size="md" block disabled={busyId !== null}
                status={busyId === id ? "pending" : undefined} onClick={() => void run(setBusyId, id, null, async () => {
                  await onChooseStore(id); if (!inline) onClose?.();
                }, "Could not update the store on these items. Try again.")}>Use {e.store.name}</Button>
              {elsewhere > 0 && <p className="m-0 pt-1 text-tiny text-muted">
                Also moves {elsewhere} {plural(elsewhere)} you set to another store.</p>}</div>}
          </div></CardFrame>;
        })}</ul>
        <p className="m-0 text-tiny text-muted">Taxes, fees, and travel are not included. Prices come from your saved price book only.</p>
      </>}
    {prices.status === "ready" && valueLines && valueLines.length > 0 && (
      <ValueTable lines={valueLines} quotes={prices.quotes} weekChecked={weekChecked} currency={period?.currency ?? null} asOf={today} />)}
  </div>;
  return inline ? body : <Sheet title="Compare stores"
    subtitle="Same open items, priced from your saved price book." onClose={onClose ?? (() => {})}>{body}</Sheet>;
}
