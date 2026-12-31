"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { errMsg } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { AccountChanged, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { RECIPE_SELECTIONS_EVENT, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { addManualShoppingLine, createShoppingPeriod, deleteShoppingLine, getShoppingPeriod, patchShoppingLine, shoppingGone } from "@/lib/shopping-client";
import { SHOPPING_CHANGED, shoppingChanged } from "@/lib/shopping/changed";
import { shoppingFocusActive } from "@/lib/shopping/focus";
import { heldShoppingFocus, refreshShoppingFocus } from "@/lib/shopping/focus-client";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { followWeek, isChanged, rememberWeek, rowsUntil } from "@/lib/shopping/week/follow";
import type { PlannedPart } from "@/lib/shopping/week/foods";
import { readWeek, stampNow, WEEK_DAYS_MAX, type WeekKnown } from "@/lib/shopping/week/load";
import { keepWeek, keptWeek, phoneStamp, type KeptWeek } from "@/lib/shopping/week/memory";
import { newSaveJob, saveRunning, saveWeek, trackSave } from "@/lib/shopping/week/save";
import { loadStore } from "@/lib/store";

const PORTS = { read: readWeek, stamp: stampNow, period: getShoppingPeriod, add: addManualShoppingLine, patch: patchShoppingLine, remove: deleteShoppingLine };
export type WeekChangesProps = {
  account: AccountHandle; period: ShoppingPeriod; lines: readonly ShoppingLine[]; today: string; storePlaceId: string | null;
  /** True while there is something to answer. Then this stands in the place of the week's card. */
  onShown: (shown: boolean) => void; onDone: (said: string) => void; ports?: typeof PORTS;
};
type Read = { known: WeekKnown; parts: PlannedPart[]; stamp: string };
const ROWS_MAX = 5, AT_ONCE = 5, DAY_MS = 86_400_000;
const daysUntil = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;

/** The meals of this week are other ones than when the list was made: says what that changes, and puts it right with one tap. */
export default function WeekChanges({ account, period, lines, today, storePlaceId, onShown, onDone, ports = PORTS }: WeekChangesProps) {
  const [memory, setMemory] = useState(() => keptWeek(account, period.id)), [week, setWeek] = useState<Read | null>(null), [turn, setTurn] = useState({ n: 0, anyway: false });
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const ids = useRef(new Map<string, string>()), mounted = useRef(true), seen = useRef(memory?.stamp), looked = useRef(""), held = useRef(memory);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const until = memory?.until ?? rowsUntil(lines), days = until ? Math.min(WEEK_DAYS_MAX, daysUntil(today, until)) : 0;
  useEffect(() => {
    if (days < 1) return;
    let live = true;
    const look = async () => {
      looked.current = phoneStamp(loadStore(), today);
      if (!turn.anyway && await ports.stamp(account, today) === seen.current) return;
      await refreshShoppingFocus(account);
      // "Use what I shop for" makes the meals follow the list. Then the list does not follow the meals. Without an answer nobody knows which.
      const focus = heldShoppingFocus(account.userId);
      if (!focus || shoppingFocusActive(focus.until, new Date())) return;
      const known = await ports.read(account, today), parts = await known.parts(days);
      if (!live || !known.sure || !parts.length) return;
      seen.current = known.stamp(); setWeek({ known, parts, stamp: seen.current });
    };
    // When the meals or the food rules cannot be read there is nothing to say: the list stays as it is.
    look().catch(() => undefined);
    return () => { live = false; };
  }, [account, days, ports, today, turn]);
  useEffect(() => {
    const again = () => setTurn(({ n }) => ({ n: n + 1, anyway: false }));
    const back = () => { if (document.visibilityState === "visible") again(); }, synced = () => { if (phoneStamp(loadStore(), today) !== looked.current) again(); };
    // The chat can have put foods for other days on this list, and kept their meals.
    const told = () => {
      const kept = keptWeek(account, period.id);
      if (kept && JSON.stringify(kept) !== JSON.stringify(held.current)) { seen.current = kept.stamp; setMemory(kept); again(); }
    };
    const on: [EventTarget, string, () => void][] = [[document, "visibilitychange", back], [window, SYNCED_EVENT, synced], [window, RECIPE_SELECTIONS_EVENT, again], [window, SHOPPING_CHANGED, told]];
    for (const [from, name, hear] of on) from.addEventListener(name, hear);
    return () => { for (const [from, name, hear] of on) from.removeEventListener(name, hear); };
  }, [account, period.id, today]);

  const people = memory?.people ?? period.people;
  const changesOf = (from: Read, rows: readonly ShoppingLine[], kept: KeptWeek | null) => followWeek({ parts: from.parts, avoid: from.known.avoid, pantry: from.known.pantry,
    metric: from.known.metric, rows, memory: kept, eaten: from.known.eaten, people, today });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- changesOf reads what is listed here
  const changes = useMemo(() => (week ? changesOf(week, lines, memory) : null), [lines, memory, people, today, week]);
  const shown = changes !== null && (busy || isChanged(changes));
  const tell = useRef(onShown);
  useLayoutEffect(() => { tell.current = onShown; held.current = memory; });
  useLayoutEffect(() => { tell.current(shown); return () => tell.current(false); }, [shown]);
  /** What the meals ask for now, as what the list is right for. */
  const asNow = (from: Read): KeptWeek => ({ ...rememberWeek(from.parts, people, addDays(today, days - 1), memory), periodId: period.id, stamp: from.stamp });
  // Nothing to ask: the same meals are no reason to plan the week again. While rows wait for a little more or less, what they stand on stays too, so that many little ones count as a lot.
  useEffect(() => {
    if (!week || !changes || busy || isChanged(changes)) return;
    if (memory && changes.change.length) { keepWeek(account, { ...memory, stamp: week.stamp }); return; }
    const kept = asNow(week);
    keepWeek(account, kept);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- what the person takes off from here on was asked for by meals that are known now
    if (JSON.stringify(kept) !== JSON.stringify(memory)) setMemory(kept);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asNow reads what is listed here
  }, [account, busy, changes, memory, week]);
  if (!shown || !week || !changes) return null;

  /** The list is right as it is now, for the meals of this moment. */
  const settle = (said: string) => {
    const kept = asNow(week);
    keepWeek(account, kept); setMemory(kept); setProblem(null); onDone(said);
  };
  async function write(from: Read): Promise<void> {
    // Another phone can have done some of it, or all.
    const [fine, fresh] = await Promise.all([from.known.holds(), ports.period(period.id, account)]);
    if (fresh.readComplete === false) throw new Error("Your list did not load. Try again.");
    const { add, change, off } = changesOf(from, fresh.lines, memory);
    // Between the read and the tap a food can have gone on Avoid, here or on another device.
    if (!fine || [...add, ...change.flatMap((c) => (c.by === "More" ? [c.row] : []))].some((f) => nameOnAvoid(account, f.name))) {
      if (mounted.current) { setTurn(({ n }) => ({ n: n + 1, anyway: true })); setProblem("Your food rules changed just now. Look at the changes again."); }
      return;
    }
    assertCurrent(account);
    const rows = [...change.map(({ row, note, sources }) => () => ports.patch(row, { note, sources }, account)),
      ...off.map((row) => () => ports.remove(row, account).catch((cause) => { if (!shoppingGone(cause)) throw cause; }))];
    let missed = 0;
    const work = async () => { for (let next = rows.shift(); next; next = rows.shift()) try { await next(); } catch (cause) { if (cause instanceof AccountChanged) throw cause; missed += 1; } };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    // The same food for the same meals goes with the same id, so an answer that got lost does not put it there twice.
    const { failed } = await saveWeek({ account, job: { ...newSaveJob(period.id), ids: ids.current }, draft: null, picks: add, storePlaceId, ports: { create: createShoppingPeriod, add: ports.add } });
    if (!mounted.current) return;
    missed += failed.length;
    // What did change is on the list, and is not offered again: the page reads it, and only the rest stays here.
    if (missed) setProblem(`${missed} ${missed === 1 ? "food" : "foods"} did not change. Try again.`);
    else settle("Your list fits your meals again.");
  }
  const update = async () => {
    if (busy) return;
    setBusy(true); setProblem(null);
    try { await trackSave(account.userId, write(week)); } catch (cause) { if (mounted.current) setProblem(errMsg(cause, "That did not save. Try again.")); }
    // The page does not read the list while a save runs.
    await saveRunning(account.userId);
    shoppingChanged();
    if (mounted.current) setBusy(false);
  };
  const says = [...changes.add.map((f) => ["Add", f.name, f.note] as const), ...changes.off.map((r) => ["Drop", r.name, null] as const),
    ...changes.change.flatMap((c) => (c.by ? [[c.by, c.row.name, c.note] as const] : []))];
  return <section className="week-card" data-primary-card="week" aria-label="Your meals changed" aria-busy={busy || undefined}>
    <h2>Your meals changed</h2>
    <ul className="week-changes">{says.slice(0, ROWS_MAX).map(([what, name, note]) => <li key={`${what} ${name}`}><b>{what}</b><span>{name}{note && <small>{note}</small>}</span></li>)}</ul>
    {says.length > ROWS_MAX && <p>and {says.length - ROWS_MAX} more</p>}
    {changes.check.length > 0 && <p>Not checked against your food rules, so not on the list: {changes.check.join(", ")}.</p>}
    {problem && <Notice tone="error" title={problem} />}
    {(says.length > 0 || busy) && <Button variant="primary" size="lg" block status={busy ? "pending" : "idle"} onClick={() => void update()}>Update my list</Button>}
    <button type="button" className="week-quiet tap" disabled={busy} onClick={() => settle("Your list stays as it is.")}>{says.length > 0 ? "Keep my list" : "OK"}</button>
  </section>;
}
