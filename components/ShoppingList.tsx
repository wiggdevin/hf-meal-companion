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

export type ShopConfig = Omit<ComponentProps<typeof ShopMode>,
  "title" | "lines" | "lineChecked" | "onToggleLine" | "aisleFor" | "onExit" | "tickError" | "onAddItems"> & {
  retryPrices?: () => void; setPriceMode?: (mode: PriceMode) => Promise<void>;
};

export type ShoppingListActions = {
  setChecked: (line: ShoppingLine, checked: boolean) => Promise<ShoppingLine | void>;
  removeLine: (line: ShoppingLine) => Promise<void>;
  removeLines?: (lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>;
  patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<void>;
  setStoreForLines?: (lines: ShoppingLine[], placeId: string) => Promise<readonly ShoppingLine[]>;
  confirmPantry: (line: ShoppingLine, grams: number) => Promise<void>;
};

export async function runBatch(
  targets: ShoppingLine[],
  batchFn: ((lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>) | undefined,
  singleFn: (line: ShoppingLine) => Promise<unknown>,
): Promise<ShoppingLine[]> {
  if (batchFn && targets.length > 1) return [...await batchFn(targets)];
  const results = await Promise.allSettled(targets.map(singleFn));
  return targets.filter((_, i) => results[i].status === "rejected");
}

export default function ShoppingList({
  title, lines, actions, switcher, empty, selectedKeys, onSelectedChange, showChecks = true, weekChecked,
  overrides, onMoveSection, shop, recalls, onAddItems, pantryCheckAction, primaryCard = false, attention,
  inlineFooter, onOpenPick, onCompareStores,
}: {
  title: string; lines: ShoppingLine[]; actions: ShoppingListActions; switcher?: ReactNode; empty?: ReactNode;
  selectedKeys?: (line: ShoppingLine) => boolean; onSelectedChange?: (line: ShoppingLine, selected: boolean) => void;
  showChecks?: boolean; weekChecked?: (line: ShoppingLine) => boolean | null; overrides?: ReadonlyMap<string, Aisle>;
  onMoveSection?: (line: ShoppingLine, section: Aisle | null) => Promise<void>; shop?: ShopConfig;
  recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>; onAddItems?: (names: string[]) => Promise<void>;
  pantryCheckAction?: (line: ShoppingLine) => (() => void) | undefined; primaryCard?: boolean; attention?: ReactNode;
  inlineFooter?: ReactNode; onOpenPick?: () => void; onCompareStores?: () => void;
}) {
  const idPrefix = `aisle${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [shopping, setShopping] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [view, setView] = useState<"aisle" | "store">("aisle");
  const [ticks, setTicks] = useState<Record<string, { revision: number; value: boolean; seq: number; hold?: boolean }>>({});
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const tickSeq = useRef(0);
  const flights = useRef(new Map<string, Promise<void>>());
  const inFlight = useRef(new Map<string, { queued: boolean | null }>());
  const latest = useRef(new Map<string, ShoppingLine>());
  useIdlePreload(LAZY_SHEETS);
  useEffect(() => { latest.current = new Map(lines.map((l) => [l.id, l])); }, [lines]);

  const stores = shop?.stores ?? [];
  const byStore = view === "store" && stores.length > 0;
  const shown = lines.filter((l) => !gone.has(l.id));
  const isChecked = (l: ShoppingLine) => {
    const t = ticks[l.id];
    return t && (t.hold || t.revision === l.revision) ? t.value : l.checked;
  };
  const byWeek = (l: ShoppingLine) => !showChecks && l.origin === "plan" && (weekChecked?.(l) ?? null) !== null;
  const isDone = (l: ShoppingLine) => (byWeek(l) ? weekChecked?.(l) === true : isChecked(l));
  const open = shown.filter((l) => !isDone(l));
  const done = shown.filter(isDone);
  const clearable = done.filter((l) => l.origin === "manual");

  async function sendQueued(lineId: string, queued: boolean | null, base: ShoppingLine | undefined, sent: boolean): Promise<boolean> {
    if (queued === null || !base) return false;
    const nextSeq = ++tickSeq.current;
    setTicks((cur) => ({ ...cur, [lineId]: { revision: base.revision, value: queued, seq: nextSeq } }));
    if (queued !== sent) await send(base, queued, nextSeq);
    return true;
  }

  async function send(line: ShoppingLine, value: boolean, seq: number) {
    inFlight.current.set(line.id, { queued: null });
    let saved: ShoppingLine | void;
    try { saved = await actions.setChecked(line, value); }
    catch (cause) {
      const queued = inFlight.current.get(line.id)?.queued ?? null;
      inFlight.current.delete(line.id);
      const base = latest.current.get(line.id);
      if (await sendQueued(line.id, queued, base, base?.checked ?? !queued)) return;
      setTicks((cur) => {
        if (cur[line.id]?.seq !== seq) return cur;
        const { [line.id]: _dropped, ...rest } = cur;
        return rest;
      });
      if (tickSeq.current === seq) setError(formatUnknownError(cause, { subject: "Shopping", fallback: "That tick did not save." }));
      return;
    }
    const queued = inFlight.current.get(line.id)?.queued ?? null;
    inFlight.current.delete(line.id);
    await sendQueued(line.id, queued, saved ?? latest.current.get(line.id), value);
  }

  async function toggle(line: ShoppingLine) {
    const next = !isChecked(line);
    const seq = ++tickSeq.current;
    setError(null);
    const pending = inFlight.current.get(line.id);
    setTicks((cur) => ({ ...cur, [line.id]: { revision: line.revision, value: next, seq, hold: !!pending } }));
    if (pending) { inFlight.current.set(line.id, { queued: next }); return; }
    const flight = send(line, next, seq);
    flights.current.set(line.id, flight);
    try { await flight; } finally { if (flights.current.get(line.id) === flight) flights.current.delete(line.id); }
  }

  async function remove(targets: ShoppingLine[]) {
    setGone((cur) => new Set([...cur, ...targets.map((l) => l.id)]));
    await Promise.allSettled(targets.map((l) => flights.current.get(l.id)));
    const fresh = targets.map((l) => latest.current.get(l.id) ?? l);
    let failed: ShoppingLine[];
    try { failed = await runBatch(fresh, actions.removeLines, actions.removeLine); } catch { failed = fresh; }
    if (failed.length) {
      setGone((cur) => new Set([...cur].filter((id) => !failed.some((l) => l.id === id))));
      setError(failed.length === 1 ? `${failed[0].name} was not removed. Try again.` : `${failed.length} items were not removed. Try again.`);
    }
  }

  const defaultAisle = (l: ShoppingLine) => aisleOf({ name: l.name, bundledId: l.identity?.foodDbId ?? null });
  const aisleFor = (l: ShoppingLine) => aisleOf({ name: l.name, bundledId: l.identity?.foodDbId ?? null }, overrides);
  const runLineOp = async (fn: () => Promise<void>, fallback: string) => {
    setError(null);
    try { await fn(); } catch (cause) { setError(formatUnknownError(cause, { subject: "Shopping", fallback })); }
  };

  async function chooseStore(placeId: string) {
    const targets = open.filter((l) => l.storePlaceId !== placeId);
    if (!targets.length) return;
    setError(null);
    const failed = await runBatch(targets, actions.setStoreForLines && ((list) => actions.setStoreForLines!(list, placeId)),
      (line) => actions.patchLine(line, { storePlaceId: placeId }));
    if (failed.length) {
      throw new Error(failed.length === 1
        ? `${failed[0].name} could not be moved to that store. Try again.`
        : `${failed.length} items could not be moved to that store. Try again.`);
    }
  }

  const pricing = shop?.period && shop.prices.status === "ready"
    ? priceList({ period: shop.period, lines: shown, windows: shop.windows, quotes: shop.prices.quotes, asOf: shop.today, readComplete: shop.readComplete }) : null;
  const row = (line: ShoppingLine) => {
    const entry = pricing?.lineCost[line.id];
    const estimatedPrice = pricing ? (!entry || entry.amount === null ? "—" : formatMoney(entry.amount, pricing.currency)) : undefined;
    const moveErr = `${line.name} did not move. Try again.`;
    return <ShoppingRow key={line.id} line={line} checked={isDone(line)} onToggle={() => void toggle(line)} byWeek={byWeek(line)}
      onDelete={line.origin === "manual" ? () => void remove([line]) : undefined} onPatch={actions.patchLine}
      onConfirmPantry={actions.confirmPantry} onCheckPantry={pantryCheckAction?.(line)} selected={selectedKeys?.(line)}
      onSelectedChange={(v) => onSelectedChange?.(line, v)} recalls={recalls?.get(line.id)} estimatedPrice={estimatedPrice}
      section={onMoveSection ? { current: aisleFor(line), onMove: (sec) => void runLineOp(() => onMoveSection(line, sec === defaultAisle(line) ? null : sec), moveErr) } : undefined}
      store={stores.length ? {
        current: storeOfLine(line, stores)?.placeId ?? "",
        onMove: (pid) => void runLineOp(() => actions.patchLine(line, { storePlaceId: pid }), moveErr),
        options: [{ value: "", label: "No store" }, ...stores.map((s) => ({ value: s.placeId, label: s.name }))],
      } : undefined} />;
  };

  const groups = groupByAisle(open, aisleFor);
  const storeGroups = byStore ? groupByStore(open, stores, aisleFor) : [];
  const sectionId = (aisle: string) => `${idPrefix}-${aisle}`;
  const shopModeProps = shop ? (({ retryPrices: _r, setPriceMode: _p, ...rest }) => rest)(shop) : null;

  return <section className="shell jados-cart" aria-label="Shopping list" data-primary-card={primaryCard ? "list" : undefined}><div className="surface flex flex-col gap-3 p-4">
    <CartProgress done={done.length} total={shown.length} />
    <div className="shop-heading flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="m-0 text-title font-semibold">Your list</h2>
        <p className="m-0 text-tiny text-muted">{shown.length === 0 ? title : `${done.length} of ${shown.length} in cart · ${title}`}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onOpenPick && <Button variant="secondary" leading={<Plus size={16} aria-hidden="true" />} onClick={onOpenPick}>Pick from your foods</Button>}
        {shown.length > 0 && <>
          {shop && !onCompareStores && <Button variant="secondary" leading={<Scale size={18} aria-hidden="true" />} onClick={() => setCompareOpen(true)}>Compare stores</Button>}
          {shop && <Button variant="secondary" leading={<ShoppingCart size={18} aria-hidden="true" />} onClick={() => setShopping(true)}>Shop</Button>}
          {shop?.period && <Button variant="secondary" leading={<ExternalLink size={18} aria-hidden="true" />} onClick={() => setHandoffOpen(true)}>Retailer handoff</Button>}
          <Button variant="icon" aria-label="Share or copy this list" onClick={() => setShareOpen(true)}><Share size={18} aria-hidden="true" /></Button>
        </>}
      </div>
    </div>
    {switcher}
    {attention && <div className="shop-attention-strip">{attention}</div>}
    {onAddItems && <QuickAddBar lines={shown} onAdd={onAddItems}
      onPick={(l) => (byWeek(l) || recalls?.has(l.id) || isDone(l) ? undefined : () => void toggle(l))}
      isChecked={(l) => isDone(l) && !byWeek(l)} onUncheck={(l) => void toggle(l)} />}
    {error && <Notice tone="error" title={error} />}
    {shown.length === 0 ? empty : <>
      {stores.length > 0 && <Segmented label="List layout" panel={`${idPrefix}-groups`} value={view} onChange={setView}
        options={[{ value: "aisle", label: "By aisle" }, { value: "store", label: "By store" }]} />}
      <div id={`${idPrefix}-groups`} className="flex flex-col gap-3" {...(stores.length > 0 ? { role: "tabpanel", "aria-labelledby": tabId(view) } : {})}>
        {byStore ? <StoreGroups groups={storeGroups} idPrefix={idPrefix} row={row} /> : <>
          <AisleChips groups={groups.map((g) => ({ aisle: g.aisle, label: g.label, count: g.items.length }))} sectionId={sectionId} />
          {groups.map((g) => <section key={g.aisle} id={sectionId(g.aisle)} aria-label={g.label} className="flex scroll-mt-4 flex-col">
            <h3 className="m-0 pb-1 text-overline uppercase text-muted">{g.label}</h3>
            <ul className="m-0 flex list-none flex-col p-0">{g.items.map(row)}</ul>
          </section>)}
        </>}
      </div>
      {open.length === 0 && <Notice tone="success" title="Everything is in the cart." />}
      {done.length > 0 && <Disclosure variant="row" title="In cart" count={done.length}>
        <ul className="m-0 flex list-none flex-col p-0">{done.map(row)}</ul>
        {clearable.length > 0 && <Button variant="quiet" className="mt-2 self-start" onClick={() => void remove(clearable)}>
          Clear {clearable.length} bought item{clearable.length === 1 ? "" : "s"}
        </Button>}
      </Disclosure>}
    </>}
    {inlineFooter}
    {shop && onCompareStores && shown.length > 0 && (
      <ListPriceFooter estimatedTotal={pricing && pricing.pricedLines > 0 ? pricing.knownSubtotal : null}
        pricedLines={pricing?.pricedLines ?? 0} requiredLines={pricing?.requiredLines ?? shown.length}
        currency={pricing?.currency ?? shop.period?.currency ?? null} onCompareStores={onCompareStores} />
    )}
    {shopModeProps && shopping && <ShopMode {...shopModeProps} title={title} lines={shown} lineChecked={isChecked}
      onToggleLine={(l) => void toggle(l)} aisleFor={aisleFor} tickError={error} onAddItems={onAddItems} onExit={() => setShopping(false)} />}
    {shop && compareOpen && <StoreCompareSheet openLines={open} windows={shop.windows} period={shop.period} stores={stores}
      prices={shop.prices} today={shop.today} readComplete={shop.readComplete} onRetryPrices={shop.retryPrices}
      onChooseStore={chooseStore} onChangePriceMode={shop.setPriceMode} onClose={() => setCompareOpen(false)} />}
    {shop?.period && handoffOpen && <RetailerHandoffSheet periodId={shop.period.id} stores={stores} onClose={() => setHandoffOpen(false)} />}
    {shareOpen && <SharePreviewSheet title={title} lines={shown.map((l) => ({ ...l, checked: isDone(l) }))}
      stores={stores} overrides={overrides} onClose={() => setShareOpen(false)} />}
  </div></section>;
}
