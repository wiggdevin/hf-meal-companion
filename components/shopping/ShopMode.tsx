"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import { useWakeLock } from "@/lib/hooks/useWakeLock";
import { Check, ChevronDown } from "lucide-react";
import Button from "@/components/ui/Button";
import GlassSelect from "@/components/ui/GlassSelect";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import PriceRow, { type PriceRowStatus } from "@/components/shopping/PriceRow";
import { rowMeta } from "@/components/ShoppingRow";
import type { PurchaseWindowPatch } from "@/components/ShoppingPurchaseWindowCard";
import OrderSuggestion from "@/components/shopping/OrderSuggestion";
import SectionOrderSheet from "@/components/shopping/SectionOrderSheet";
import { NO_STORE, useWalkOrder } from "@/components/shopping/useWalkOrder";
import { AccountChanged } from "@/lib/device/account";
import { groupByAisle, type Aisle } from "@/lib/foods/aisle";
import { RULE_MARK_LABEL, ruleMarkReason } from "@/lib/rule-mark";
import type { PriceBookState, QuoteInput } from "@/lib/shopping/price-book-client";
import { meterWords, priceList, quoteKeyForLine, type PriceBookQuote } from "@/lib/shopping/pricing";
import { lastQuote, positiveNumber, priceDraft, quoteIsStale, shopWindow, type PriceDraft } from "@/lib/shopping/shop-mode";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { StoreOp } from "@/lib/shopping/stores-client";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import CartProgress from "@/components/jados/CartProgress";
import QuickAddBar from "@/components/shopping/QuickAddBar";
import RecallReport from "@/components/shopping/RecallReport";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";

/** The store a price is recorded under: the saved store's id and name. */
export type ShopStore = { id: string | null; name: string };

/** One open price row; it keeps the store it opened under through Save and Retry. */
type PriceEntry = { draft: PriceDraft; status: PriceRowStatus; requestId: string; sent: string | null;
  problem: string | null; store: ShopStore | null;
  /** The person typed in the row: a new tick never closes it for them. */
  touched: boolean;
  /** The saved price the row started from, shown with its date and store so it can be deleted. */
  last: PriceBookQuote | null };

function newRequestId(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * Shop mode (Phase 20 1a, S3, spec D11): the same list in walking order with big rows, for use in
 * the store. Lines tick through the list's own tick queue; a monthly plan line ticks its purchase
 * window. After a tick, never before it and never blocking it, a price row opens under the line.
 * With prices off or unread, Shop mode still ticks, folds and keeps the screen on.
 */
export default function ShopMode({ title, lines, lineChecked, onToggleLine, windows, patchWindow, today,
  aisleFor, prices, period, readComplete, stores, editStore, recordQuote, removeQuote, setCurrency, recalls, tickError, onAddItems, onExit }: {
  title: string;
  lines: readonly ShoppingLine[];
  /** The list's tick view (its optimistic ticks included). */
  lineChecked: (line: ShoppingLine) => boolean;
  /** The list's tick queue. */
  onToggleLine: (line: ShoppingLine) => void;
  /** A monthly list's purchase windows; empty for a weekly list. */
  windows: readonly ShoppingPurchaseWindow[];
  patchWindow?: (window: ShoppingPurchaseWindow, patch: PurchaseWindowPatch) => Promise<void>;
  today: string;
  aisleFor: (line: ShoppingLine) => Aisle;
  prices: PriceBookState;
  period: ShoppingPeriod | null;
  readComplete: boolean;
  /** The account's saved stores; the menu shows whenever there is one. */
  stores: readonly SavedStore[];
  /** Edits one saved store's walk order (set, suggest, accept, dismiss). */
  editStore?: (change: StoreOp) => Promise<SavedStore>;
  recordQuote?: (input: QuoteInput) => Promise<PriceBookQuote>;
  removeQuote?: (id: string) => Promise<void>;
  setCurrency?: (currency: string) => Promise<void>;
  /** S9: FDA recall reports by line id. */
  recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>;
  /** The list's own tick failure, shown here because the list is behind this overlay. */
  tickError?: string | null;
  /** Present: a compact "Add to this trip" box, so a forgotten item is one tap mid-aisle. */
  onAddItems?: (names: string[]) => Promise<void>;
  onExit: () => void;
}) {
  const wake = useWakeLock();
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);
  // A full-screen overlay: the page behind it holds still while Shop mode owns the scroll.
  useEffect(() => lockBodyScroll(document.body), []);
  /** Window ticks shown before their save answers. */
  const [windowTicks, setWindowTicks] = useState<Record<string, boolean>>({});
  const [windowBusy, setWindowBusy] = useState<ReadonlySet<string>>(() => new Set());
  /** The window each touched line ticks for the rest of the day, so a second tap never jumps weeks;
   *  a new day picks the window from that day again. */
  const [targets, setTargets] = useState<{ day: string; byLine: Record<string, string> }>({ day: today, byLine: {} });
  const [entries, setEntries] = useState<Record<string, PriceEntry>>({});
  /** The last line ticked while the saved prices were still loading: its price row opens when they arrive. */
  const [waiting, setWaiting] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<Aisle>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const walk = useWalkOrder(stores, editStore);
  const store: ShopStore | null = walk.store ? { id: walk.store.placeId, name: walk.store.name } : null;
  // An answer carries the store it was asked for; it lands only if that store is still the trip's.
  const adoptFor = (placeId: string) => (order: Aisle[] | null) => walk.adopt(placeId, order);
  const leave = () => { walk.finish(); onExit(); };
  const pricing = prices.status === "ready" && !!recordQuote && period !== null;

  const shownWindows = windows.map((row) => row.id in windowTicks ? { ...row, checked: windowTicks[row.id] } : row);
  const windowFor = (line: ShoppingLine): ShoppingPurchaseWindow | null => {
    if (line.origin !== "plan") return null;
    const pinned = targets.day === today ? targets.byLine[line.id] : undefined;
    return (pinned ? shownWindows.find((row) => row.id === pinned) : null) ?? shopWindow(line.id, shownWindows, today);
  };
  const isDone = (line: ShoppingLine) => windowFor(line)?.checked ?? lineChecked(line);

  function openPrice(line: ShoppingLine) {
    if (!pricing) { setWaiting(prices.status === "loading" ? line.id : null); return; }
    const key = quoteKeyForLine(line);
    const storeId = store?.id ?? null;
    const currency = period?.currency ?? null;
    setEntries((current) => {
      if (current[line.id]) return current;
      // Untouched forms of earlier ticks close, so 20 ticks never stack 20 open forms.
      const kept = Object.fromEntries(Object.entries(current).filter(([, entry]) => entry.touched || entry.status !== "editing"));
      return { ...kept, [line.id]: {
        draft: priceDraft(line, key, prices.quotes, storeId, currency), status: "editing",
        requestId: newRequestId(), sent: null, problem: null, store, touched: false,
        last: lastQuote(key, prices.quotes, storeId, currency) } };
    });
  }
  // The list's currency arrived (set from an open row): untouched rows start over from it.
  const currency = period?.currency ?? null;
  const [seenCurrency, setSeenCurrency] = useState(currency);
  if (seenCurrency !== currency) {
    setSeenCurrency(currency);
    if (seenCurrency === null && currency) {
      const storeId = store?.id ?? null;
      setEntries((current) => Object.fromEntries(Object.entries(current).map(([id, entry]) => {
        const line = lines.find((item) => item.id === id);
        if (!line || entry.touched || entry.status !== "editing" || prices.status !== "ready") return [id, entry];
        const key = quoteKeyForLine(line);
        return [id, { ...entry, draft: priceDraft(line, key, prices.quotes, storeId, currency),
          last: lastQuote(key, prices.quotes, storeId, currency) }];
      })));
    }
  }
  if (waiting !== null && prices.status !== "loading") {
    setWaiting(null);
    const line = lines.find((item) => item.id === waiting);
    if (line && isDone(line)) openPrice(line);
  }
  function closePrice(lineId: string) {
    setWaiting((current) => current === lineId ? null : current);
    setEntries((current) => {
      if (!current[lineId] || current[lineId].status === "saving") return current;
      const { [lineId]: _closed, ...rest } = current;
      return rest;
    });
  }

  async function toggle(line: ShoppingLine) {
    setError(null);
    const target = windowFor(line);
    if (!target || !patchWindow) {
      const next = !lineChecked(line);
      if (next) walk.note(aisleFor(line));
      onToggleLine(line);
      if (next) openPrice(line); else closePrice(line.id);
      return;
    }
    if (windowBusy.has(target.id)) return;
    const next = !target.checked;
    if (next) walk.note(aisleFor(line));
    setTargets((current) => ({ day: today,
      byLine: { ...(current.day === today ? current.byLine : {}), [line.id]: target.id } }));
    setWindowTicks((current) => ({ ...current, [target.id]: next }));
    setWindowBusy((current) => new Set(current).add(target.id));
    if (next) openPrice(line); else closePrice(line.id);
    const saved = windows.find((row) => row.id === target.id) ?? target;
    try { await patchWindow(saved, { checked: next }); }
    catch (cause) {
      if (cause instanceof AccountChanged) return;
      setError(cause instanceof Error ? cause.message : `${line.name} did not save. Try again.`);
    } finally {
      setWindowTicks((current) => { const { [target.id]: _done, ...rest } = current; return rest; });
      setWindowBusy((current) => { const rest = new Set(current); rest.delete(target.id); return rest; });
    }
  }

  async function savePrice(line: ShoppingLine) {
    const entry = entries[line.id];
    if (!entry || !recordQuote || !period?.currency || entry.status === "saving") return;
    const amount = positiveNumber(entry.draft.amount);
    const quantity = entry.draft.basis === "each" ? 1 : positiveNumber(entry.draft.quantity);
    if (amount === null || quantity === null) {
      setEntries((current) => current[line.id] ? { ...current, [line.id]: { ...current[line.id], problem: amount === null
        ? "Type the price you paid, above 0." : "Type how much the price is for, above 0." } } : current);
      return;
    }
    const body = { key: quoteKeyForLine(line), name: line.name.slice(0, 160), storeId: entry.store?.id ?? null,
      storeName: entry.store?.name ?? null, basis: entry.draft.basis, amount, quantity, unit: entry.draft.unit,
      currency: period.currency };
    const sent = JSON.stringify(body);
    // A retry with the same values reuses the request id; changed values are a new price.
    const requestId = entry.sent !== null && entry.sent !== sent ? newRequestId() : entry.requestId;
    setEntries((current) => current[line.id] ? { ...current, [line.id]: { ...current[line.id], status: "saving", requestId, sent, problem: null } } : current);
    try {
      await recordQuote({ requestId, ...body });
      setEntries((current) => { const { [line.id]: _saved, ...rest } = current; return rest; });
    } catch (cause) {
      if (cause instanceof AccountChanged) return;
      setEntries((current) => current[line.id] ? { ...current, [line.id]: { ...current[line.id], status: "failed",
        problem: cause instanceof Error && cause.message !== "Not saved" ? cause.message : null } } : current);
    }
  }

  /** Deletes the saved price a row started from; the row stays open with its typed values. */
  async function deletePrice(line: ShoppingLine) {
    const entry = entries[line.id];
    if (!entry?.last || !removeQuote) return;
    const id = entry.last.id;
    try {
      await removeQuote(id);
      setEntries((current) => current[line.id]?.last?.id === id
        ? { ...current, [line.id]: { ...current[line.id], last: null, problem: null } } : current);
    } catch (cause) {
      if (cause instanceof AccountChanged) return;
      setEntries((current) => current[line.id] ? { ...current, [line.id]: { ...current[line.id],
        problem: cause instanceof Error ? cause.message : "Not deleted. Try again." } } : current);
    }
  }

  const meter = (() => {
    if (prices.status === "failed") return "Prices couldn't load. Ticks still save.";
    if (prices.status !== "ready" || !period) return null;
    const cart = lines.map((line) => line.origin === "plan" && windowFor(line) ? line : { ...line, checked: lineChecked(line) });
    return meterWords(priceList({ period, lines: cart, windows: shownWindows, quotes: prices.quotes,
      storeId: store?.id ?? null, asOf: today, readComplete }), { storeName: store?.name ?? null, shopMode: true });
  })();
  const groups = groupByAisle([...lines], aisleFor, walk.order);
  const doneCount = lines.filter(isDone).length;

  const row = (line: ShoppingLine) => {
    const done = isDone(line);
    const target = windowFor(line);
    const busy = target ? windowBusy.has(target.id) : false;
    const mark = line.ruleMark ?? null;
    const markLabel = mark ? `. ${RULE_MARK_LABEL[mark.verdict]}: ${ruleMarkReason(mark)}` : "";
    const meta = rowMeta(line);
    const entry = entries[line.id];
    return <li key={line.id} className="flex flex-col gap-2">
      <button type="button" role="checkbox" aria-checked={done} disabled={busy} aria-busy={busy || undefined}
        aria-label={`${line.name}, ${done ? "in cart" : "to buy"}${markLabel}`} onClick={() => void toggle(line)}
        className="tap flex min-h-14 w-full items-center gap-3 rounded-2xl px-1 text-left">
        <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
          done ? "bg-selected text-on-selected" : "well"}`}>{done && <Check size={18} strokeWidth={2.4} />}</span>
        <span className="flex min-w-0 flex-col">
          <span className={`text-body-md ${done ? "text-muted line-through" : "font-medium text-charcoal"}`}>{line.name}</span>
          {(meta || mark) && <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <RuleMark mark={mark} variant="tag" />
            {meta && <span className="min-w-0 truncate text-tiny text-muted">{meta}</span>}
          </span>}
        </span>
      </button>
      <RecallReport name={line.name} alerts={recalls?.get(line.id) ?? []} />
      {entry && <PriceRow name={line.name} draft={entry.draft} status={entry.status} problem={entry.problem}
        currency={period?.currency ?? null} onSetCurrency={setCurrency}
        last={entry.last ? { quote: entry.last, stale: quoteIsStale(entry.last, today) } : null}
        onDelete={removeQuote ? () => deletePrice(line) : undefined}
        onChange={(draft) => setEntries((current) => current[line.id]
          ? { ...current, [line.id]: { ...current[line.id], draft, touched: true } } : current)}
        onSave={() => void savePrice(line)}
        onSkip={() => closePrice(line.id)} />}
    </li>;
  };

  // Portalled to <body>: a transformed ancestor (the list's motion containers) would otherwise make
  // `fixed` relative to it, and the page and dock would show around the overlay.
  return createPortal(<div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Shop mode"
    onKeyDown={(event) => { if (event.key === "Escape") leave(); }}
    className="jados-trip fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-paper text-charcoal outline-none">
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pb-16 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-0 text-title font-semibold">Shop</h2>
          <p className="m-0 text-tiny text-muted">{doneCount} of {lines.length} in cart · {title}</p>
        </div>
        <Button variant="secondary" onClick={leave}>Exit</Button>
      </header>
      <CartProgress done={doneCount} total={lines.length} />
      {stores.length > 0 && <GlassSelect aria-label="Store you're shopping at" value={walk.key}
        onChange={walk.choose}
        options={[{ value: NO_STORE, label: "No store" },
          ...stores.map((item) => ({ value: item.placeId, label: item.name }))]} />}
      {walk.store && editStore && walk.offer && <OrderSuggestion key={walk.offer.suggestedAt} store={walk.store}
        offer={walk.offer} editStore={editStore} onUsed={adoptFor(walk.store.placeId)} />}
      {walk.store && editStore && <SectionOrderSheet store={walk.store} editStore={editStore} onSaved={adoptFor(walk.store.placeId)} />}
      {onAddItems && <QuickAddBar lines={lines} onAdd={onAddItems} label="Add to this trip" compact
        placeholder="Forgot something? Type it here"
        onPick={(line) => windowFor(line) || recalls?.has(line.id) || isDone(line) ? undefined : () => void toggle(line)}
        isChecked={(line) => isDone(line) && !windowFor(line)} onUncheck={(line) => void toggle(line)} />}
      {meter && <p role="status" className="m-0 text-caption font-medium">{meter}</p>}
      {wake === "unsupported" && <p className="m-0 text-tiny text-muted">Your screen may lock while you shop.</p>}
      {(error ?? tickError) && <Notice tone="error" title={(error ?? tickError)!} />}
      {groups.map((group) => {
        const allDone = group.items.every(isDone);
        const pinnedOpen = group.items.some((line) => entries[line.id]);
        if (allDone && !pinnedOpen && !opened.has(group.aisle)) {
          return <button key={group.aisle} type="button" aria-expanded={false}
            onClick={() => setOpened((current) => new Set(current).add(group.aisle))}
            className="tap flex min-h-14 items-center justify-between gap-2 rounded-2xl border border-hairline px-3 text-left">
            <span className="text-body-md font-medium">{group.label} · done</span>
            <ChevronDown size={18} aria-hidden="true" className="text-muted" />
          </button>;
        }
        const folded = allDone && !pinnedOpen && opened.has(group.aisle);
        return <section key={group.aisle} aria-label={group.label} className="flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-1">
            <h3 className="m-0 text-overline uppercase text-muted">{group.label}</h3>
            {folded && <Button variant="quiet" size="sm" aria-label={`Fold ${group.label}`}
              onClick={() => setOpened((current) => { const next = new Set(current); next.delete(group.aisle); return next; })}>
              Fold</Button>}
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">{group.items.map(row)}</ul>
        </section>;
      })}
    </div>
  </div>, document.body);
}
