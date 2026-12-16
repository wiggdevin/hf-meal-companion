"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Basket from "@/components/jados/Basket";
import Segmented, { tabId } from "@/components/ui/Segmented";
import PantryPanel from "@/components/shopping/PantryPanel";
import { useRecallAlerts } from "@/components/shopping/useRecallAlerts";
import { PantrySavingsLine, StillHaveIt } from "@/components/shopping/PantryExtras";
import ValueTable from "@/components/shopping/ValueTable";
import CookFromHave from "@/components/shopping/CookFromHave";
import BatchPrep from "@/components/shopping/BatchPrep";
import NearbyLunchPanel from "@/components/shopping/NearbyLunchPanel";
import PriceModeSelector from "@/components/shopping/PriceModeSelector";
import ShoppingControls from "@/components/ShoppingControls";
import BuildListSlot from "@/components/shopping/BuildListSlot";
import PickList from "@/components/shopping/PickList";
import type { ShoppingLinePatch } from "@/components/ShoppingLineCard";
import ShoppingList from "@/components/ShoppingList";
import ShoppingPreview, { type ShoppingPreviewData } from "@/components/ShoppingPreview";
import ShoppingIngredientPicker from "@/components/ShoppingIngredientPicker";
import PantryPhotoCapture from "@/components/PantryPhotoCapture";
import ShoppingPurchaseWindowCard, { type PurchaseWindowPatch } from "@/components/ShoppingPurchaseWindowCard";
import { formatUnknownError } from "@/lib/errors/user-message";
import { identityKey } from "@/lib/shopping/aggregate";
import type { ShoppingDraft, ShoppingPreviewInput } from "@/lib/shopping/contracts";
import type { IngredientIdentity, PantryItem, PriceMode, ShoppingLine, ShoppingPeriod,
  ShoppingPurchaseWindow } from "@/lib/shopping/types";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { currentWindowChecked, localToday, shoppingDate, shoppingRange } from "@/lib/shopping/labels";
import type { Aisle } from "@/lib/foods/aisle";
import type { PriceBookState, QuoteInput } from "@/lib/shopping/price-book-client";
import { meterWords, priceList, type PriceBookQuote } from "@/lib/shopping/pricing";
import { pantryNeedsReconfirm } from "@/lib/shopping/value";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { StoreOp } from "@/lib/shopping/stores-client";
import type { RecipeCatalogReader } from "@/lib/recipe-catalog-client";

/** Phase 20 1a: sections, prices and Shop mode (ShoppingRoot fills it; older callers omit it). */
export type ShoppingExtras = {
  prices: PriceBookState;
  overrides: ReadonlyMap<string, Aisle>;
  /** Whether the server read the whole list (D6). */
  readComplete: boolean;
  moveSection: (name: string, section: Aisle | null) => Promise<void>;
  recordQuote: (input: QuoteInput) => Promise<PriceBookQuote>;
  removeQuote: (id: string) => Promise<void>;
  setCurrency: (currency: string) => Promise<void>;
  /** Sets the list's price strategy (`save_money` | `balanced` | `premium`). */
  setPriceMode?: (mode: PriceMode) => Promise<void>;
  /** Reads the price book again after a failed read (the Budget tab's Retry). */
  retryPrices?: () => void;
  /** The account's saved stores (Phase 20 2a), in name order. */
  stores: readonly SavedStore[];
  editStore: (op: StoreOp) => Promise<SavedStore>;
};

// The preview input lives in lib/shopping/contracts; kept here for importers.
export type { ShoppingPreviewInput };
export type ShoppingViewActions = {
  preview: (input: ShoppingPreviewInput) => Promise<ShoppingPreviewData>;
  /** Answers the saved line when it can (a queued tick is sent on its revision). */
  patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<ShoppingLine | void>;
  /** Sets `storePlaceId` on several lines with one refresh; answers the lines that failed. */
  setStoreForLines?: (lines: ShoppingLine[], placeId: string) => Promise<readonly ShoppingLine[]>;
  patchWindow?: (window: ShoppingPurchaseWindow, patch: PurchaseWindowPatch) => Promise<void>;
  confirmPantry: (line: ShoppingLine, grams: number) => Promise<void>;
  /** Adds typed or Favorite items, starting this week's list first when there is none. */
  addItems: (names: string[]) => Promise<void>;
  removeLine: (line: ShoppingLine) => Promise<void>;
  /** Removes several lines with one refresh; answers the lines that were not removed. */
  removeLines?: (lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>;
  removePantry?: (item: PantryItem) => Promise<void>;
  /** B4: re-confirms a pantry row as it is ("Still have it?"). */
  reconfirmPantry?: (item: PantryItem) => Promise<void>;
  refresh: () => Promise<void>;
};

/** S4: the Shopping screen shows one of these at a time. Kept out of the URL (the Foods hash is the tab). */
export type ShopTab = "list" | "plan" | "pantry" | "budget";
const SHOP_TABS: { value: ShopTab; label: string }[] = [
  { value: "list", label: "List" }, { value: "plan", label: "Plan" },
  { value: "pantry", label: "Pantry" }, { value: "budget", label: "Budget" },
];
const PANEL_ID = "panel-shopping";

function daysBetween(start: string, end: string): number {
  return Math.round((new Date(`${end}T12:00:00Z`).getTime() - new Date(`${start}T12:00:00Z`).getTime()) / 86400000);
}
function weekIndex(start: string, date: string): number {
  return Math.max(0, Math.floor(daysBetween(start, date) / 7));
}
function dateRange(period: ShoppingPeriod): string {
  return shoppingRange(period.startDate, period.endDate);
}
/** Brings a result the user is waiting on into view and gives it focus (it can render far below). */
function reveal(element: HTMLElement | null) {
  if (!element) return;
  element.scrollIntoView?.({ block: "start", behavior: "smooth" });
  element.focus({ preventScroll: true });
}

export default function ShoppingView({ period, lines, pantry = [], initialDraft, actions,
  purchaseWindows = [], invalidateRevision = 0, onDraftChange,
  storeNotes = "", onStoreNotesChange, switcher, emptyList, planNotice, heading = true, buildSlot,
  onPantryPhoto, extras, recipeSearch }: {
  period: ShoppingPeriod | null; lines: ShoppingLine[]; pantry?: PantryItem[]; initialDraft: ShoppingDraft;
  purchaseWindows?: ShoppingPurchaseWindow[];
  actions: ShoppingViewActions; invalidateRevision?: number;
  onDraftChange?: (draft: ShoppingDraft) => void;
  storeNotes?: string; onStoreNotesChange?: (value: string) => void;
  switcher?: ReactNode;
  /** False when the page around it already says "Shopping" (ShoppingRoot). */
  heading?: boolean;
  /** "Have AI build my list"; ShoppingRoot mounts it itself (null here) so it outlives a list switch. */
  buildSlot?: ReactNode;
  emptyList?: ReactNode;
  /** Shown first in the planner: the food-rule review that a plan needs before it can preview. */
  planNotice?: ReactNode;
  /** W12: pantry from a photo. Omitted: the capture entry point does not render (older callers
   *  unaffected). Present: the caller owns merging the newly-confirmed items into `pantry`. */
  onPantryPhoto?: (items: PantryItem[]) => void;
  extras?: ShoppingExtras;
  /** R2's recipe read; tests pass a fake. */
  recipeSearch?: RecipeCatalogReader;
}) {
  const [draft, setDraft] = useState(initialDraft);
  // A rename or currency change made elsewhere (the lists sheet, the price sheet) reaches the
  // planner's draft; every other field keeps the planner's own unsaved edits.
  const [seenExternal, setSeenExternal] = useState({ title: initialDraft.title, currency: initialDraft.currency });
  if (seenExternal.title !== initialDraft.title || seenExternal.currency !== initialDraft.currency) {
    setSeenExternal({ title: initialDraft.title, currency: initialDraft.currency });
    setDraft((current) => ({ ...current, title: initialDraft.title, currency: initialDraft.currency }));
  }
  const [tab, setTab] = useState<ShopTab>("list");
  /** The page scroll when List was left. A short panel clamps it; List scrolls back when it returns. */
  const listScroll = useRef(0);
  function selectTab(next: ShopTab) {
    if (tab === "list" && next !== "list") listScroll.current = window.scrollY;
    setTab(next);
  }
  useLayoutEffect(() => {
    if (tab !== "list" || listScroll.current <= 0) return;
    window.scrollTo({ top: listScroll.current, behavior: "instant" });
    listScroll.current = 0;
  }, [tab]);
  const [prepared, setPrepared] = useState<{ revision: number; data: ShoppingPreviewData } | null>(null);
  const preview = prepared?.revision === invalidateRevision ? prepared.data : null;
  const setPreview = (next: ShoppingPreviewData | null) => setPrepared(next
    ? { revision: invalidateRevision, data: next } : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Pantry rows being removed: each X waits on its own delete, apart from the preview. */
  const [removing, setRemoving] = useState<Set<string>>(() => new Set());
  const [pantryError, setPantryError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const pantryRef = useRef<HTMLDivElement>(null);
  const pantryFocusId = useRef<string | null>(null);
  const [pantryFocusSerial, setPantryFocusSerial] = useState(0);
  useEffect(() => {
    const id = pantryFocusId.current;
    if (tab !== "pantry" || !id || !pantryRef.current) return;
    pantryFocusId.current = null;
    const target = [...pantryRef.current.querySelectorAll<HTMLElement>("[data-pantry-reconfirm]")]
      .find((element) => element.dataset.pantryReconfirm === id) ?? pantryRef.current;
    reveal(target);
  }, [tab, pantryFocusSerial]);
  /** Set when a preview run ends, so its card or error is brought into view once it renders. */
  const [revealSerial, setRevealSerial] = useState(0);
  const feedback = useActionFeedback();
  useEffect(() => { if (revealSerial) reveal(resultRef.current); }, [revealSerial]);
  /** Set when a plan is accepted: the list is where to look, with any refresh notice just above it. */
  const [acceptedSerial, setAcceptedSerial] = useState(0);
  useEffect(() => {
    if (!acceptedSerial || !topRef.current) return;
    const top = topRef.current;
    // The refresh notice sits above this view in its parent, not necessarily right beside it.
    const notice = [...top.parentElement?.querySelectorAll<HTMLElement>("[data-tone=error]") ?? []]
      .find((element) => !top.contains(element));
    reveal(notice ?? top);
  }, [acceptedSerial]);
  const recalls = useRecallAlerts(period?.id ?? null, lines, pantry, String(period?.planRevision ?? ""));
  const [basket, setBasket] = useState<IngredientIdentity[]>(() => lines.flatMap((line) => line.identity ? [line.identity] : []));
  const basketSource = useRef({ periodId: period?.id ?? null, planRevision: period?.planRevision ?? null,
    lineIds: new Set(lines.filter((line) => line.identity).map((line) => line.id)) });
  useEffect(() => {
    const current = basketSource.current;
    const lineIds = new Set(lines.filter((line) => line.identity).map((line) => line.id));
    // The plan's own revision: a rename or currency change moves `revision` but not the plan.
    const replanned = current.periodId !== (period?.id ?? null) || current.planRevision !== (period?.planRevision ?? null)
      || [...lineIds].some((id) => !current.lineIds.has(id));
    basketSource.current = { periodId: period?.id ?? null, planRevision: period?.planRevision ?? null, lineIds };
    if (replanned) { setBasket(lines.flatMap((line) => line.identity ? [line.identity] : [])); setPrepared(null); }
  }, [period?.id, period?.planRevision, lines]);
  const selectedKeys = new Set(basket.map(identityKey));
  const monthly = period !== null && daysBetween(period.startDate, period.endDate) >= 27;
  const windows = monthly ? [...new Set(lines.filter((line) => line.origin === "plan")
    .flatMap((line) => line.sources.map((source) => weekIndex(period.startDate, source.localDate))))]
    .sort((a, b) => a - b) : [0];
  async function prepare() {
    setPreview(null);
    setBusy(true); setError(null);
    try { setPreview(await actions.preview({ draft, basket })); }
    catch (cause) { setError(formatUnknownError(cause, { subject: "Shopping", fallback: "Shopping could not update. Try again." })); }
    finally { setBusy(false); setRevealSerial((value) => value + 1); }
  }
  async function removePantry(item: PantryItem) {
    if (!actions.removePantry || removing.has(item.id)) return;
    setRemoving((current) => new Set(current).add(item.id)); setPantryError(null);
    try { await actions.removePantry(item); }
    catch (cause) { setPantryError(formatUnknownError(cause, { subject: "Shopping", fallback: `${item.name} was not removed. Try again.` })); }
    finally { setRemoving((current) => { const next = new Set(current); next.delete(item.id); return next; }); }
  }
  const today = localToday();
  const pantryCheckAction = (line: ShoppingLine): (() => void) | undefined => {
    if (!actions.reconfirmPantry || !line.identity) return undefined;
    const key = identityKey(line.identity);
    const match = pantry.find((item) => identityKey(item.identity) === key && pantryNeedsReconfirm(item, today));
    if (!match) return undefined;
    return () => {
      pantryFocusId.current = match.id;
      setPantryFocusSerial((count) => count + 1);
      selectTab("pantry");
    };
  };
  const planLines = lines.filter((line) => line.origin === "plan");
  const windowed = monthly && purchaseWindows.length > 0;
  /** A plan item's tick for the current purchase week; the List and Budget panels both read it. */
  const weekChecked = (line: ShoppingLine) => currentWindowChecked(line.id, purchaseWindows, today);
  return <div ref={topRef} className="jados-shopping flex flex-col gap-4" aria-label="Shopping">
    {heading && <h1 className="m-0 text-title font-semibold">Shopping</h1>}
    <Basket pantry={pantry} lines={lines} add={async (names) => { await actions.addItems(names); setPreview(null); selectTab("list"); }} />
    {buildSlot === undefined ? <BuildListSlot periodId={period?.id ?? null} /> : buildSlot}
    {switcher}
    <Segmented label="Shopping" options={SHOP_TABS} value={tab} onChange={selectTab} panel={PANEL_ID} />
    <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(tab)} className="flex flex-col gap-4">
    <div hidden={tab !== "list"} className="flex flex-col gap-4">
    <ShoppingList title={period ? dateRange(period) : "This week"} lines={lines} recalls={recalls.lines}
      onAddItems={async (names) => { await actions.addItems(names); setPreview(null); }}
      pantryCheckAction={pantryCheckAction}
      empty={emptyList} showChecks={!windowed}
      weekChecked={weekChecked}
      overrides={extras?.overrides}
      onMoveSection={extras ? (line, section) => extras.moveSection(line.name, section) : undefined}
      shop={extras ? { windows: windowed ? purchaseWindows : [], patchWindow: actions.patchWindow, today,
        prices: extras.prices, period, readComplete: extras.readComplete, retryPrices: extras.retryPrices,
        setPriceMode: extras.setPriceMode,
        stores: extras.stores, editStore: extras.editStore,
        recordQuote: extras.recordQuote, removeQuote: extras.removeQuote, setCurrency: extras.setCurrency, recalls: recalls.lines } : undefined}
      selectedKeys={(line) => line.identity ? selectedKeys.has(identityKey(line.identity)) : false}
      onSelectedChange={(line, selected) => {
        if (!line.identity) return;
        const key = identityKey(line.identity);
        setBasket((current) => selected ? [...current.filter((item) => identityKey(item) !== key), line.identity!]
          : current.filter((item) => identityKey(item) !== key)); setPreview(null);
      }}
      actions={{
        setChecked: (line, checked) => actions.patchLine(line, { checked }),
        removeLine: async (line) => { await actions.removeLine(line); setPreview(null); },
        removeLines: actions.removeLines ? async (batch) => {
          const failed = await actions.removeLines!(batch); setPreview(null); return failed; } : undefined,
        patchLine: async (line, patch) => { await actions.patchLine(line, patch); setPreview(null); },
        setStoreForLines: actions.setStoreForLines ? async (batch, placeId) => {
          const failed = await actions.setStoreForLines!(batch, placeId); setPreview(null); return failed; } : undefined,
        confirmPantry: async (line, grams) => { await actions.confirmPantry(line, grams); setPreview(null); },
      }} />
    {monthly && period && windowed && [...new Set(purchaseWindows.map((row) => row.windowStartDate))]
      .sort().map((start, index) => <section key={start} className="flex flex-col gap-2" aria-label={`Week ${index + 1}`}>
        <h3 className="m-0 text-base font-semibold">Week {index + 1} · {shoppingDate(start)}</h3>
        {purchaseWindows.filter((row) => row.windowStartDate === start).map((row) => {
          const line = lines.find((item) => item.id === row.lineId);
          return line && actions.patchWindow ? <ShoppingPurchaseWindowCard key={row.id}
            window={row} line={line} onPatch={actions.patchWindow} /> : null;
        })}
      </section>)}
    {monthly && period && !windowed && windows.map((index) => <section key={index} className="flex flex-col gap-2" aria-label={`Week ${index + 1}`}>
      <h3 className="m-0 text-base font-semibold">Week {index + 1}</h3>
      <ul className="m-0 list-disc pl-5 text-sm">{planLines.flatMap((line) => {
        const sources = line.sources.filter((source) => weekIndex(period.startDate, source.localDate) === index);
        if (!sources.length) return [];
        const known = sources.every((source) => source.requiredGrams !== null);
        const grams = known ? sources.reduce((sum, source) => sum + (source.requiredGrams ?? 0), 0) : null;
        return [<li key={line.id}>{line.name}: {grams === null ? "amount unknown" : `${Math.round(grams)} g needed`}
          {line.ruleMark && <> <RuleMark mark={line.ruleMark} variant="tag" className="align-middle" /></>}</li>];
      })}</ul>
    </section>)}
    {monthly && period && <p className="ground-muted m-0 text-sm">{windowed
      ? "Tick plan items off week by week above; the list covers the full period."
      : "Buy amounts and ticks cover the whole month. Week-by-week amounts aren't ready yet."}</p>}
    <section className="shell" aria-label="Pick from your foods"><div className="surface flex flex-col gap-3 p-4">
      <h2 className="m-0 text-title font-semibold">Pick from your foods</h2>
      <PickList lines={lines} overrides={extras?.overrides}
        onAdd={async (names) => { await actions.addItems(names); setPreview(null); }}
        onRemove={async (line) => { await actions.removeLine(line); setPreview(null); }} />
    </div></section>
    </div>
    <div hidden={tab !== "plan"} className="flex flex-col gap-4">
        {planNotice}
        <p className="ground-muted m-0 text-sm">Plan meals for a period: the planner picks recipes, adds up what they need,
          and leaves out what you already have. Nearby store search is in Have AI build my list.</p>
        <ShoppingControls storeNotes={storeNotes} onStoreNotesChange={onStoreNotesChange}
          draft={draft} onChange={(next) => { onDraftChange?.(next); setDraft(next); setPreview(null); }}
          onPreview={() => void prepare()} busy={busy} />
        <ShoppingIngredientPicker lines={lines} pantry={pantry} selected={basket}
          onChange={(next) => { setBasket(next); setPreview(null); }} />
    <div ref={resultRef} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      {preview && <ShoppingPreview current={lines}
        basket={basket}
        confirmedPantry={pantry.filter((item) => item.confirmedGrams !== null && item.confirmedGrams > 0)
          .map((item) => item.identity)}
        preview={preview} onCancel={() => setPreview(null)}
        onAccepted={() => {
          setPreview(null);
          // The list is shown from its top: a scroll saved when List was left would jump it.
          listScroll.current = 0;
          setTab("list");
          // The card goes; the updated list (and any refresh notice above it) is where to look.
          feedback.notify({ tone: "success", message: "Plan accepted." });
          setAcceptedSerial((value) => value + 1);
        }} />}
      {error && <Notice tone="error" title={error} />}
    </div>
    <CookFromHave lines={lines} pantry={pantry} today={today} active={tab === "plan"}
      onAddMissing={actions.addItems} search={recipeSearch} />
    <BatchPrep lines={lines} pantry={pantry} today={today} active={tab === "plan"}
      onAddMissing={actions.addItems} search={recipeSearch} />
    {tab === "plan" && <NearbyLunchPanel />}
    </div>
    <div ref={pantryRef} hidden={tab !== "pantry"} className="flex flex-col gap-4">
      <PantryPanel pantry={pantry} removing={removing} error={pantryError} recalls={recalls.pantry}
        onRemove={actions.removePantry ? (item) => void removePantry(item) : undefined}
        capture={onPantryPhoto && <PantryPhotoCapture onConfirmed={onPantryPhoto} />}>
        {extras && <PantrySavingsLine lines={lines} windows={windowed ? purchaseWindows : []} prices={extras.prices}
          currency={period?.currency ?? null} asOf={today} />}
        <StillHaveIt pantry={pantry} today={today} onReconfirm={actions.reconfirmPantry} />
      </PantryPanel>
    </div>
    <div hidden={tab !== "budget"} className="flex flex-col gap-4">
    {period && extras?.setPriceMode && (
      <PriceModeSelector
        value={period.priceMode}
        onChange={(mode) => {
          void extras.setPriceMode!(mode).catch((cause) =>
            feedback.notify({ tone: "error", message: cause instanceof Error ? cause.message : "Could not save price mode." }),
          );
        }}
      />
    )}
    {!extras || extras.prices.status === "off"
      ? <p className="ground-muted m-0 text-sm">Store prices aren&apos;t available yet.</p>
      : extras.prices.status === "loading"
        ? <p role="status" className="ground-muted m-0 text-sm">Loading store prices…</p>
        : extras.prices.status === "failed"
          ? <Notice tone="error" title="Store prices did not load."
            action={extras.retryPrices ? { label: "Retry", onClick: extras.retryPrices } : undefined} />
          : period
            ? <p className="ground-muted m-0 text-sm">{meterWords(priceList({ period, lines,
              windows: windowed ? purchaseWindows : [], quotes: extras.prices.quotes, asOf: localToday(),
              readComplete: extras.readComplete }))}</p>
            : <p className="ground-muted m-0 text-sm">No list yet. Save a list on the List tab to see its budget.</p>}
    {extras?.prices.status === "ready" && <ValueTable lines={lines} quotes={extras.prices.quotes}
      weekChecked={windowed ? weekChecked : undefined} currency={period?.currency ?? null} asOf={today} />}
    </div>
    </div>
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
  </div>;
}
