"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import CartProgress from "@/components/jados/CartProgress";
import type { PurchaseWindowPatch } from "@/components/ShoppingPurchaseWindowCard";
import { rowMeta } from "@/components/ShoppingRow";
import PriceRow, { type PriceRowStatus } from "@/components/shopping/PriceRow";
import QuickAddBar from "@/components/shopping/QuickAddBar";
import RecallReport from "@/components/shopping/RecallReport";
import SectionOrderSheet from "@/components/shopping/SectionOrderSheet";
import { errMsg, useBusyError } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import GlassSelect from "@/components/ui/GlassSelect";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import { AccountChanged } from "@/lib/device/account";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import { FOCUSABLE_SELECTOR, isSheetCloseKey, keyBelongsTo, nextTrapFocus } from "@/lib/dom/sheet-a11y";
import { aisleLabel, groupByAisle, type Aisle } from "@/lib/foods/aisle";
import { useWakeLock } from "@/lib/hooks/useWakeLock";
import { RULE_MARK_LABEL, ruleMarkReason } from "@/lib/rule-mark";
import type { PriceBookState, QuoteInput } from "@/lib/shopping/price-book-client";
import { meterWords, priceList, quoteKeyForLine, type PriceBookQuote } from "@/lib/shopping/pricing";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { lastQuote, positiveNumber, priceDraft, quoteIsStale, shopWindow, type PriceDraft } from "@/lib/shopping/shop-mode";
import { StoreRequestFailed, type StoreOp } from "@/lib/shopping/stores-client";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { noteSection, orderToSuggest, suggestionToOffer } from "@/lib/shopping/walk-order";

export type ShopStore = { id: string | null; name: string };
type PriceEntry = {
  draft: PriceDraft; status: PriceRowStatus; requestId: string; sent: string | null;
  problem: string | null; store: ShopStore | null; touched: boolean; last: PriceBookQuote | null;
};
const NO_STORE = "";
const omitKey = <T,>(rec: Record<string, T>, k: string) => { const { [k]: _, ...rest } = rec; return rest; };

function OrderSuggestion({ store, offer, editStore, onUsed }: {
  store: SavedStore; offer: { order: Aisle[]; suggestedAt: string };
  editStore: (change: StoreOp) => Promise<SavedStore>; onUsed: (order: Aisle[] | null) => void;
}) {
  const { busy, error, run } = useBusyError();
  const reply = (op: "accept_suggestion" | "dismiss_suggestion") => void run(async () => {
    try { const s = await editStore({ op, placeId: store.placeId, suggestedAt: offer.suggestedAt });
      if (op === "accept_suggestion") onUsed(s.aisleOrder);
    } catch (c) { throw new Error(c instanceof StoreRequestFailed ? c.message : "That didn't save. Try again."); }
  }, "That didn't save. Try again.");
  return <Notice tone="info" title="Use the order from your last trip?"
    action={{ label: "Use", onClick: () => reply("accept_suggestion"), disabled: busy }}>
    <span className="block">{offer.order.map(aisleLabel).join(", ")}</span>
    <button type="button" disabled={busy} onClick={() => reply("dismiss_suggestion")}
      className="tap mt-1 min-h-11 text-caption font-medium underline">Keep mine</button>
    {error && <span role="alert" className="block text-caption text-alert">{error}</span>}
  </Notice>;
}

/** Full-screen walking-order Shop overlay with non-blocking post-tick price capture and wake lock. */
export default function ShopMode({ title, lines, lineChecked, onToggleLine, windows, patchWindow, today, aisleFor, prices,
  period, readComplete, stores, editStore, recordQuote, removeQuote, setCurrency, recalls, tickError, onAddItems, onExit }: {
  title: string; lines: readonly ShoppingLine[]; lineChecked: (line: ShoppingLine) => boolean;
  onToggleLine: (line: ShoppingLine) => void; windows: readonly ShoppingPurchaseWindow[];
  patchWindow?: (window: ShoppingPurchaseWindow, patch: PurchaseWindowPatch) => Promise<void>;
  today: string; aisleFor: (line: ShoppingLine) => Aisle; prices: PriceBookState; period: ShoppingPeriod | null;
  readComplete: boolean; stores: readonly SavedStore[]; editStore?: (change: StoreOp) => Promise<SavedStore>;
  recordQuote?: (input: QuoteInput) => Promise<PriceBookQuote>; removeQuote?: (id: string) => Promise<void>;
  setCurrency?: (currency: string) => Promise<void>; recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>;
  tickError?: string | null; onAddItems?: (names: string[]) => Promise<void>; onExit: () => void;
}) {
  const wake = useWakeLock(); const rootRef = useRef<HTMLDivElement>(null); const noted = useRef<readonly Aisle[]>([]);
  const leaveRef = useRef<() => void>(() => {});
  const focused = useRef<{ el: Element; row: Element | null; aisle: string | null } | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current; if (!root) return;
    const ae = document.activeElement, opener = ae instanceof HTMLElement && ae !== document.body ? ae : null;
    root.focus({ preventScroll: true });
    // Not in the capture phase: Escape in an open store menu closes the menu only.
    const onKeyDown = (e: KeyboardEvent) => {
      if (!keyBelongsTo(e.target, root)) return;
      if (isSheetCloseKey(e.key)) { leaveRef.current(); return; }
      if (e.key !== "Tab") return;
      const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((el) => !el.hasAttribute("disabled") && !el.closest("[inert]"));
      // A control that was disabled under the focus drops it to the page: go on from where it was.
      const lost = document.activeElement === document.body && focused.current?.el.isConnected ? focused.current.el : null;
      const near = (side: number) => stops.filter((el) => lost && lost.compareDocumentPosition(el) & side);
      const next = (e.shiftKey ? near(Node.DOCUMENT_POSITION_PRECEDING).at(-1) : near(Node.DOCUMENT_POSITION_FOLLOWING)[0])
        ?? nextTrapFocus(stops, document.activeElement as HTMLElement | null, e.shiftKey);
      if (next) { e.preventDefault(); next.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener?.isConnected && (root.contains(document.activeElement) || document.activeElement === document.body)) opener.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => lockBodyScroll(document.body), []);
  const [trip, setTrip] = useState<{ key: string; order: Aisle[] | null }>({ key: NO_STORE, order: null });
  const [winTicks, setWinTicks] = useState<Record<string, boolean>>({});
  const [winBusy, setWinBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [targets, setTargets] = useState<{ day: string; byLine: Record<string, string> }>({ day: today, byLine: {} });
  const [entries, setEntries] = useState<Record<string, PriceEntry>>({});
  const [waiting, setWaiting] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<Aisle>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  const walkStore = trip.key === NO_STORE ? null : stores.find((r) => r.placeId === trip.key) ?? null;
  if (trip.key !== NO_STORE && !walkStore) setTrip({ key: NO_STORE, order: null });
  const walkOrder = walkStore ? trip.order : null;
  const store: ShopStore | null = walkStore ? { id: walkStore.placeId, name: walkStore.name } : null;
  const offer = suggestionToOffer(walkStore, walkOrder);
  const adopt = (placeId: string) => (order: Aisle[] | null) => setTrip((c) => c.key === placeId ? { key: placeId, order } : c);
  const leave = () => {
    const sug = orderToSuggest(noted.current);
    if (walkStore && editStore && sug) {
      noted.current = []; void editStore({ op: "suggest", placeId: walkStore.placeId, order: sug }).catch(() => undefined);
    }
    onExit();
  };
  // A saved price row or a finished section leaves the page with the focus in it: go to its item, or to its section.
  useLayoutEffect(() => {
    leaveRef.current = leave; const f = focused.current;
    if (!f || f.el.isConnected || document.activeElement !== document.body) return;
    focused.current = null;
    (f.row?.isConnected ? f.row.querySelector<HTMLElement>("button")
      : rootRef.current?.querySelector<HTMLElement>(`button[data-aisle="${f.aisle}"], [data-aisle="${f.aisle}"] button`) ?? rootRef.current)?.focus({ preventScroll: true });
  });
  const pricing = prices.status === "ready" && !!recordQuote && period !== null;
  const currency = period?.currency ?? null;
  const patchEntry = (id: string, change: Partial<PriceEntry>) =>
    setEntries((c) => c[id] ? { ...c, [id]: { ...c[id], ...change } } : c);
  const shownWins = windows.map((r) => r.id in winTicks ? { ...r, checked: winTicks[r.id] } : r);
  const winFor = (l: ShoppingLine) => l.origin !== "plan" ? null
    : (targets.day === today && targets.byLine[l.id] ? shownWins.find((r) => r.id === targets.byLine[l.id]) : null)
      ?? shopWindow(l.id, shownWins, today);
  const isDone = (l: ShoppingLine) => winFor(l)?.checked ?? lineChecked(l);
  const draftFor = (l: ShoppingLine) => {
    const key = quoteKeyForLine(l); const sid = store?.id ?? null;
    return prices.status !== "ready" ? null
      : { draft: priceDraft(l, key, prices.quotes, sid, currency), last: lastQuote(key, prices.quotes, sid, currency) };
  };
  const openPrice = (l: ShoppingLine) => {
    const d = pricing ? draftFor(l) : null;
    if (!d) { setWaiting(prices.status === "loading" ? l.id : null); return; }
    setEntries((c) => c[l.id] ? c : { ...Object.fromEntries(Object.entries(c).filter(([, e]) => e.touched || e.status !== "editing")),
      [l.id]: { ...d, status: "editing", requestId: globalThis.crypto.randomUUID(), sent: null, problem: null, store, touched: false } });
  };
  const closePrice = (id: string) => {
    setWaiting((c) => c === id ? null : c); setEntries((c) => !c[id] || c[id].status === "saving" ? c : omitKey(c, id));
  };
  const [seenCur, setSeenCur] = useState(currency);
  if (seenCur !== currency) {
    setSeenCur(currency);
    if (!seenCur && currency && prices.status === "ready") setEntries((c) => Object.fromEntries(Object.entries(c).map(([id, e]) => {
      const l = lines.find((i) => i.id === id); const d = l && !e.touched && e.status === "editing" ? draftFor(l) : null;
      return d ? [id, { ...e, ...d }] : [id, e];
    })));
  }
  if (waiting !== null && prices.status !== "loading") {
    setWaiting(null); const l = lines.find((i) => i.id === waiting); if (l && isDone(l)) openPrice(l);
  }
  async function toggle(l: ShoppingLine) {
    setError(null); const target = winFor(l);
    const noteNext = (next: boolean) => {
      if (next) { if (walkStore) noted.current = noteSection(noted.current, aisleFor(l)); openPrice(l); } else closePrice(l.id);
    };
    if (!target || !patchWindow) { const next = !lineChecked(l); onToggleLine(l); noteNext(next); return; }
    if (winBusy.has(target.id)) return;
    noteNext(!target.checked);
    setTargets((c) => ({ day: today, byLine: { ...(c.day === today ? c.byLine : {}), [l.id]: target.id } }));
    setWinTicks((c) => ({ ...c, [target.id]: !target.checked })); setWinBusy((c) => new Set(c).add(target.id));
    try { await patchWindow(windows.find((r) => r.id === target.id) ?? target, { checked: !target.checked }); }
    catch (c) { if (!(c instanceof AccountChanged)) setError(errMsg(c, `${l.name} did not save. Try again.`)); }
    finally { setWinTicks((c) => omitKey(c, target.id)); setWinBusy((c) => { const s = new Set(c); s.delete(target.id); return s; }); }
  }
  async function savePrice(l: ShoppingLine) {
    const e = entries[l.id]; if (!e || !recordQuote || !currency || e.status === "saving") return;
    const amount = positiveNumber(e.draft.amount); const qty = e.draft.basis === "each" ? 1 : positiveNumber(e.draft.quantity);
    if (amount === null || qty === null) {
      patchEntry(l.id, { problem: amount === null ? "Type the price you paid, above 0." : "Type how much the price is for, above 0." });
      return;
    }
    const body = { key: quoteKeyForLine(l), name: l.name.slice(0, 160), storeId: e.store?.id ?? null,
      storeName: e.store?.name ?? null, basis: e.draft.basis, amount, quantity: qty, unit: e.draft.unit, currency };
    const sent = JSON.stringify(body);
    const requestId = e.sent !== null && e.sent !== sent ? globalThis.crypto.randomUUID() : e.requestId;
    patchEntry(l.id, { status: "saving", requestId, sent, problem: null });
    try { await recordQuote({ requestId, ...body }); setEntries((c) => omitKey(c, l.id)); }
    catch (c) { if (!(c instanceof AccountChanged)) patchEntry(l.id, { status: "failed",
      problem: c instanceof Error && c.message !== "Not saved" ? c.message : null }); }
  }
  async function deletePrice(l: ShoppingLine) {
    const id = entries[l.id]?.last?.id; if (!id || !removeQuote) return;
    try { await removeQuote(id);
      setEntries((c) => c[l.id]?.last?.id === id ? { ...c, [l.id]: { ...c[l.id], last: null, problem: null } } : c); }
    catch (c) { if (!(c instanceof AccountChanged)) patchEntry(l.id, { problem: errMsg(c, "Not deleted. Try again.") }); }
  }
  const meter = prices.status === "failed" ? "Prices couldn't load. Ticks still save."
    : prices.status === "ready" && period ? meterWords(priceList({
      period, windows: shownWins, quotes: prices.quotes, storeId: store?.id ?? null, asOf: today, readComplete,
      lines: lines.map((l) => l.origin === "plan" && winFor(l) ? l : { ...l, checked: lineChecked(l) }),
    }), { storeName: store?.name ?? null, shopMode: true }) : null;
  const setAisle = (a: Aisle, add: boolean) => setOpened((c) => { const s = new Set(c); if (add) s.add(a); else s.delete(a); return s; });
  const doneCount = lines.filter(isDone).length;

  return createPortal(<div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Shop mode"
    onFocus={(e) => { focused.current = { el: e.target, row: e.target.closest("li"), aisle: e.target.closest("[data-aisle]")?.getAttribute("data-aisle") ?? null }; }}
    className="jados-trip fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-paper text-charcoal outline-none">
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pb-16 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="m-0 text-title font-semibold">Shop</h2>
          <p className="m-0 text-tiny text-muted">{doneCount} of {lines.length} in cart · {title}</p></div>
        <Button variant="secondary" onClick={leave}>Exit</Button>
      </header>
      <CartProgress done={doneCount} total={lines.length} />
      {stores.length > 0 && <GlassSelect aria-label="Store you're shopping at" value={walkStore ? trip.key : NO_STORE}
        onChange={(next) => { if (next !== trip.key) {
          setTrip({ key: next, order: stores.find((r) => r.placeId === next)?.aisleOrder ?? null }); noted.current = []; } }}
        options={[{ value: NO_STORE, label: "No store" }, ...stores.map((i) => ({ value: i.placeId, label: i.name }))]} />}
      {walkStore && editStore && offer && <OrderSuggestion key={offer.suggestedAt} store={walkStore}
        offer={offer} editStore={editStore} onUsed={adopt(walkStore.placeId)} />}
      {walkStore && editStore && <SectionOrderSheet store={walkStore} editStore={editStore} onSaved={adopt(walkStore.placeId)} />}
      {onAddItems && <QuickAddBar lines={lines} onAdd={onAddItems} label="Add to this trip" compact
        placeholder="Forgot something? Type it here"
        onPick={(l) => winFor(l) || recalls?.has(l.id) || isDone(l) ? undefined : () => void toggle(l)}
        isChecked={(l) => isDone(l) && !winFor(l)} onUncheck={(l) => void toggle(l)} />}
      {meter && <p role="status" className="m-0 text-caption font-medium">{meter}</p>}
      {wake === "unsupported" && <p className="m-0 text-tiny text-muted">Your screen may lock while you shop.</p>}
      {(error ?? tickError) && <Notice tone="error" title={(error ?? tickError)!} />}
      {groupByAisle([...lines], aisleFor, walkOrder).map((g) => {
        const allDone = g.items.every(isDone); const pinned = g.items.some((l) => entries[l.id]);
        if (allDone && !pinned && !opened.has(g.aisle)) {
          return <button key={g.aisle} type="button" data-aisle={g.aisle} aria-expanded={false} onClick={() => setAisle(g.aisle, true)}
            className="tap flex min-h-14 items-center justify-between gap-2 rounded-2xl border border-hairline px-3 text-left">
            <span className="text-body-md font-medium">{g.label} · done</span><ChevronDown size={18} aria-hidden="true" className="text-muted" />
          </button>;
        }
        return <section key={g.aisle} data-aisle={g.aisle} aria-label={g.label} className="flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-1">
            <h3 className="m-0 text-overline uppercase text-muted">{g.label}</h3>
            {allDone && !pinned && opened.has(g.aisle) && <Button variant="quiet" size="sm"
              aria-label={`Fold ${g.label}`} onClick={() => setAisle(g.aisle, false)}>Fold</Button>}
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">{g.items.map((l) => {
            const done = isDone(l); const busy = winFor(l) ? winBusy.has(winFor(l)!.id) : false;
            const mark = l.ruleMark ?? null; const meta = rowMeta(l); const entry = entries[l.id];
            const markLabel = mark ? `. ${RULE_MARK_LABEL[mark.verdict]}: ${ruleMarkReason(mark)}` : "";
            // The label replaces the text inside the button, so it has to say the amount, the meals and the note too.
            const said = `${l.name}, ${done ? "in cart" : "to buy"}${markLabel}`;
            return <li key={l.id} className="flex flex-col gap-2">
              <button type="button" role="checkbox" aria-checked={done} aria-disabled={busy || undefined} aria-busy={busy || undefined}
                aria-label={meta ? `${said.replace(/\.$/, "")}. ${meta}` : said} onClick={() => void toggle(l)}
                className="tap flex min-h-14 w-full items-center gap-3 rounded-2xl px-1 text-left">
                <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                  done ? "bg-selected text-on-selected" : "well"}`}>{done && <Check size={18} strokeWidth={2.4} />}</span>
                <span className="flex min-w-0 flex-col">
                  <span className={`text-body-md ${done ? "text-muted line-through" : "font-medium text-charcoal"}`}>{l.name}</span>
                  {(meta || mark) && <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <RuleMark mark={mark} variant="tag" />{meta && <span className="min-w-0 truncate text-tiny text-muted">{meta}</span>}
                  </span>}
                </span>
              </button>
              <RecallReport name={l.name} alerts={recalls?.get(l.id) ?? []} />
              {entry && <PriceRow name={l.name} draft={entry.draft} status={entry.status} problem={entry.problem}
                currency={currency} onSetCurrency={setCurrency}
                last={entry.last ? { quote: entry.last, stale: quoteIsStale(entry.last, today) } : null}
                onDelete={removeQuote ? () => deletePrice(l) : undefined}
                onChange={(draft) => patchEntry(l.id, { draft, touched: true })}
                onSave={() => void savePrice(l)} onSkip={() => closePrice(l.id)} />}
            </li>;
          })}</ul>
        </section>;
      })}
    </div>
  </div>, document.body);
}
