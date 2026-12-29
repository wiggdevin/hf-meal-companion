"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import { Check } from "lucide-react";
import Fold from "@/components/ui/Fold";
import Notice from "@/components/ui/Notice";
import { useActionFeedback } from "@/components/ui/ActionFeedback";
import { spring } from "@/lib/design/motion";
import { currentAccountOrNull } from "@/lib/device/account";
import { DAY_NUDGE_BODY, DAY_NUDGE_TITLE, dayCompletenessState, type DayCompletenessState } from "@/lib/day-completeness";
import { fetchDayNudge } from "@/lib/day-completeness-client";
import { saveDayComplete } from "@/lib/plan-day-mark";
import { getDay } from "@/lib/store";
import type { StoredDay } from "@/lib/types";

export const DAY_COMPLETE_HINT = "From your first mark on, only marked days teach your burn estimate.";
export const hasLoggedFood = (day: StoredDay | undefined) =>
  Object.values(day?.eaten ?? {}).some(Boolean) || (day?.extras?.length ?? 0) > 0;
export const showsDayComplete = (day: StoredDay | undefined, date: string, today: string) =>
  date <= today && (Boolean(day?.dayCompleteAt) || hasLoggedFood(day));
export const dayCompleteLabel = (date: string, today: string) =>
  date === today ? "I logged everything I ate today" : "I logged everything I ate that day";

/** Checkbox control declaring the day's food log complete (R3), with debounced completeness nudge. */
export default function DayCompleteControl({ date, today, readDay = getDay,
  save = saveDayComplete, checkNudge = fetchDayNudge, nudgeSettleMs = 500 }: {
  date: string; today: string; readDay?: (date: string) => StoredDay | undefined;
  save?: (date: string, complete: boolean) => Promise<StoredDay>;
  checkNudge?: (state: DayCompletenessState) => Promise<boolean>; nudgeSettleMs?: number;
}) {
  const feedback = useActionFeedback(), reduce = useReducedMotionConfig();
  const id = useId().replace(/:/g, ""), labelId = `${id}-label`, hintId = `${id}-hint`;
  const [intent, setIntent] = useState<{ date: string; complete: boolean } | null>(null);
  const [failedOn, setFailedOn] = useState<string | null>(null);
  const [verdict, setVerdict] = useState<{ key: string; nudge: boolean } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const day = readDay(date), complete = intent?.date === date ? intent.complete : Boolean(day?.dayCompleteAt);
  const visible = intent?.date === date || showsDayComplete(day, date, today), key = `day-complete:${date}`;
  const nudgeState = dayCompletenessState(day, date, today), nudgeKey = `${date}|${JSON.stringify(nudgeState)}`;
  const checkable = visible && !complete && hasLoggedFood(day);
  useEffect(() => {
    if (!checkable) return;
    let current = true;
    const timer = setTimeout(() => {
      void Promise.resolve().then(() => checkNudge(nudgeState)).catch(() => false)
        .then((nudge) => { if (current) setVerdict({ key: nudgeKey, nudge }); });
    }, nudgeSettleMs);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkable, nudgeKey, checkNudge, nudgeSettleMs]);
  const asked = asking === nudgeKey && verdict?.key === nudgeKey && verdict.nudge;
  const nudgeRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (asked) nudgeRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, [asked]);
  const control = feedback.controlPropsFor(key);
  // The notices below leave with their own buttons, so focus goes back to the checkbox first.
  const boxRef = useRef<HTMLButtonElement | null>(null), back = () => boxRef.current?.focus();

  async function toggle(skipNudge = false) {
    if (control.disabled) return;
    const next = !complete;
    if (next && !skipNudge && verdict?.key === nudgeKey && verdict.nudge) { setAsking(nudgeKey); return; }
    setAsking(null); const epoch = currentAccountOrNull()?.epoch;
    setIntent({ date, complete: next }); setFailedOn(null);
    const result = await feedback.run(() => save(date, next), {
      kind: "commit", key, failureMessage: next ? "The day was not marked." : "The mark was not cleared.",
      stale: () => currentAccountOrNull()?.epoch !== epoch,
    });
    setIntent(null); if (!result.ok) setFailedOn(date);
  }
  const failure = failedOn === date && feedback.notice?.tone === "error" ? feedback.notice : null;

  return <AnimatePresence initial={false}>{visible && <Fold key="day-complete" className="-mx-4 -my-3">
    <div className="flex flex-col gap-2 px-4 py-3">
      <button ref={boxRef} type="button" role="checkbox" aria-checked={complete} aria-labelledby={labelId} aria-describedby={hintId}
        onClick={() => void toggle()} aria-disabled={control.disabled || undefined} aria-busy={control["aria-busy"]}
        data-feedback-state={control["data-feedback-state"]}
        className={`tap flex min-h-11 w-full items-center gap-3 rounded-2xl px-1 py-2 text-left ${control.className}`}>
        <span aria-hidden="true" className="relative flex size-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-muted">
          <AnimatePresence initial={false}>{complete && <motion.span key="fill"
            className="absolute -inset-[1.5px] [background:var(--grad-ink)] text-on-primary flex items-center justify-center rounded-full"
            initial={{ opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.4 }} transition={spring("snappy", reduce)}>
            <Check size={16} strokeWidth={2.4} />
          </motion.span>}</AnimatePresence>
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span id={labelId} className="text-body font-semibold text-charcoal">{dayCompleteLabel(date, today)}</span>
          <span id={hintId} className="text-tiny font-normal text-graphite">{DAY_COMPLETE_HINT}</span>
        </span>
      </button>
      <AnimatePresence initial={false}>
        {asked && !complete && <Fold key="nudge"><div ref={nudgeRef}>
          <Notice tone="info" title={DAY_NUDGE_TITLE} onDismiss={() => { back(); setAsking(null); }}
            action={{ label: "Mark anyway", onClick: () => { back(); void toggle(true); } }}>{DAY_NUDGE_BODY}</Notice>
        </div></Fold>}
        {failure && <Fold key="failure">
          <Notice tone="error" title={failure.message} onDismiss={() => { back(); feedback.dismiss(); }}
            action={{ label: "Try again", onClick: () => { back(); void toggle(true); } }} />
        </Fold>}
      </AnimatePresence>
    </div>
  </Fold>}</AnimatePresence>;
}
