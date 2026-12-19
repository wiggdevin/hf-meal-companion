"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import { AnimatePresence, motion, useIsPresent, useReducedMotionConfig } from "motion/react";
import CardFrame from "@/components/ui/CardFrame";
import Button from "@/components/ui/Button";
import { formatMacro } from "@/components/nutrition/spec";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";
import { formatTime } from "@/components/SlotCard";
import RuleMark from "@/components/ui/RuleMark";
import { nextMealKey, type NextMeal } from "@/lib/today/board";
import { ruleMarkReason } from "@/lib/rule-mark";
import type { OverviewControl, OverviewWhen } from "@/components/today/overview/types";
import type { SlotId } from "@/lib/types";
import styles from "@/components/today/overview/OverviewFace.module.css";

export const SETTLE_MS = 400;
export const clock = (time: string): string => formatTime(time).toUpperCase();
export function useSettledMeal(next: NextMeal | null): () => boolean {
  const key = nextMealKey(next), shown = useRef(key), changedAt = useRef<number | null>(null);
  useEffect(() => { if (key !== shown.current) { shown.current = key; changedAt.current = performance.now(); } }, [key]);
  return () => changedAt.current === null || performance.now() - changedAt.current >= SETTLE_MS;
}

const CheckIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
function Leaving({ children, className, ...props }: React.ComponentProps<typeof motion.div>) {
  const present = useIsPresent();
  return <motion.div className={className} inert={!present} aria-hidden={!present || undefined} {...props}>{children}</motion.div>;
}

/** Overview meals block: eaten progress segments and next meal card with quick mark-eaten check. */
export default function NextMealRow({ next, planned, eaten, when, onMarkEaten, markEatenControl, onOpenSlot }: {
  next: NextMeal | null; planned: number; eaten?: number; when: OverviewWhen;
  onMarkEaten?: (slot: NextMeal["slot"]) => void; markEatenControl?: (slot: NextMeal["slot"]) => OverviewControl;
  onOpenSlot?: (slot: SlotId) => void;
}) {
  const reduce = useReducedMotionConfig() ?? false, settled = useSettledMeal(next);
  const eyebrow = when === "today" ? "Next" : when === "past" ? "Still open" : "Coming up";
  const progress = eaten === undefined || planned <= 0 ? null : `${Math.min(eaten, planned)} of ${planned} ${planned === 1 ? "meal" : "meals"}`;
  const ctrl = next ? markEatenControl?.(next.slot) : undefined;
  const open = (slot: SlotId) => onOpenSlot ? onOpenSlot(slot)
    : document.querySelector<HTMLElement>(`[data-slot-card="${slot}"]`)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });

  return <CardFrame size="sm" as="section" aria-label="Meals">
    <div className={styles.mealsHead}>
      <span className={styles.overline}>{progress ?? "Meals"}</span>
      {eaten !== undefined && planned > 0 && <span className={styles.segments} aria-hidden="true">
        {Array.from({ length: Math.min(planned, 8) }, (_, i) => <span key={i} className={styles.segment} data-done={i < eaten || undefined} />)}
      </span>}
    </div>
    <AnimatePresence mode="popLayout" initial={false}>
      {next ? <Leaving key={next.slot} className={styles.next}
        initial={reduce ? false : { opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }}
        exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, x: -24, transition: FADES.quick }}
        transition={reduce ? INSTANT : SPRINGS.smooth}>
        <button type="button" className={`tap ${styles.nextOpen}`} onClick={() => open(next.slot)}
          aria-label={`${eyebrow}: ${next.name} at ${clock(next.time)}, ${formatMacro(next.kcal)} kcal. Open the meal`}>
          <span className={styles.thumb} aria-hidden="true">
            {next.image && <Image src={next.image} alt="" fill sizes="48px" className={styles.thumbPhoto} />}
          </span>
          <span className={styles.nextText} aria-hidden="true">
            <span className={styles.nextWhen}>{eyebrow} · {clock(next.time)}</span>
            <span className={styles.nextName}>{next.name}</span>
            <span className={styles.nextMeta}>
              <span className="kcal font-semibold">{formatMacro(next.kcal)}</span> kcal · {formatMacro(next.protein)} g protein
            </span>
            {next.mark && <span><RuleMark variant="tag" mark={next.mark} /></span>}
          </span>
        </button>
        {onMarkEaten && <Button variant="primary" shape="circle" {...ctrl} className={ctrl?.className}
          aria-label={next.mark ? `Review ${next.name} before you mark it eaten. ${ruleMarkReason(next.mark)}` : `Mark ${next.name} eaten`}
          onClick={() => { if (settled()) onMarkEaten(next.slot); }}><CheckIcon /></Button>}
      </Leaving> : <motion.div key="none" className={styles.next}
        initial={reduce ? false : { opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
        transition={reduce ? INSTANT : SPRINGS.smooth}>
        <span className={styles.doneMark} aria-hidden="true"><CheckIcon /></span>
        <span className={styles.nextMeta}>
          {planned > 0 ? "Every planned meal on this day is eaten." : "No meals are planned for this day."}
        </span>
      </motion.div>}
    </AnimatePresence>
  </CardFrame>;
}
