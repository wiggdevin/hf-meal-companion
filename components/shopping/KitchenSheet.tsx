"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import PantryPhotoCapture from "@/components/PantryPhotoCapture";
import Sheet from "@/components/Sheet";
import ShoppingFocusToggle from "@/components/ShoppingFocusToggle";
import PantryPanel from "@/components/shopping/PantryPanel";
import QuickAddBar from "@/components/shopping/QuickAddBar";
import { errMsg } from "@/components/shopping/shared";
import Notice from "@/components/ui/Notice";
import { formatLevelSummary } from "@/lib/shopping/pantry-levels";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { pantryNeedsReconfirm } from "@/lib/shopping/value";

export type KitchenSheetProps = {
  pantry: readonly PantryItem[]; today: string; recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>;
  /** The item a list row asked about: it gets the focus. */
  focusId?: string | null;
  /** Takes the typed words. It throws with what to say when a food did not save. */
  onAdd: (typed: string[]) => Promise<void>;
  onRemove: (item: PantryItem) => Promise<void>; onUpdateGrams: (item: PantryItem, grams: number | null) => Promise<PantryItem | void>;
  onReconfirm: (item: PantryItem) => Promise<void>; onPhoto: (items: PantryItem[]) => void; onClose: () => void;
};

/** The list on the page has no say here: a food on it can be at home too. */
const NOTHING: readonly ShoppingLine[] = [];

/** What is at home already. The photo step takes the place of the list, so no sheet opens on this one. */
export default function KitchenSheet({ pantry: known, today, recalls, focusId = null, onAdd, onRemove, onUpdateGrams, onReconfirm, onPhoto, onClose }: KitchenSheetProps) {
  const [snapping, setSnapping] = useState(false), [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(() => new Set()), [asking, setAsking] = useState<string | null>(null);
  // Of last week's shop the app cannot say what is left. It is a reason to look when the next list is made, and no stock to show here.
  const pantry = useMemo(() => known.filter((i) => !(i.bought && i.unsure)), [known]);
  const due = pantry.filter((i) => pantryNeedsReconfirm(i, today)), first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (focusId) { first.current?.scrollIntoView?.({ block: "center" }); first.current?.focus({ preventScroll: true }); } }, [focusId]);

  async function remove(item: PantryItem) {
    if (removing.has(item.id)) return;
    setRemoving((cur) => new Set(cur).add(item.id)); setError(null);
    try { await onRemove(item); } catch (c) { setError(errMsg(c, `${item.name} was not removed. Try again.`)); }
    finally { setRemoving((cur) => { const next = new Set(cur); next.delete(item.id); return next; }); }
  }
  async function confirm(item: PantryItem) {
    setAsking(item.id); setError(null); asked.current = item.id;
    try { await onReconfirm(item); } catch (c) { setError(errMsg(c, `${item.name} was not confirmed. Try again.`)); }
    finally { setAsking(null); }
  }
  // The pressed button is gone after the swap: the focus goes to what took its place.
  const body = useRef<HTMLDivElement>(null), was = useRef(snapping), asked = useRef<string | null>(null);
  // An answered question leaves too, or was switched off while it saved: on to the same one, else the next, else the sheet.
  useEffect(() => {
    const root = body.current, id = asked.current;
    if (asking !== null || !id || !root) return;
    asked.current = null;
    if (document.activeElement !== document.body) return;
    const left = [...root.querySelectorAll<HTMLElement>("[data-pantry-reconfirm]")];
    (left.find((el) => el.dataset.pantryReconfirm === id) ?? left[0] ?? root).focus({ preventScroll: true });
  }, [asking]);
  useEffect(() => { if (was.current !== snapping) { was.current = snapping; body.current?.focus({ preventScroll: true }); } }, [snapping]);
  if (snapping) return <Sheet title="Snap your kitchen" subtitle="Review every item and amount before anything is saved." onClose={onClose}>
    <div ref={body} role="group" aria-label="Snap your kitchen" tabIndex={-1} className="outline-none">
      <PantryPhotoCapture initialOpen onConfirmed={onPhoto} onClose={() => setSnapping(false)} /></div></Sheet>;
  return <Sheet title="Your kitchen" subtitle="What you buy comes in and what you eat goes out. The rest stays off your list." onClose={onClose}>
    <div ref={body} role="group" aria-label="Your kitchen" tabIndex={-1} className="flex flex-col gap-4 outline-none">
      {error && <Notice tone="error" title={error} />}
      {due.length > 0 && <section aria-label="Still have it?" className="flex flex-col gap-1">
        <h3 className="m-0 text-body font-semibold">Still have it?</h3>
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">{due.map((i) => (
          <li key={i.id} className="flex min-h-11 items-center justify-between gap-2">
            <span>{i.name}{i.unsure ? " · used up?" : i.confirmedGrams === null ? "" : ` · ${formatLevelSummary(i.confirmedGrams, null)}`}</span>
            <button type="button" ref={i.id === focusId ? first : undefined} className="tap min-h-11 rounded-full px-4 text-sm font-medium"
              data-pantry-reconfirm={i.id} disabled={asking !== null} aria-busy={asking === i.id || undefined}
              aria-label={`Yes, I still have ${i.name}`} onClick={() => void confirm(i)}>Yes</button></li>
        ))}</ul>
      </section>}
      <PantryPanel pantry={pantry} removing={removing} error={null} recalls={recalls} onRemove={(item) => void remove(item)}
        onUpdateGrams={onUpdateGrams} onSnapPantry={() => setSnapping(true)}>
        <QuickAddBar lines={NOTHING} onAdd={onAdd} label="What do you have?" placeholder="2 lb chicken, 12 eggs, rice" />
      </PantryPanel>
      <ShoppingFocusToggle />
    </div>
  </Sheet>;
}
