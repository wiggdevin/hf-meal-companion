"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ExternalLink, Plus, Scale, Share, ShoppingCart } from "lucide-react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import CartProgress from "@/components/jados/CartProgress";
import ShoppingRow from "@/components/ShoppingRow";
import ListPriceFooter from "@/components/shopping/ListPriceFooter";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { ShoppingLinePatch } from "@/components/ShoppingLineCard";
import type { PriceMode, ShoppingLine } from "@/lib/shopping/types";
import Notice from "@/components/ui/Notice";
import { aisleOf, groupByAisle, type Aisle } from "@/lib/foods/aisle";
import ShopMode from "@/components/shopping/ShopMode";
import QuickAddBar from "@/components/shopping/QuickAddBar";
import AisleChips from "@/components/shopping/AisleChips";
import StoreGroups from "@/components/shopping/StoreGroups";
import Segmented, { tabId } from "@/components/Segmented";
import { groupByStore, storeOfLine } from "@/lib/shopping/by-store";
import { formatMoney } from "@/lib/shopping/labels";
import { priceList } from "@/lib/shopping/pricing";
import { formatUnknownError } from "@/lib/errors/user-message";

const StoreCompareSheet = lazySheet(() => import("@/components/shopping/StoreCompareSheet"), "Compare stores");
const SharePreviewSheet = lazySheet(() => import("@/components/shopping/SharePreviewSheet"), "Share list");
const RetailerHandoffSheet = lazySheet(() => import("@/components/shopping/RetailerHandoffSheet"), "Retailer handoff");
const LAZY_SHEETS = [StoreCompareSheet, SharePreviewSheet, RetailerHandoffSheet];

/** What Shop mode and Compare stores need beyond the list itself (ShoppingView fills it). */
export type ShopConfig = Omit<ComponentProps<typeof ShopMode>,
  "title" | "lines" | "lineChecked" | "onToggleLine" | "aisleFor" | "onExit" | "tickError" | "onAddItems"> & {
  /** Reads the price book again after a failed read (Compare stores' Retry). */
  retryPrices?: () => void;
  /** Saves the list's price mode (`save_money` | `balanced` | `premium`). */
  setPriceMode?: (mode: PriceMode) => Promise<void>;
};

export type ShoppingListActions = {
  /** Answers the saved line when it can, so a tick queued behind this one is sent on its revision. */
  setChecked: (line: ShoppingLine, checked: boolean) => Promise<ShoppingLine | void>;
  removeLine: (line: ShoppingLine) => Promise<void>;
  /** Removes several lines with one refresh at the end; answers the lines that were NOT removed.
   *  Absent: each line goes through `removeLine`. */
  removeLines?: (lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>;
  patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<void>;
  /** Sets `storePlaceId` on several lines with one refresh; answers the lines that failed. */
  setStoreForLines?: (lines: ShoppingLine[], placeId: string) => Promise<readonly ShoppingLine[]>;
  confirmPantry: (line: ShoppingLine, grams: number) => Promise<void>;
};

/**
 * The list (owner ask 2026-10-02: "bring back the shopping section … make it super useful"; UI
 * makeover W7 §7.1 item 3): rows grouped by store aisle, ticked off into the cart, cleared, and
 * shared as text. Adding lives in the pick list below it. Ticks and removals show at once and
 * roll back if the save fails.
 */
export default function ShoppingList({ title, lines, actions, switcher, empty,
  selectedKeys, onSelectedChange, showChecks = true, weekChecked, overrides, onMoveSection, shop, recalls, onAddItems,
  pantryCheckAction, primaryCard = false, attention, inlineFooter, onOpenPick, onCompareStores }: {
  title: string; lines: ShoppingLine[]; actions: ShoppingListActions;
  /** The saved-list picker, shown in the card's header. */
  switcher?: ReactNode;
  /** Shown in place of the rows when the list has no items. */
  empty?: ReactNode;
  selectedKeys?: (line: ShoppingLine) => boolean;
  onSelectedChange?: (line: ShoppingLine, selected: boolean) => void;
  /** Monthly plans tick plan items per week instead (ShoppingPurchaseWindowCard). */
  showChecks?: boolean;
  /** With `showChecks` off: whether a plan line's current week is ticked (null: no weeks). */
  weekChecked?: (line: ShoppingLine) => boolean | null;
  /** The account's own sections by item name (S2); absent: the default sections. */
  overrides?: ReadonlyMap<string, Aisle>;
  /** Moves a line's item name to a section, or back to its default (`null`). Rejects when not saved. */
  onMoveSection?: (line: ShoppingLine, section: Aisle | null) => Promise<void>;
  /** Present: the header has a Shop button that opens Shop mode (S3). */
  shop?: ShopConfig;
  /** S9: FDA recall reports by line id (a report to check, never a verdict). */
  recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>;
  /** Present: the quick-add box sits at the top of the list, and Shop mode has one too. */
  onAddItems?: (names: string[]) => Promise<void>;
  /** JD-005: returns a handler to open the existing pantry confirm flow for a line with stale stock. */
  pantryCheckAction?: (line: ShoppingLine) => (() => void) | undefined;
  /** Marks this card as primary Card 1 on the List tab (Blueprint §3.2). */
  primaryCard?: boolean;
  /** Compact inline attention strip inside Card 1 (RuleReviewCard / ShoppingFocusToggle). */
  attention?: ReactNode;
  /** Inline purchase-window rows kept inside Card 1 so monthly lists don't exceed 2 cards. */
  inlineFooter?: ReactNode;
  /** Opens lazy PickSheet ("Pick from your foods"). */
  onOpenPick?: () => void;
  /** Jumps to Stores -> Compare when provided; else opens StoreCompareSheet directly. */
  onCompareStores?: () => void;
}) {
  const idPrefix = `aisle${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [shopping, setShopping] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  useIdlePreload(LAZY_SHEETS);
  /** S8: the list by aisle (default) or by saved store; only offered while a store is saved. */
  const [view, setView] = useState<"aisle" | "store">("aisle");
  const stores = shop?.stores ?? [];
  const byStore = view === "store" && stores.length > 0;
  /** A tick shows at once and holds only while the line is still the revision it was made on: any
   *  newer read of the line (this save's answer, another device) is the truth from then on. */
  const [ticks, setTicks] = useState<Record<string, { revision: number; value: boolean; seq: number; hold?: boolean }>>({});
  const tickSeq = useRef(0);
  /** The whole tick save (queued taps included) per line, so a batch clear can wait for it. */
  const flights = useRef(new Map<string, Promise<void>>());
  /** One tick save in flight per line; a tap meanwhile waits here and is sent on the saved revision. */
  const inFlight = useRef(new Map<string, { queued: boolean | null }>());
  const latest = useRef(new Map<string, ShoppingLine>());
  useEffect(() => { latest.current = new Map(lines.map((line) => [line.id, line])); }, [lines]);
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const shown = lines.filter((line) => !gone.has(line.id));
  const isChecked = (line: ShoppingLine) => {
    const tick = ticks[line.id];
    // A held tick waits behind a save still out, so the save's own answer must not show through it.
    return tick && (tick.hold || tick.revision === line.revision) ? tick.value : line.checked;
  };
  /** A monthly list's plan items are ticked week by week, below the list. */
  const byWeek = (line: ShoppingLine) => !showChecks && line.origin === "plan" && (weekChecked?.(line) ?? null) !== null;
  const isDone = (line: ShoppingLine) => byWeek(line) ? weekChecked?.(line) === true : isChecked(line);
  const open = shown.filter((line) => !isDone(line));
  const done = shown.filter(isDone);
  const clearable = done.filter((line) => line.origin === "manual");

  async function toggle(line: ShoppingLine) {
    const next = !isChecked(line);
    const seq = ++tickSeq.current;
    setError(null);
    const pending = inFlight.current.get(line.id);
    setTicks((current) => ({ ...current, [line.id]: { revision: line.revision, value: next, seq, hold: !!pending } }));
    // A second tap while the first save is out would send the same old revision and be refused as
    // stale: it waits, and only its final value is sent once the first save answers.
    if (pending) { inFlight.current.set(line.id, { queued: next }); return; }
    const flight = send(line, next, seq);
    flights.current.set(line.id, flight);
    try { await flight; } finally { if (flights.current.get(line.id) === flight) flights.current.delete(line.id); }
  }
  /** Sends the tap that waited behind a save, on the newest read of its line; false when none waits. */
  async function sendQueued(lineId: string, queued: boolean | null, base: ShoppingLine | undefined,
    sent: boolean): Promise<boolean> {
    if (queued === null || !base) return false;
    const nextSeq = ++tickSeq.current;
    if (queued === sent) {
      // Nothing more to send: the held tick becomes an ordinary one on the saved revision.
      setTicks((current) => ({ ...current, [lineId]: { revision: base.revision, value: queued, seq: nextSeq } }));
      return true;
    }
    setTicks((current) => ({ ...current, [lineId]: { revision: base.revision, value: queued, seq: nextSeq } }));
    await send(base, queued, nextSeq);
    return true;
  }
  async function send(line: ShoppingLine, value: boolean, seq: number) {
    inFlight.current.set(line.id, { queued: null });
    let saved: ShoppingLine | void;
    try { saved = await actions.setChecked(line, value); }
    catch (cause) {
      const queued = inFlight.current.get(line.id)?.queued ?? null;
      inFlight.current.delete(line.id);
      // A tap made meanwhile is the newest intent: send it against the line as last read.
      const base = latest.current.get(line.id);
      if (await sendQueued(line.id, queued, base, base?.checked ?? !queued)) return;
      // Roll back to the line as last read, and only while this is still the line's newest tick.
      setTicks((current) => {
        if (current[line.id]?.seq !== seq) return current;
        const { [line.id]: _dropped, ...rest } = current;
        return rest;
      });
      // Only the newest tick speaks: an older failure must not sit over a newer success.
      if (tickSeq.current === seq) setError(formatUnknownError(cause, { subject: "Shopping", fallback: "That tick did not save." }));
      return;
    }
    const queued = inFlight.current.get(line.id)?.queued ?? null;
    inFlight.current.delete(line.id);
    await sendQueued(line.id, queued, saved ?? latest.current.get(line.id), value);
  }
  async function remove(targets: ShoppingLine[]) {
    setGone((current) => new Set([...current, ...targets.map((line) => line.id)]));
    // A tick still out would leave the line on an old revision and the delete would be refused (409).
    await Promise.allSettled(targets.map((line) => flights.current.get(line.id)));
    const fresh = targets.map((line) => latest.current.get(line.id) ?? line);
    let failed: ShoppingLine[];
    if (actions.removeLines && fresh.length > 1) {
      try { failed = [...await actions.removeLines(fresh)]; } catch { failed = fresh; }
    } else {
      const results = await Promise.allSettled(fresh.map((line) => actions.removeLine(line)));
      failed = fresh.filter((_, index) => results[index].status === "rejected");
    }
    if (failed.length) {
      setGone((current) => new Set([...current].filter((id) => !failed.some((line) => line.id === id))));
      setError(failed.length === 1 ? `${failed[0].name} was not removed. Try again.`
        : `${failed.length} items were not removed. Try again.`);
    }
  }
  const defaultAisle = (line: ShoppingLine) => aisleOf({ name: line.name, bundledId: line.identity?.foodDbId ?? null });
  const aisleFor = (line: ShoppingLine) => aisleOf({ name: line.name, bundledId: line.identity?.foodDbId ?? null }, overrides);
  async function move(line: ShoppingLine, section: Aisle) {
    if (!onMoveSection) return;
    setError(null);
    try { await onMoveSection(line, section === defaultAisle(line) ? null : section); }
    catch (cause) { setError(formatUnknownError(cause, { subject: "Shopping", fallback: `${line.name} did not move. Try again.` })); }
  }
  async function moveStore(line: ShoppingLine, placeId: string | null) {
    setError(null);
    try { await actions.patchLine(line, { storePlaceId: placeId }); }
    catch (cause) { setError(formatUnknownError(cause, { subject: "Shopping", fallback: `${line.name} did not move. Try again.` })); }
  }
  async function chooseStore(placeId: string) {
    const targets = open.filter((line) => line.storePlaceId !== placeId);
    if (targets.length === 0) return;
    setError(null);
    let failed: ShoppingLine[];
    if (actions.setStoreForLines && targets.length > 1) {
      failed = [...await actions.setStoreForLines(targets, placeId)];
    } else {
      const results = await Promise.allSettled(targets.map((line) => actions.patchLine(line, { storePlaceId: placeId })));
      failed = targets.filter((_, index) => results[index].status === "rejected");
    }
    if (failed.length) {
      throw new Error(failed.length === 1
        ? `${failed[0].name} could not be moved to that store. Try again.`
        : `${failed.length} items could not be moved to that store. Try again.`);
    }
  }
  const pricing = shop?.period && shop.prices.status === "ready"
    ? priceList({
      period: shop.period,
      lines: shown,
      windows: shop.windows,
      quotes: shop.prices.quotes,
      asOf: shop.today,
      readComplete: shop.readComplete,
    })
    : null;
  const priceLabelFor = (line: ShoppingLine): string | undefined => {
    if (!pricing) return undefined;
    const entry = pricing.lineCost[line.id];
    if (!entry || entry.amount === null) return "—";
    return formatMoney(entry.amount, pricing.currency);
  };
  const row = (line: ShoppingLine) => <ShoppingRow key={line.id} line={line} checked={isDone(line)}
    onToggle={() => void toggle(line)} byWeek={byWeek(line)}
    onDelete={line.origin === "manual" ? () => void remove([line]) : undefined}
    onPatch={actions.patchLine} onConfirmPantry={actions.confirmPantry}
    onCheckPantry={pantryCheckAction?.(line)}
    selected={selectedKeys?.(line)} onSelectedChange={(value) => onSelectedChange?.(line, value)}
    recalls={recalls?.get(line.id)}
    estimatedPrice={priceLabelFor(line)}
    section={onMoveSection ? { current: aisleFor(line), onMove: (section) => void move(line, section) } : undefined}
    store={stores.length ? { current: storeOfLine(line, stores)?.placeId ?? "", onMove: (placeId) => void moveStore(line, placeId),
      options: [{ value: "", label: "No store" }, ...stores.map((store) => ({ value: store.placeId, label: store.name }))] } : undefined} />;

  const groups = groupByAisle(open, aisleFor);
  const storeGroups = byStore ? groupByStore(open, stores, aisleFor) : [];
  const sectionId = (aisle: string) => `${idPrefix}-${aisle}`;
  return <section className="shell jados-cart" aria-label="Shopping list" data-primary-card={primaryCard ? "list" : undefined}><div className="surface flex flex-col gap-3 p-4">
    <CartProgress done={done.length} total={shown.length} />
    <div className="shop-heading flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0"><h2 className="m-0 text-title font-semibold">Your list</h2>
        <p className="m-0 text-tiny text-muted">{shown.length === 0 ? title
          : `${done.length} of ${shown.length} in cart · ${title}`}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        {onOpenPick && <Button variant="secondary" leading={<Plus size={16} aria-hidden="true" />}
          onClick={onOpenPick}>Pick from your foods</Button>}
        {shown.length > 0 && <>
          {shop && !onCompareStores && <Button variant="secondary" leading={<Scale size={18} aria-hidden="true" />}
            onClick={() => setCompareOpen(true)}>Compare stores</Button>}
          {shop && <Button variant="secondary" leading={<ShoppingCart size={18} aria-hidden="true" />}
            onClick={() => setShopping(true)}>Shop</Button>}
          {shop?.period && <Button variant="secondary" leading={<ExternalLink size={18} aria-hidden="true" />}
            onClick={() => setHandoffOpen(true)}>Retailer handoff</Button>}
          <Button variant="icon" aria-label="Share or copy this list" onClick={() => setShareOpen(true)}>
            <Share size={18} aria-hidden="true" /></Button>
        </>}
      </div>
    </div>
    {switcher}
    {attention && <div className="shop-attention-strip">{attention}</div>}
    {onAddItems && <QuickAddBar lines={shown} onAdd={onAddItems}
      onPick={(line) => byWeek(line) || recalls?.has(line.id) || isDone(line) ? undefined : () => void toggle(line)}
      isChecked={(line) => isDone(line) && !byWeek(line)} onUncheck={(line) => void toggle(line)} />}
    {error && <Notice tone="error" title={error} />}
    {shown.length === 0 ? empty : <>
      {stores.length > 0 && <Segmented label="List layout" panel={`${idPrefix}-groups`} value={view} onChange={setView}
        options={[{ value: "aisle", label: "By aisle" }, { value: "store", label: "By store" }]} />}
      <div id={`${idPrefix}-groups`} className="flex flex-col gap-3" {...(stores.length > 0
        ? { role: "tabpanel", "aria-labelledby": tabId(view) } : {})}>
      {byStore ? <StoreGroups groups={storeGroups} idPrefix={idPrefix} row={row} /> : <>
      <AisleChips groups={groups.map((group) => ({ aisle: group.aisle, label: group.label, count: group.items.length }))}
        sectionId={sectionId} />
      {groups
        .map((group) => <section key={group.aisle} id={sectionId(group.aisle)} aria-label={group.label}
          className="flex scroll-mt-4 flex-col">
          <h3 className="m-0 pb-1 text-overline uppercase text-muted">{group.label}</h3>
          <ul className="m-0 flex list-none flex-col p-0">{group.items.map(row)}</ul>
        </section>)}</>}</div>
      {open.length === 0 && <Notice tone="success" title="Everything is in the cart." />}
      {done.length > 0 && <Disclosure variant="row" title="In cart" count={done.length}>
        <ul className="m-0 flex list-none flex-col p-0">{done.map(row)}</ul>
        {clearable.length > 0 && <Button variant="quiet" className="mt-2 self-start"
          onClick={() => void remove(clearable)}>Clear {clearable.length} bought item{clearable.length === 1 ? "" : "s"}</Button>}
      </Disclosure>}
    </>}
    {inlineFooter}
    {shop && onCompareStores && shown.length > 0 && (
      <ListPriceFooter
        estimatedTotal={pricing && pricing.pricedLines > 0 ? pricing.knownSubtotal : null}
        pricedLines={pricing?.pricedLines ?? 0}
        requiredLines={pricing?.requiredLines ?? shown.length}
        currency={pricing?.currency ?? shop.period?.currency ?? null}
        onCompareStores={onCompareStores}
      />
    )}
    {shop && shopping && (() => {
      const { retryPrices: _retry, setPriceMode: _setPriceMode, ...shopModeProps } = shop;
      return <ShopMode {...shopModeProps} title={title} lines={shown} lineChecked={isChecked}
        onToggleLine={(line) => void toggle(line)} aisleFor={aisleFor} tickError={error} onAddItems={onAddItems} onExit={() => setShopping(false)} />;
    })()}
    {shop && compareOpen && <StoreCompareSheet
      openLines={open}
      windows={shop.windows}
      period={shop.period}
      stores={stores}
      prices={shop.prices}
      today={shop.today}
      readComplete={shop.readComplete}
      onRetryPrices={shop.retryPrices}
      onChooseStore={chooseStore}
      onChangePriceMode={shop.setPriceMode}
      onClose={() => setCompareOpen(false)}
    />}
    {shop?.period && handoffOpen && <RetailerHandoffSheet
      periodId={shop.period.id}
      stores={stores}
      onClose={() => setHandoffOpen(false)}
    />}
    {shareOpen && <SharePreviewSheet
      title={title}
      lines={shown.map((line) => ({ ...line, checked: isDone(line) }))}
      stores={stores}
      overrides={overrides}
      onClose={() => setShareOpen(false)}
    />}
  </div></section>;
}
