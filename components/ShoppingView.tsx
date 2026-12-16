"use client";

import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Basket from "@/components/jados/Basket";
import Segmented, { tabId } from "@/components/ui/Segmented";
import ListTab from "@/components/shopping/tabs/ListTab";
import PlanTab from "@/components/shopping/tabs/PlanTab";
import PantryTab from "@/components/shopping/tabs/PantryTab";
import { useRecallAlerts } from "@/components/shopping/useRecallAlerts";
import type { ShoppingPreviewData } from "@/components/ShoppingPreview";
import type { ShoppingExtras, ShoppingViewActions, ShoppingViewProps, ShopTab } from "@/components/shopping/view-types";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { formatUnknownError } from "@/lib/errors/user-message";
import { identityKey } from "@/lib/shopping/aggregate";
import type { ShoppingPreviewInput } from "@/lib/shopping/contracts";
import { currentWindowChecked, localToday, shoppingRange } from "@/lib/shopping/labels";
import type { IngredientIdentity, PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { pantryNeedsReconfirm } from "@/lib/shopping/value";

export type { ShoppingExtras, ShoppingPreviewInput, ShoppingViewActions, ShopTab };

const StoresTab = dynamic(() => import("@/components/shopping/tabs/StoresTab"), {
  ssr: false,
  loading: () => <p role="status" className="ground-muted m-0 text-sm">Loading stores…</p>,
});

const SHOP_TABS: { value: ShopTab; label: string }[] = [
  { value: "list", label: "List" },
  { value: "plan", label: "Plan" },
  { value: "pantry", label: "Pantry" },
  { value: "stores", label: "Stores" },
];
const PANEL_ID = "panel-shopping";

const daysBetween = (start: string, end: string) =>
  Math.round((new Date(`${end}T12:00:00Z`).getTime() - new Date(`${start}T12:00:00Z`).getTime()) / 86400000);

function reveal(element: HTMLElement | null) {
  if (!element) return;
  element.scrollIntoView?.({ block: "start", behavior: "smooth" });
  element.focus({ preventScroll: true });
}

export default function ShoppingView({
  period, lines, pantry = [], initialDraft, actions, purchaseWindows = [], invalidateRevision = 0,
  onDraftChange, storeNotes = "", onStoreNotesChange, switcher, emptyList, planNotice, heading = true,
  buildSlot, onPantryPhoto, extras, recipeSearch,
}: ShoppingViewProps) {
  const [draft, setDraft] = useState(initialDraft);
  const [seenExternal, setSeenExternal] = useState({
    title: initialDraft.title, currency: initialDraft.currency, budgetAmount: initialDraft.budgetAmount,
  });
  if (
    seenExternal.title !== initialDraft.title ||
    seenExternal.currency !== initialDraft.currency ||
    seenExternal.budgetAmount !== initialDraft.budgetAmount
  ) {
    setSeenExternal({ title: initialDraft.title, currency: initialDraft.currency, budgetAmount: initialDraft.budgetAmount });
    setDraft((current) => ({ ...current, title: initialDraft.title, currency: initialDraft.currency, budgetAmount: initialDraft.budgetAmount }));
  }

  const [tab, setTab] = useState<ShopTab>("list");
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
  const setPreview = (next: ShoppingPreviewData | null) =>
    setPrepared(next ? { revision: invalidateRevision, data: next } : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Set<string>>(() => new Set());
  const [pantryError, setPantryError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const pantryRef = useRef<HTMLDivElement>(null);
  const pantryFocusId = useRef<string | null>(null);
  const [pantryFocusSerial, setPantryFocusSerial] = useState(0);
  const [revealSerial, setRevealSerial] = useState(0);
  const [acceptedSerial, setAcceptedSerial] = useState(0);
  const feedback = useActionFeedback();

  useEffect(() => {
    const id = pantryFocusId.current;
    if (tab !== "pantry" || !id || !pantryRef.current) return;
    pantryFocusId.current = null;
    const target = [...pantryRef.current.querySelectorAll<HTMLElement>("[data-pantry-reconfirm]")]
      .find((element) => element.dataset.pantryReconfirm === id) ?? pantryRef.current;
    reveal(target);
  }, [tab, pantryFocusSerial]);
  useEffect(() => { if (revealSerial) reveal(resultRef.current); }, [revealSerial]);
  useEffect(() => {
    if (!acceptedSerial || !topRef.current) return;
    const top = topRef.current;
    const notice = [...top.parentElement?.querySelectorAll<HTMLElement>("[data-tone=error]") ?? []]
      .find((element) => !top.contains(element));
    reveal(notice ?? top);
  }, [acceptedSerial]);

  const recalls = useRecallAlerts(period?.id ?? null, lines, pantry, String(period?.planRevision ?? ""));
  const [basket, setBasket] = useState<IngredientIdentity[]>(() =>
    lines.flatMap((line) => (line.identity ? [line.identity] : [])));
  const basketSource = useRef({
    periodId: period?.id ?? null, planRevision: period?.planRevision ?? null,
    lineIds: new Set(lines.filter((line) => line.identity).map((line) => line.id)),
  });
  useEffect(() => {
    const current = basketSource.current;
    const lineIds = new Set(lines.filter((line) => line.identity).map((line) => line.id));
    const replanned = current.periodId !== (period?.id ?? null) || current.planRevision !== (period?.planRevision ?? null)
      || [...lineIds].some((id) => !current.lineIds.has(id));
    basketSource.current = { periodId: period?.id ?? null, planRevision: period?.planRevision ?? null, lineIds };
    if (replanned) { setBasket(lines.flatMap((line) => (line.identity ? [line.identity] : []))); setPrepared(null); }
  }, [period?.id, period?.planRevision, lines]);

  const selectedKeys = new Set(basket.map(identityKey));
  const monthly = period !== null && daysBetween(period.startDate, period.endDate) >= 27;
  const windowed = monthly && purchaseWindows.length > 0;
  const today = localToday();
  const weekChecked = (line: ShoppingLine) => currentWindowChecked(line.id, purchaseWindows, today);
  const openLines = lines.filter((line) => !(windowed && line.origin === "plan" ? (weekChecked(line) ?? line.checked) : line.checked));

  async function prepare() {
    setPreview(null); setBusy(true); setError(null);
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

  const pantryCheckAction = (line: ShoppingLine): (() => void) | undefined => {
    if (!actions.reconfirmPantry || !line.identity) return undefined;
    const key = identityKey(line.identity);
    const match = pantry.find((item) => identityKey(item.identity) === key && pantryNeedsReconfirm(item, today));
    if (!match) return undefined;
    return () => { pantryFocusId.current = match.id; setPantryFocusSerial((c) => c + 1); selectTab("pantry"); };
  };

  async function chooseStoreForOpenLines(placeId: string) {
    const targets = openLines.filter((line) => line.storePlaceId !== placeId);
    if (targets.length === 0) return;
    if (actions.setStoreForLines && targets.length > 1) {
      const failed = await actions.setStoreForLines(targets, placeId);
      setPreview(null);
      if (failed.length) throw new Error(`${failed.length} items could not be moved to that store. Try again.`);
      return;
    }
    const results = await Promise.allSettled(targets.map((line) => actions.patchLine(line, { storePlaceId: placeId })));
    setPreview(null);
    const failedCount = results.filter((r) => r.status === "rejected").length;
    if (failedCount) throw new Error(`${failedCount} items could not be moved to that store. Try again.`);
  }

  return (
    <div ref={topRef} className="jados-shopping flex flex-col gap-4" aria-label="Shopping">
      {heading && <h1 className="m-0 text-title font-semibold">Shopping</h1>}
      <Basket pantry={pantry} lines={lines} add={async (names) => { await actions.addItems(names); setPreview(null); selectTab("list"); }} />
      {switcher}
      <Segmented label="Shopping" options={SHOP_TABS} value={tab} onChange={selectTab} panel={PANEL_ID} />
      <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(tab)} className="flex flex-col gap-4">
        <div hidden={tab !== "list"} className="flex flex-col gap-4">
          <ListTab
            title={period ? shoppingRange(period.startDate, period.endDate) : "This week"}
            period={period} lines={lines} purchaseWindows={purchaseWindows} today={today}
            monthly={monthly} windowed={windowed} weekChecked={weekChecked} recalls={recalls.lines}
            emptyList={emptyList} attention={planNotice} overrides={extras?.overrides}
            onMoveSection={extras ? (line, section) => extras.moveSection(line.name, section) : undefined}
            onAddItems={async (names) => { await actions.addItems(names); setPreview(null); }}
            onRemoveLine={async (line) => { await actions.removeLine(line); setPreview(null); }}
            pantryCheckAction={pantryCheckAction}
            selectedKeys={(line) => (line.identity ? selectedKeys.has(identityKey(line.identity)) : false)}
            onSelectedChange={(line, selected) => {
              if (!line.identity) return;
              const key = identityKey(line.identity);
              setBasket((current) => selected
                ? [...current.filter((item) => identityKey(item) !== key), line.identity!]
                : current.filter((item) => identityKey(item) !== key));
              setPreview(null);
            }}
            listActions={{
              setChecked: (line, checked) => actions.patchLine(line, { checked }),
              removeLine: async (line) => { await actions.removeLine(line); setPreview(null); },
              removeLines: actions.removeLines ? async (batch) => { const failed = await actions.removeLines!(batch); setPreview(null); return failed; } : undefined,
              patchLine: async (line, patch) => { await actions.patchLine(line, patch); setPreview(null); },
              setStoreForLines: actions.setStoreForLines ? async (batch, placeId) => { const failed = await actions.setStoreForLines!(batch, placeId); setPreview(null); return failed; } : undefined,
              confirmPantry: async (line, grams) => { await actions.confirmPantry(line, grams); setPreview(null); },
            }}
            patchWindow={actions.patchWindow}
            shop={extras ? {
              windows: windowed ? purchaseWindows : [], patchWindow: actions.patchWindow, today,
              prices: extras.prices, period, readComplete: extras.readComplete, retryPrices: extras.retryPrices,
              setPriceMode: extras.setPriceMode, stores: extras.stores, editStore: extras.editStore,
              recordQuote: extras.recordQuote, removeQuote: extras.removeQuote, setCurrency: extras.setCurrency, recalls: recalls.lines,
            } : undefined}
            prices={extras?.prices} readComplete={extras?.readComplete ?? true}
            onRetryPrices={extras?.retryPrices} onSetBudget={extras?.setBudget}
            onSetCurrency={extras?.setCurrency} onSetPriceMode={extras?.setPriceMode}
            onOpenStores={() => selectTab("stores")}
          />
        </div>

        <div hidden={tab !== "plan"} className="flex flex-col gap-4">
          <PlanTab
            period={period} lines={lines} pantry={pantry} today={today} draft={draft}
            onDraftChange={(next) => { onDraftChange?.(next); setDraft(next); setPreview(null); }}
            storeNotes={storeNotes} onStoreNotesChange={onStoreNotesChange}
            basket={basket} onBasketChange={(next) => { setBasket(next); setPreview(null); }}
            preview={preview} onPreview={() => void prepare()} onCancelPreview={() => setPreview(null)}
            onAccepted={() => {
              setPreview(null); listScroll.current = 0; setTab("list");
              feedback.notify({ tone: "success", message: "Plan accepted." });
              setAcceptedSerial((value) => value + 1);
            }}
            busy={busy} error={error} planNotice={planNotice} resultRef={resultRef}
            onAddItems={actions.addItems} recipeSearch={recipeSearch} buildSlot={buildSlot}
          />
        </div>

        <div ref={pantryRef} hidden={tab !== "pantry"} className="flex flex-col gap-4">
          <PantryTab
            pantry={pantry} removing={removing} pantryError={pantryError} recalls={recalls.pantry}
            onRemove={actions.removePantry ? (item) => void removePantry(item) : undefined}
            onUpdateGrams={actions.updatePantry} onReconfirm={actions.reconfirmPantry}
            onPantryPhoto={onPantryPhoto} lines={lines} windows={windowed ? purchaseWindows : []}
            prices={extras?.prices} currency={period?.currency ?? null} today={today}
          />
        </div>

        {tab === "stores" && (
          <StoresTab
            period={period} lines={lines} openLines={openLines} windows={windowed ? purchaseWindows : []}
            stores={extras?.stores ?? []} prices={extras?.prices ?? { status: "off", quotes: [] }}
            today={today} readComplete={extras?.readComplete ?? true}
            weekChecked={windowed ? weekChecked : undefined} onRetryPrices={extras?.retryPrices}
            onChooseStore={chooseStoreForOpenLines} onChangePriceMode={extras?.setPriceMode}
          />
        )}
      </div>
      <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    </div>
  );
}
