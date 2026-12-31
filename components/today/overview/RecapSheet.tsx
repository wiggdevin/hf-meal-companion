"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Sheet from "@/components/Sheet";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import Segmented, { tabId } from "@/components/ui/Segmented";
import { currentAccountOrNull } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { isMinorOn } from "@/lib/profile/rate-eligibility";
import { readStoredEligibility } from "@/lib/profile/stored-eligibility";
import { readDistanceUnit } from "@/lib/training/distance-unit";
import { ENOUGH_DAYS, RECAP_KINDS, hidesFigures, periodName, recapPeriods, recapView, type RecapPeriods, type RecapRead, type RecapSpan } from "@/lib/trends/recap";
import { isoShift } from "@/lib/trends/series";
import { readHealthWindow, readNightWindow, readWorkoutWindow } from "@/lib/trends/sources";
import type { Store } from "@/lib/types";

const CAPTION = "m-0 text-caption text-muted";
const LOST = { status: "unavailable" as const };
/** A read that fails or never answers must not keep back what the phone holds. */
const settled = <T,>(work: Promise<T>, lost: T) => withinBudget(work.catch(() => lost), "foods", lost);
const listed = (names: string[], word: "and" | "or") => names.join(", ").replace(/, ([^,]*)$/, ` ${word} $1`);

/** What the phone does not hold, for one period and the one before. A period that was read stays read while the sheet is open. */
function useRecapRead(periods: RecapPeriods, metric: boolean): { read: RecapRead | null; retry: () => void } {
  const [reads, setReads] = useState<Record<string, RecapRead>>({}), holds = useRef<ReturnType<typeof readStoredEligibility> | null>(null);
  const h = currentAccountOrNull(), key = `${h?.userId}|${h?.epoch}|${periods.now.from}|${periods.now.to}`, read = reads[key] ?? null;
  useEffect(() => {
    if (!h || read) return;
    let live = true;
    const { before, now, read: { from, to } } = periods;
    holds.current ??= readStoredEligibility();
    void Promise.all([
      settled(holds.current.then((e) => e && hidesFigures(e)), null), settled(readHealthWindow(h, from, to), LOST),
      settled(readNightWindow(h, isoShift(before.from, -1), isoShift(now.to, -1)), LOST), settled(readWorkoutWindow(h, before.from, now.to), LOST),
    ]).then(([hide, health, nights, workouts]) => {
      const distance = readDistanceUnit(h) ?? (metric ? "km" : "mi");
      if (hide === null) holds.current = null;
      if (live) setReads((held) => ({ ...held, [key]: { hide, health, nights, workouts, distance } }));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, read]);
  return { read, retry: () => setReads({}) };
}

/** The last full week or month added up, and the ones before it. Figures only: no praise, no advice, no guess. */
export default function RecapSheet({ store, today, onClose }: { store: Store; today: string; onClose: () => void }) {
  const [span, setSpan] = useState<RecapSpan>("week"), [back, setBack] = useState(0), panel = useId();
  const tab = `last-${span}` as const; // The card behind has the tabs "week" and "month", and a tab's id is made of its value.
  const periods = useMemo(() => recapPeriods(span, today, back), [span, today, back]);
  const { read, retry } = useRecapRead(periods, store.settings.weightUnit === "kg");
  const view = useMemo(() => read && recapView({ store, today, periods, read: isMinorOn(store.settings.birthYear, today) ? { ...read, hide: true } : read }), [read, store, today, periods]);
  const step = (label: string, by: 1 | -1, icon: React.ReactNode) =>
    <Button variant="ghost" shape="circle" aria-label={`${label} ${span}`} disabled={back + by < 0} onClick={() => setBack(back + by)}>{icon}</Button>;

  return <Sheet title="Recap" onClose={onClose}>
    <div className="flex flex-col gap-3">
      <Segmented label="Recap of" panel={panel} value={tab} onChange={(next) => { setSpan(next === "last-week" ? "week" : "month"); setBack(0); }}
        options={[{ value: "last-week", label: "Week" }, { value: "last-month", label: "Month" }]} />
      <div className="flex items-center justify-between gap-2">
        {step("Previous", 1, <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />)}
        <p className="m-0 text-center text-body font-semibold text-charcoal" aria-live="polite">{periodName(periods, today)}</p>
        {step("Next", -1, <ChevronRight size={20} strokeWidth={2} aria-hidden="true" />)}
      </div>
      <AutoHeight><div id={panel} role="tabpanel" aria-labelledby={tabId(tab)} className="flex flex-col gap-3">
        {!view ? <p role="status" className={CAPTION}>{`Adding up the ${span}…`}</p> : <>
          {view.lines.length > 0 && <dl className="m-0 flex flex-col divide-y divide-hairline">
            {view.lines.map(({ label, value, note, change }) => <div key={label} className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-0.5 py-2.5">
              <dt className="text-body text-charcoal">{label}</dt>
              <dd className="numeral m-0 text-right text-body font-semibold text-charcoal">{value}</dd>
              {note && <dd className="col-span-2 m-0 text-caption text-muted">{note}</dd>}
              {change && <dd className="col-span-2 m-0 text-caption text-graphite">{change}</dd>}
            </div>)}
          </dl>}
          {view.none.length > 0 && <p className={CAPTION}>
            {view.none.length === RECAP_KINDS ? `Nothing was recorded that ${span}.` : `No ${listed(view.none, "or")} recorded.`}</p>}
          {view.unread.length > 0 && <Notice tone="attention" action={{ label: "Try again", onClick: retry }}>
            {`${listed(view.unread, "and").replace(/^./, (c) => c.toUpperCase())} can't be read right now.`}</Notice>}
          {view.lines.length > 0 && <p className={CAPTION}>
            {`A change shows when both ${span}s have at least ${ENOUGH_DAYS[span]} days. A day with an unknown amount is left out of the averages.`}</p>}
        </>}
      </div></AutoHeight>
    </div>
  </Sheet>;
}
