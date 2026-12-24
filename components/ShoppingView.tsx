"use client";

import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Basket from "@/components/jados/Basket";
import { runBatch } from "@/components/ShoppingList";
import type { ShoppingPreviewData } from "@/components/ShoppingPreview";
import ListTab from "@/components/shopping/tabs/ListTab";
import PantryTab from "@/components/shopping/tabs/PantryTab";
import PlanTab from "@/components/shopping/tabs/PlanTab";
import { useRecallAlerts } from "@/components/shopping/useRecallAlerts";
import type { ShoppingExtras, ShoppingViewActions, ShoppingViewProps, ShopTab } from "@/components/shopping/view-types";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Segmented, { tabId } from "@/components/ui/Segmented";
import { formatUnknownError } from "@/lib/errors/user-message";
import { identityKey } from "@/lib/shopping/aggregate";
import type { ShoppingDraft, ShoppingPreviewInput } from "@/lib/shopping/contracts";
import { currentWindowChecked, localToday, shoppingRange } from "@/lib/shopping/labels";
import type { IngredientIdentity, PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { pantryNeedsReconfirm } from "@/lib/shopping/value";

export type { ShoppingExtras, ShoppingPreviewInput, ShoppingViewActions, ShopTab };
const StoresTab = dynamic(() => import("@/components/shopping/tabs/StoresTab"), {
  ssr: false, loading: () => <p role="status" className="ground-muted m-0 text-sm">Loading stores…</p>,
});
const SHOP_TABS: { value: ShopTab; label: string }[] = [
  { value: "list", label: "List" }, { value: "plan", label: "Plan" }, { value: "pantry", label: "Pantry" }, { value: "stores", label: "Stores" },
];
const PANEL_ID = "panel-shopping";
const daysBetween = (s: string, e: string) => Math.round((new Date(`${e}T12:00:00Z`).getTime() - new Date(`${s}T12:00:00Z`).getTime()) / 86400000);
const reveal = (el: HTMLElement | null) => { el?.scrollIntoView?.({ block: "start", behavior: "smooth" }); el?.focus({ preventScroll: true }); };
const identitiesOf = (lines: ShoppingLine[]) => lines.flatMap((l) => (l.identity ? [l.identity] : []));

export default function ShoppingView({
  period, lines, pantry = [], initialDraft, actions, purchaseWindows = [], invalidateRevision = 0,
  onDraftChange, storeNotes = "", onStoreNotesChange, switcher, emptyList, planNotice, heading = true,
  buildSlot, onPantryPhoto, extras, recipeSearch,
}: ShoppingViewProps) {
  const [draft, setDraft] = useState(initialDraft);
  const ext = { title: initialDraft.title, currency: initialDraft.currency, budgetAmount: initialDraft.budgetAmount,
    priceMode: initialDraft.priceMode };
  const [seenExt, setSeenExt] = useState(ext);
  if (seenExt.title !== ext.title || seenExt.currency !== ext.currency || seenExt.budgetAmount !== ext.budgetAmount
    || seenExt.priceMode !== ext.priceMode) {
    setSeenExt(ext); setDraft((cur) => ({ ...cur, ...ext }));
  }
  const [tab, setTab] = useState<ShopTab>("list"), [busy, setBusy] = useState(false);
  const [prepared, setPrepared] = useState<{ revision: number; draft: ShoppingDraft; basket: IngredientIdentity[]; data: ShoppingPreviewData } | null>(null);
  const [error, setError] = useState<string | null>(null), [pantryError, setPantryError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Set<string>>(() => new Set());
  const [serials, setSerials] = useState({ pantryFocus: 0, reveal: 0, accepted: 0 });
  const [basket, setBasket] = useState<IngredientIdentity[]>(() => identitiesOf(lines));
  const listScroll = useRef(0), resultRef = useRef<HTMLDivElement>(null), topRef = useRef<HTMLDivElement>(null);
  const pantryRef = useRef<HTMLDivElement>(null), pantryFocusId = useRef<string | null>(null);
  const basketSource = useRef({ periodId: period?.id ?? null, planRevision: period?.planRevision ?? null,
    lineIds: new Set(lines.filter((l) => l.identity).map((l) => l.id)) });
  const feedback = useActionFeedback(), recalls = useRecallAlerts(period?.id ?? null, lines, pantry, String(period?.planRevision ?? ""));
  // A preview counts only for the settings and ingredients it was asked for, also when they change while it loads.
  const preview = prepared?.revision === invalidateRevision && prepared.draft === draft && prepared.basket === basket ? prepared.data : null;
  const setPreview = (next: ShoppingPreviewData | null) => setPrepared(next ? { revision: invalidateRevision, draft, basket, data: next } : null);
  const selectTab = (next: ShopTab) => { if (tab === "list" && next !== "list") listScroll.current = window.scrollY; setTab(next); };
  const after = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    const r = await fn(...args); setPreview(null); return r;
  };
  useLayoutEffect(() => {
    if (tab !== "list" || listScroll.current <= 0) return;
    window.scrollTo({ top: listScroll.current, behavior: "instant" }); listScroll.current = 0;
  }, [tab]);
  useEffect(() => {
    const id = pantryFocusId.current; if (tab !== "pantry" || !id || !pantryRef.current) return;
    pantryFocusId.current = null;
    reveal([...pantryRef.current.querySelectorAll<HTMLElement>("[data-pantry-reconfirm]")].find((el) => el.dataset.pantryReconfirm === id) ?? pantryRef.current);
  }, [tab, serials.pantryFocus]);
  // Nothing to show when the plan changed while its preview loaded: leave the person in the field they are typing in.
  useEffect(() => { if (serials.reveal && resultRef.current?.childElementCount) reveal(resultRef.current); }, [serials.reveal]);
  useEffect(() => {
    if (!serials.accepted || !topRef.current) return;
    const top = topRef.current;
    reveal([...(top.parentElement?.querySelectorAll<HTMLElement>("[data-tone=error]") ?? [])].find((el) => !top.contains(el)) ?? top);
  }, [serials.accepted]);
  useEffect(() => {
    const cur = basketSource.current, lineIds = new Set(lines.filter((l) => l.identity).map((l) => l.id));
    const replanned = cur.periodId !== (period?.id ?? null) || cur.planRevision !== (period?.planRevision ?? null) || [...lineIds].some((id) => !cur.lineIds.has(id));
    basketSource.current = { periodId: period?.id ?? null, planRevision: period?.planRevision ?? null, lineIds };
    if (replanned) { setBasket(identitiesOf(lines)); setPrepared(null); }
  }, [period?.id, period?.planRevision, lines]);

  const selectedKeys = new Set(basket.map(identityKey)), monthly = period !== null && daysBetween(period.startDate, period.endDate) >= 27;
  const windowed = monthly && purchaseWindows.length > 0, today = localToday();
  const weekChecked = (l: ShoppingLine) => currentWindowChecked(l.id, purchaseWindows, today);
  const openLines = lines.filter((l) => !(windowed && l.origin === "plan" ? (weekChecked(l) ?? l.checked) : l.checked));
  async function prepare() {
    setPreview(null); setBusy(true); setError(null);
    try { setPreview(await actions.preview({ draft, basket })); }
    catch (cause) { setError(formatUnknownError(cause, { subject: "Shopping", fallback: "Shopping could not update. Try again." })); }
    finally { setBusy(false); setSerials((s) => ({ ...s, reveal: s.reveal + 1 })); }
  }
  async function removePantry(item: PantryItem) {
    if (!actions.removePantry || removing.has(item.id)) return;
    setRemoving((cur) => new Set(cur).add(item.id)); setPantryError(null);
    try { await actions.removePantry(item); }
    catch (cause) { setPantryError(formatUnknownError(cause, { subject: "Shopping", fallback: `${item.name} was not removed. Try again.` })); }
    finally { setRemoving((cur) => { const next = new Set(cur); next.delete(item.id); return next; }); }
  }
  const pantryCheckAction = (line: ShoppingLine) => {
    if (!actions.reconfirmPantry || !line.identity) return undefined;
    const key = identityKey(line.identity), match = pantry.find((i) => identityKey(i.identity) === key && pantryNeedsReconfirm(i, today));
    return match ? () => { pantryFocusId.current = match.id; setSerials((s) => ({ ...s, pantryFocus: s.pantryFocus + 1 })); selectTab("pantry"); } : undefined;
  };
  async function chooseStoreForOpenLines(placeId: string) {
    const targets = openLines.filter((l) => l.storePlaceId !== placeId);
    if (!targets.length) return;
    const failed = await runBatch(targets, actions.setStoreForLines && ((list) => actions.setStoreForLines!(list, placeId)),
      (l) => actions.patchLine(l, { storePlaceId: placeId }));
    setPreview(null);
    if (failed.length) throw new Error(`${failed.length} items could not be moved to that store. Try again.`);
  }
  return (
    <div ref={topRef} className="jados-shopping flex flex-col gap-4" aria-label="Shopping">
      {heading && <h1 className="m-0 text-title font-semibold">Shopping</h1>}
      <Basket pantry={pantry} lines={lines} add={async (names) => { await actions.addItems(names); setPreview(null); selectTab("list"); }} />
      {switcher}
      <Segmented label="Shopping" options={SHOP_TABS} value={tab} onChange={selectTab} panel={PANEL_ID} />
      <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(tab)} className="flex flex-col gap-4">
        <div hidden={tab !== "list"} className="flex flex-col gap-4">
          <ListTab title={period ? shoppingRange(period.startDate, period.endDate) : "This week"} period={period} lines={lines}
            purchaseWindows={purchaseWindows} today={today} monthly={monthly} windowed={windowed} weekChecked={weekChecked}
            recalls={recalls.lines} emptyList={emptyList} attention={planNotice} overrides={extras?.overrides}
            onMoveSection={extras ? (l, s) => extras.moveSection(l.name, s) : undefined}
            onAddItems={after(actions.addItems)} onRemoveLine={after(actions.removeLine)} pantryCheckAction={pantryCheckAction}
            selectedKeys={(l) => (l.identity ? selectedKeys.has(identityKey(l.identity)) : false)}
            onSelectedChange={(l, selected) => {
              if (!l.identity) return;
              const key = identityKey(l.identity);
              setBasket((cur) => (selected ? [...cur.filter((i) => identityKey(i) !== key), l.identity!] : cur.filter((i) => identityKey(i) !== key)));
              setPreview(null);
            }}
            listActions={{
              setChecked: (l, checked) => actions.patchLine(l, { checked }),
              removeLine: after(actions.removeLine), removeLines: actions.removeLines ? after(actions.removeLines) : undefined,
              patchLine: async (l, patch) => { await actions.patchLine(l, patch); setPreview(null); }, setStoreForLines: actions.setStoreForLines ? after(actions.setStoreForLines) : undefined,
              confirmPantry: after(actions.confirmPantry),
              pantryGrams: (l) => (l.identity ? pantry.find((i) => identityKey(i.identity) === identityKey(l.identity!))?.confirmedGrams ?? null : null),
            }}
            patchWindow={actions.patchWindow}
            shop={extras ? {
              windows: windowed ? purchaseWindows : [], patchWindow: actions.patchWindow, today, prices: extras.prices,
              period, readComplete: extras.readComplete, retryPrices: extras.retryPrices, setPriceMode: extras.setPriceMode,
              stores: extras.stores, editStore: extras.editStore, recordQuote: extras.recordQuote, removeQuote: extras.removeQuote,
              setCurrency: extras.setCurrency, recalls: recalls.lines,
            } : undefined}
            prices={extras?.prices} readComplete={extras?.readComplete ?? true} onRetryPrices={extras?.retryPrices}
            onSetBudget={extras?.setBudget} onSetCurrency={extras?.setCurrency} onSetPriceMode={extras?.setPriceMode}
            onOpenStores={() => selectTab("stores")} />
        </div>
        <div hidden={tab !== "plan"} className="flex flex-col gap-4">
          <PlanTab period={period} lines={lines} pantry={pantry} today={today} draft={draft}
            onDraftChange={(next) => { onDraftChange?.(next); setDraft(next); setPreview(null); }}
            storeNotes={storeNotes} onStoreNotesChange={onStoreNotesChange}
            basket={basket} onBasketChange={(next) => { setBasket(next); setPreview(null); }}
            preview={preview} onPreview={() => void prepare()} onCancelPreview={() => setPreview(null)}
            onAccepted={() => { setPreview(null); listScroll.current = 0; setTab("list"); feedback.notify({ tone: "success", message: "Plan accepted." }); setSerials((s) => ({ ...s, accepted: s.accepted + 1 })); }}
            busy={busy} error={error} planNotice={planNotice} resultRef={resultRef} onAddItems={actions.addItems} recipeSearch={recipeSearch} buildSlot={buildSlot} />
        </div>
        <div ref={pantryRef} hidden={tab !== "pantry"} className="flex flex-col gap-4">
          <PantryTab pantry={pantry} removing={removing} pantryError={pantryError} recalls={recalls.pantry}
            onRemove={actions.removePantry ? (item) => void removePantry(item) : undefined}
            onUpdateGrams={actions.updatePantry} onReconfirm={actions.reconfirmPantry} onPantryPhoto={onPantryPhoto}
            lines={lines} windows={windowed ? purchaseWindows : []} prices={extras?.prices} currency={period?.currency ?? null} today={today} />
        </div>
        {tab === "stores" && <StoresTab period={period} lines={lines} openLines={openLines} windows={windowed ? purchaseWindows : []}
          stores={extras?.stores ?? []} prices={extras?.prices ?? { status: "off", quotes: [] }} today={today}
          readComplete={extras?.readComplete ?? true} weekChecked={windowed ? weekChecked : undefined}
          onRetryPrices={extras?.retryPrices} onChooseStore={chooseStoreForOpenLines} onChangePriceMode={extras?.setPriceMode} />}
      </div>
      <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    </div>
  );
}
