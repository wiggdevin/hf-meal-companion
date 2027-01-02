"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Share } from "lucide-react";
import QuickAddBar from "@/components/shopping/QuickAddBar";
import ShoppingRow from "@/components/ShoppingRow";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { formatUnknownError } from "@/lib/errors/user-message";
import { aisleLabel, aisleOf, groupByAisle, type Aisle } from "@/lib/foods/aisle";
import type { ShoppingLinePatch } from "@/lib/shopping/contracts";
import type { RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { ShoppingLine } from "@/lib/shopping/types";
import { rowVersion, type ShopRow } from "@/lib/shopping/week/rows";

const failCopy = (failed: ShoppingLine[], sing: string, plur: string) =>
  failed.length === 1 ? `${failed[0].name} ${sing}` : `${failed.length} items ${plur}`;

export type ShoppingListActions = {
  setChecked: (line: ShopRow, checked: boolean) => Promise<ShopRow | void>;
  /** Keeps what the person wants of a row whose last tick is still on its way, so that it is not lost when the app closes. */
  onQueued?: (line: ShopRow, checked: boolean) => void;
  removeLine: (line: ShoppingLine) => Promise<void>; removeLines?: (lines: ShoppingLine[]) => Promise<readonly ShoppingLine[]>;
  patchLine: (line: ShoppingLine, patch: ShoppingLinePatch) => Promise<void>;
  confirmPantry: (line: ShoppingLine, grams: number) => Promise<void>;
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
  title, lines, actions, empty, overrides, onMoveSection, recalls, onAddItems, pantryCheckAction, primaryCard = false, attention, arrival, focusSignal = 0, onShare, metric,
}: {
  title: string; lines: ShopRow[]; actions: ShoppingListActions; empty?: ReactNode; overrides?: ReadonlyMap<string, Aisle>;
  onMoveSection?: (line: ShoppingLine, section: Aisle | null) => Promise<void>;
  recalls?: ReadonlyMap<string, readonly RecallReportAlert[]>; onAddItems?: (names: string[]) => Promise<void>;
  pantryCheckAction?: (line: ShoppingLine) => (() => void) | undefined; primaryCard?: boolean; attention?: ReactNode;
  /** Shown at the top of the actionable list when the person arrives at a saved store. */
  arrival?: ReactNode;
  /** Incremented on arrival to bring the actionable list into view and move focus to it. */
  focusSignal?: number;
  /** Gets the rows as they stand on screen, ticks still on their way included. */
  onShare?: (lines: ShoppingLine[]) => void; metric?: boolean;
}) {
  const idPrefix = `aisle${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [ticks, setTicks] = useState<Record<string, { version: string; value: boolean; seq: number; hold?: boolean }>>({});
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [missed, setMissed] = useState<{ want: Record<string, boolean>; why: string }>({ want: {}, why: "" });
  const tickSeq = useRef(0), flights = useRef(new Map<string, Promise<void>>());
  const inFlight = useRef(new Map<string, { queued: boolean | null }>()), latest = useRef(new Map<string, ShopRow>());
  const rootRef = useRef<HTMLElement>(null), headingRef = useRef<HTMLHeadingElement>(null), leaving = useRef<{ from: string; to: string[] } | null>(null), tapped = useRef(false);
  const moved = useRef<{ id: string; to: Aisle } | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!focusSignal) return;
    rootRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    const firstOpen = rootRef.current?.querySelector<HTMLElement>('[role="checkbox"][aria-checked="false"]');
    (firstOpen ?? headingRef.current)?.focus({ preventScroll: true });
  }, [focusSignal]);
  // A row ticked or removed with the keyboard takes the focus with it: go on in the next row, else the one before, else where the row went.
  useLayoutEffect(() => {
    const root = rootRef.current, gap = leaving.current; leaving.current = null;
    if (!root || !gap || document.activeElement !== document.body) return;
    const rowOf = (id: string) => root.querySelector(`[data-line-id="${CSS.escape(id)}"]`), from = rowOf(gap.from);
    const next = gap.to.map(rowOf).find((el) => el && !el.closest("[inert]"));
    (next?.querySelector("button") ?? from?.closest(".disclosure")?.querySelector<HTMLElement>("[aria-controls]") ?? from?.querySelector("button")
      ?? root.querySelector<HTMLElement>(".disclosure [aria-controls]") ?? root.querySelector<HTMLElement>("button:not([disabled]), input"))?.focus({ preventScroll: true });
  });
  /** Called before rows leave: keeps the keyboard's place among the rows on screen, and says what happened. */
  const leave = (targets: readonly ShoppingLine[], what: string, gone = false) => {
    setSaid(`${targets.length === 1 ? targets[0].name : `${targets.length} items`}${what}`);
    const rows = [...rootRef.current?.querySelectorAll<HTMLElement>("[data-line-id]") ?? []].filter((el) => !el.closest("[inert]"));
    const here = rows.find((el) => el.contains(document.activeElement)), inCart = (el: Element) => Boolean(el.closest(".disclosure"));
    if (tapped.current || (!here && !(gone && rootRef.current?.contains(document.activeElement)))) return;
    const near = rows.filter((el) => !here || inCart(el) === inCart(here)), at = here ? near.indexOf(here) : near.length;
    const far = gone ? rows.filter((el) => !near.includes(el)).reverse() : [];
    leaving.current = { from: targets[0].id, to: [...near.slice(at + 1), ...near.slice(0, at).reverse(), ...far].map((el) => el.dataset.lineId!) };
  };
  useEffect(() => { latest.current = new Map(lines.map((l) => [l.id, l])); }, [lines]);

  const shown = lines.filter((l) => !gone.has(l.id));
  const isDone = (l: ShopRow) => { const t = ticks[l.id]; return t && (t.hold || t.version === rowVersion(l)) ? t.value : l.checked; };
  // Names each item whose tick failed, until it is tapped again, leaves the list or turns out as wanted after all.
  const unsaved = shown.filter((l) => missed.want[l.id] === !l.checked).map((l) => l.name).join(", ");
  const notice = error ?? (unsaved && `${unsaved} did not save. ${missed.why}`);
  const open = shown.filter((l) => !isDone(l)), done = shown.filter(isDone), clearable = done.filter((l) => l.origin === "manual");
  async function sendQueued(lineId: string, queued: boolean | null, base: ShopRow | undefined, sent: boolean): Promise<boolean> {
    if (queued === null || !base) return false;
    const nextSeq = ++tickSeq.current;
    setTicks((cur) => ({ ...cur, [lineId]: { version: rowVersion(base), value: queued, seq: nextSeq } }));
    if (queued !== sent) await send(base, queued, nextSeq);
    return true;
  }
  async function send(line: ShopRow, value: boolean, seq: number) {
    inFlight.current.set(line.id, { queued: null });
    let saved: ShopRow | void;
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
  async function toggle(line: ShopRow) {
    const next = !isDone(line), seq = ++tickSeq.current, pending = inFlight.current.get(line.id);
    leave([line], next ? ", in cart" : ", to buy");
    setError(null); setMissed(({ want: { [line.id]: _again, ...want }, why }) => ({ want, why }));
    setTicks((cur) => ({ ...cur, [line.id]: { version: rowVersion(line), value: next, seq, hold: !!pending } }));
    if (pending) { inFlight.current.set(line.id, { queued: next }); actions.onQueued?.(line, next); return; }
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
  // The row is built again in its new section, shut: the focus goes to the button that opens it.
  useLayoutEffect(() => {
    const root = rootRef.current, to = moved.current, line = to && lines.find((l) => l.id === to.id);
    if (!root || !to || !line || aisleFor(line) !== to.to) return;
    moved.current = null;
    if (document.activeElement === document.body) [...root.querySelectorAll<HTMLElement>("[data-line-id]")]
      .find((el) => el.dataset.lineId === to.id)?.querySelector<HTMLElement>("[aria-controls]")?.focus({ preventScroll: true });
  });
  async function move(line: ShoppingLine, section: Aisle) {
    setError(null); moved.current = { id: line.id, to: section };
    try {
      await onMoveSection!(line, section === aisleOfLine(line) ? null : section);
      setSaid(`${line.name}, moved to ${aisleLabel(section)}`);
    }
    catch (cause) { moved.current = null; setError(formatUnknownError(cause, { subject: "Shopping", fallback: `${line.name} did not move. Try again.` })); }
  }
  const row = (line: ShopRow) => <ShoppingRow key={line.id} line={line} metric={metric} checked={isDone(line)} onToggle={() => void toggle(line)}
    onRemove={line.origin === "manual" ? () => void remove([line]) : undefined} onPatch={actions.patchLine}
    onConfirmPantry={actions.confirmPantry} pantryGrams={actions.pantryGrams?.(line)} onCheckPantry={pantryCheckAction?.(line)}
    recalls={recalls?.get(line.id)} section={onMoveSection ? { current: aisleFor(line), onMove: (s) => void move(line, s) } : undefined} />;

  return <section ref={rootRef} className="shell jados-cart" aria-label="Shopping list" data-primary-card={primaryCard ? "list" : undefined}
    // The focus moves on to the next row, but not after a tap or a click, and a held Enter must not tick that one too.
    onClickCapture={(e) => { tapped.current = e.detail > 0; }}
    onKeyDown={(e) => { if (e.repeat && e.key === "Enter" && e.target instanceof HTMLButtonElement) e.preventDefault(); }}><div className="surface flex flex-col gap-3 p-4">
    <p aria-live="polite" className="sr-only">{said}</p>
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 ref={headingRef} tabIndex={-1} className="m-0 text-title font-semibold outline-none">Your list</h2>
        <p className="m-0 truncate text-tiny text-muted">{title}</p>
      </div>
      {onShare && shown.length > 0 && <button type="button" aria-label="Share this list"
        onClick={() => onShare(shown.map((l) => ({ ...l, checked: isDone(l) })))}
        className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-charcoal"><Share size={18} aria-hidden="true" /></button>}
    </div>
    {arrival}
    {attention}
    {notice && <Notice tone="error" title={notice} />}
    {shown.length === 0 ? empty : <>
      {groupByAisle(open, aisleFor).map((g) => <section key={g.aisle} id={`${idPrefix}-${g.aisle}`} aria-label={g.label} className="flex flex-col">
        <h3 className="m-0 pb-1 text-overline uppercase text-muted">{g.label}</h3>
        <ul className="m-0 flex list-none flex-col p-0">{g.items.map(row)}</ul>
      </section>)}
      {open.length === 0 && <Notice tone="success" title="Everything is in the cart." />}
      {done.length > 0 && <Disclosure variant="row" title="In cart" count={done.length}>
        <ul className="m-0 flex list-none flex-col p-0">{done.map(row)}</ul>
        {clearable.length > 0 && <Button variant="quiet" className="mt-2 self-start" onClick={() => void remove(clearable)}>
          Clear {clearable.length} bought item{clearable.length === 1 ? "" : "s"}
        </Button>}
      </Disclosure>}
    </>}
    {onAddItems && <QuickAddBar lines={shown} onAdd={onAddItems}
      onPick={(l) => (recalls?.has(l.id) || isDone(l) ? undefined : () => void toggle(l))}
      isChecked={isDone} onUncheck={(l) => void toggle(l)} />}
  </div></section>;
}
