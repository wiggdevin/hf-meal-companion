"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ExternalLink, Plus, Share, ShoppingCart } from "lucide-react";
import CartProgress from "@/components/jados/CartProgress";
import Segmented, { tabId } from "@/components/Segmented";
import AisleChips from "@/components/shopping/AisleChips";
import ListPriceFooter from "@/components/shopping/ListPriceFooter";
import QuickAddBar from "@/components/shopping/QuickAddBar";
import ShopMode from "@/components/shopping/ShopMode";
import StoreGroups from "@/components/shopping/StoreGroups";
import type { ShoppingLinePatch } from "@/components/ShoppingLineCard";
import ShoppingRow from "@/components/ShoppingRow";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { lazySheet, useIdlePreload } from "@/components/ui/lazy-sheet";
import Notice from "@/components/ui/Notice";
import { formatUnknownError } from "@/lib/errors/user-message";
import { aisleOf, groupByAisle, type Aisle } from "@/lib/foods/aisle";
import { groupByStore, storeOfLine } from "@/lib/shopping/by-store";
import { formatMoney } from "@/lib/shopping/labels";
import { priceList } from "@/lib/shopping/pricing";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { ShoppingLine } from "@/lib/shopping/types";

const SharePreviewSheet = lazySheet(() => import("@/components/shopping/SharePreviewSheet"), "Share list");
const RetailerHandoffSheet = lazySheet(() => import("@/components/shopping/RetailerHandoffSheet"), "Retailer handoff");
const LAZY_SHEETS = [SharePreviewSheet, RetailerHandoffSheet];
const failCopy = (failed: ShoppingLine[], sing: string, plur: string) =>
  failed.length === 1 ? `${failed[0].name} ${sing}` : `${failed.length} items ${plur}`;

export type ShopConfig = Omit<ComponentProps<typeof ShopMode>,
  "title" | "lines" | "lineChecked" | "onToggleLine" | "aisleFor" | "onExit" | "tickError" | "onAddItems">;
export type ShoppingListActions = {
  setChecked: (line: ShoppingLine, checked: boolean) => Promise<ShoppingLine | void>;
  removeLine: (line: ShoppingLine) => Promise<void>; removeLines?: (lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>;
  patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<void>;
  confirmPantry: (line: ShoppingLine, grams: number) => Promise<void>;
  /** What the pantry holds now. The line itself knows only the part this list uses. */
  pantryGrams?: (line: ShoppingLine) => number | null;
};
export async function runBatch(
  targets: ShoppingLine[], batchFn: ((lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>) | undefined,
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
  const [sheet, setSheet] = useState<"shop" | "share" | "handoff" | null>(null);
  const [view, setView] = useState<"aisle" | "store">("aisle");
  const [ticks, setTicks] = useState<Record<string, { revision: number; value: boolean; seq: number; hold?: boolean }>>({});
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [missed, setMissed] = useState<{ want: Record<string, boolean>; why: string }>({ want: {}, why: "" });
  const tickSeq = useRef(0), flights = useRef(new Map<string, Promise<void>>());
  const inFlight = useRef(new Map<string, { queued: boolean | null }>()), latest = useRef(new Map<string, ShoppingLine>());
  const rootRef = useRef<HTMLElement>(null), leaving = useRef<{ from: string; to: string[] } | null>(null), tapped = useRef(false);
  const [said, setSaid] = useState("");
  useIdlePreload(LAZY_SHEETS);
  // A row ticked or removed with the keyboard takes the focus with it: go on in the next row, else the one before, else where the row went.
  useLayoutEffect(() => {
    const root = rootRef.current, gap = leaving.current; leaving.current = null;
    if (!root || !gap || document.activeElement !== document.body) return;
    const rowOf = (id: string) => root.querySelector(`[data-line-id="${CSS.escape(id)}"]`), from = rowOf(gap.from);
    const next = gap.to.map(rowOf).find((el) => el && !el.closest("[inert]"));
    (next?.querySelector("button") ?? from?.closest(".disclosure")?.querySelector<HTMLElement>("[aria-controls]") ?? from?.querySelector("button")
      ?? root.querySelector<HTMLElement>(".disclosure [aria-controls]") ?? root.querySelector("button"))?.focus({ preventScroll: true });
  });
  /** Called before rows leave: keeps the keyboard's place among the rows on screen, and says what happened. */
  const leave = (targets: readonly ShoppingLine[], what: string, gone = false) => {
    if (sheet === "shop") return;
    setSaid(`${targets.length === 1 ? targets[0].name : `${targets.length} items`}${what}`);
    const rows = [...rootRef.current?.querySelectorAll<HTMLElement>("[data-line-id]") ?? []].filter((el) => !el.closest("[inert]"));
    const here = rows.find((el) => el.contains(document.activeElement)), inCart = (el: Element) => Boolean(el.closest(".disclosure"));
    if (tapped.current || (!here && !(gone && rootRef.current?.contains(document.activeElement)))) return;
    const near = rows.filter((el) => !here || inCart(el) === inCart(here)), at = here ? near.indexOf(here) : near.length;
    const far = gone ? rows.filter((el) => !near.includes(el)).reverse() : [];
    leaving.current = { from: targets[0].id, to: [...near.slice(at + 1), ...near.slice(0, at).reverse(), ...far].map((el) => el.dataset.lineId!) };
  };
  useEffect(() => { latest.current = new Map(lines.map((l) => [l.id, l])); }, [lines]);

  const stores = shop?.stores ?? [], byStore = view === "store" && stores.length > 0;
  const shown = lines.filter((l) => !gone.has(l.id));
  const isChecked = (l: ShoppingLine) => { const t = ticks[l.id]; return t && (t.hold || t.revision === l.revision) ? t.value : l.checked; };
  // Names each item whose tick failed, until it is tapped again, leaves the list or turns out as wanted after all.
  const unsaved = shown.filter((l) => missed.want[l.id] === !l.checked).map((l) => l.name).join(", ");
  const notice = error ?? (unsaved && `${unsaved} did not save. ${missed.why}`);
  const byWeek = (l: ShoppingLine) => !showChecks && l.origin === "plan" && (weekChecked?.(l) ?? null) !== null;
  const isDone = (l: ShoppingLine) => (byWeek(l) ? weekChecked?.(l) === true : isChecked(l));
  const open = shown.filter((l) => !isDone(l)), done = shown.filter(isDone), clearable = done.filter((l) => l.origin === "manual");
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
    try { saved = await actions.setChecked(line, value); } catch (cause) {
      const queued = inFlight.current.get(line.id)?.queued ?? null; inFlight.current.delete(line.id);
      const base = latest.current.get(line.id);
      if (await sendQueued(line.id, queued, base, base?.checked ?? !queued)) return;
      setTicks((cur) => { if (cur[line.id]?.seq !== seq) return cur; const { [line.id]: _dropped, ...rest } = cur; return rest; });
      const why = formatUnknownError(cause, { subject: "Shopping", fallback: "Try again." });
      setError(null); setMissed((cur) => ({ want: { ...cur.want, [line.id]: value }, why }));
      return;
    }
    const queued = inFlight.current.get(line.id)?.queued ?? null; inFlight.current.delete(line.id);
    await sendQueued(line.id, queued, saved ?? latest.current.get(line.id), value);
  }
  async function toggle(line: ShoppingLine) {
    const next = !isChecked(line), seq = ++tickSeq.current, pending = inFlight.current.get(line.id);
    leave([line], next ? ", in cart" : ", to buy");
    setError(null); setMissed(({ want: { [line.id]: _again, ...want }, why }) => ({ want, why }));
    setTicks((cur) => ({ ...cur, [line.id]: { revision: line.revision, value: next, seq, hold: !!pending } }));
    if (pending) { inFlight.current.set(line.id, { queued: next }); return; }
    const flight = send(line, next, seq); flights.current.set(line.id, flight);
    try { await flight; } finally { if (flights.current.get(line.id) === flight) flights.current.delete(line.id); }
  }
  async function remove(targets: ShoppingLine[]) {
    setError(null);
    setGone((cur) => new Set([...cur, ...targets.map((l) => l.id)]));
    leave(targets, " removed", true);
    await Promise.allSettled(targets.map((l) => flights.current.get(l.id)));
    const fresh = targets.map((l) => latest.current.get(l.id) ?? l);
    let failed: ShoppingLine[];
    try { failed = await runBatch(fresh, actions.removeLines, actions.removeLine); } catch { failed = fresh; }
    if (!failed.length) return;
    setGone((cur) => new Set([...cur].filter((id) => !failed.some((l) => l.id === id))));
    setError(failCopy(failed, "was not removed. Try again.", "were not removed. Try again."));
  }
  const aisleOfLine = (l: ShoppingLine, ov?: ReadonlyMap<string, Aisle>) => aisleOf({ name: l.name, bundledId: l.identity?.foodDbId ?? null }, ov);
  const aisleFor = (l: ShoppingLine) => aisleOfLine(l, overrides);
  const runLineOp = async (fn: () => Promise<void>, fallback: string) => {
    setError(null);
    try { await fn(); } catch (cause) { setError(formatUnknownError(cause, { subject: "Shopping", fallback })); }
  };
  const pricing = shop?.period && shop.prices.status === "ready"
    ? priceList({ period: shop.period, lines: shown, windows: shop.windows, quotes: shop.prices.quotes, asOf: shop.today, readComplete: shop.readComplete }) : null;
  const row = (line: ShoppingLine) => {
    const entry = pricing?.lineCost[line.id], moveErr = `${line.name} did not move. Try again.`;
    const estimatedPrice = pricing ? (!entry || entry.amount === null ? "—" : formatMoney(entry.amount, pricing.currency)) : undefined;
    return <ShoppingRow key={line.id} line={line} checked={isDone(line)} onToggle={() => void toggle(line)} byWeek={byWeek(line)}
      onDelete={line.origin === "manual" ? () => void remove([line]) : undefined} onPatch={actions.patchLine}
      onConfirmPantry={actions.confirmPantry} pantryGrams={actions.pantryGrams?.(line)} onCheckPantry={pantryCheckAction?.(line)} selected={selectedKeys?.(line)}
      onSelectedChange={(v) => onSelectedChange?.(line, v)} recalls={recalls?.get(line.id)} estimatedPrice={estimatedPrice}
      section={onMoveSection ? { current: aisleFor(line), onMove: (sec) => void runLineOp(() => onMoveSection(line, sec === aisleOfLine(line) ? null : sec), moveErr) } : undefined}
      store={stores.length ? {
        current: storeOfLine(line, stores)?.placeId ?? "",
        onMove: (pid) => void runLineOp(() => actions.patchLine(line, { storePlaceId: pid }), moveErr),
        options: [{ value: "", label: "No store" }, ...stores.map((s) => ({ value: s.placeId, label: s.name }))],
      } : undefined} />;
  };
  const groups = groupByAisle(open, aisleFor), storeGroups = byStore ? groupByStore(open, stores, aisleFor) : [];
  const sectionId = (aisle: string) => `${idPrefix}-${aisle}`;
  const closeSheet = () => setSheet(null);

  return <section ref={rootRef} className="shell jados-cart" aria-label="Shopping list" data-primary-card={primaryCard ? "list" : undefined}
    // The focus moves on to the next row, but not after a tap or a click, and a held Enter must not tick that one too.
    onClickCapture={(e) => { tapped.current = e.detail > 0; }}
    onKeyDown={(e) => { if (e.repeat && e.key === "Enter" && e.target instanceof HTMLButtonElement) e.preventDefault(); }}><div className="surface flex flex-col gap-3 p-4">
    <p aria-live="polite" className="sr-only">{said}</p>
    <CartProgress done={done.length} total={shown.length} />
    <div className="shop-heading flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="m-0 text-title font-semibold">Your list</h2>
        <p className="m-0 text-tiny text-muted">{shown.length === 0 ? title : `${done.length} of ${shown.length} in cart · ${title}`}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onOpenPick && <Button variant="secondary" leading={<Plus size={16} aria-hidden="true" />} onClick={onOpenPick}>Pick from your foods</Button>}
        {shown.length > 0 && <>
          {shop && <Button variant="secondary" leading={<ShoppingCart size={18} aria-hidden="true" />} onClick={() => setSheet("shop")}>Shop</Button>}
          {shop?.period && <Button variant="secondary" leading={<ExternalLink size={18} aria-hidden="true" />} onClick={() => setSheet("handoff")}>Retailer handoff</Button>}
          <Button variant="icon" aria-label="Share or copy this list" onClick={() => setSheet("share")}><Share size={18} aria-hidden="true" /></Button>
        </>}
      </div>
    </div>
    {switcher}
    {attention && <div className="shop-attention-strip">{attention}</div>}
    {onAddItems && <QuickAddBar lines={shown} onAdd={onAddItems}
      onPick={(l) => (byWeek(l) || recalls?.has(l.id) || isDone(l) ? undefined : () => void toggle(l))}
      isChecked={(l) => isDone(l) && !byWeek(l)} onUncheck={(l) => void toggle(l)} />}
    {notice && <Notice tone="error" title={notice} />}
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
    {shop && onCompareStores && shown.length > 0 && <ListPriceFooter
      estimatedTotal={pricing && pricing.pricedLines > 0 ? pricing.knownSubtotal : null}
      pricedLines={pricing?.pricedLines ?? 0} requiredLines={pricing?.requiredLines ?? shown.length}
      currency={pricing?.currency ?? shop.period?.currency ?? null} onCompareStores={onCompareStores} />}
    {shop && sheet === "shop" && <ShopMode {...shop} title={title} lines={shown} lineChecked={isChecked}
      onToggleLine={(l) => void toggle(l)} aisleFor={aisleFor} tickError={notice || null} onAddItems={onAddItems} onExit={closeSheet} />}
    {shop?.period && sheet === "handoff" && <RetailerHandoffSheet periodId={shop.period.id} stores={stores} onClose={closeSheet} />}
    {sheet === "share" && <SharePreviewSheet title={title} lines={shown.map((l) => ({ ...l, checked: isDone(l) }))}
      stores={stores} overrides={overrides} onClose={closeSheet} />}
  </div></section>;
}
