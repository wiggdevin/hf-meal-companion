"use client";

import ReasonChips from "@/components/meals/ReasonChips";
import Button from "@/components/ui/Button";
import MealTimeline from "./MealTimeline";
import styles from "./MealTimeline.module.css";
import dark from "./AfterDarkCards.module.css";
import { useMealReschedule } from "./useMealReschedule";
import { isValidElement, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion, useReducedMotionConfig } from "motion/react";
import { MealEatenButton } from "@/components/ui/MealNutritionDivider";
import { MealPanel } from "@/components/jados/MealPanel";
import MealFavoriteHeart, { type MealFavorite } from "@/components/MealFavoriteHeart";
import { ASSISTANT_NAME } from "@/lib/brand";
import AutoHeight from "@/components/ui/AutoHeight";
import Fold from "@/components/ui/Fold";
import { INSTANT, MORPH, SWAP } from "@/lib/design/motion";
import { springScrollIntoView } from "@/lib/dom/spring-scroll";
import type { ResolvedSlot, FoodComponent } from "@/lib/types";
import type { Food } from "@/lib/foods";
import MealCardActions, { SWIPE_SETTLE } from "./MealCardActions";
import { useIngredientDraft, useMealDetail, type DayTotals } from "./SlotCardDetail";
import { feedbackStateProps, type ActionFeedbackPhase } from "@/components/ui/ActionFeedback";
import { InsetSheetHost } from "@/components/Sheet";
import { SlotRuleMarkLine } from "@/components/SlotRuleMarks";
import Notice from "@/components/ui/Notice";
import MealDayNote from "@/components/today/MealDayNote";

const ENTRANCE_EASE = [0.2, 0.8, 0.2, 1] as const;
const boxHeight = (el: Element | null | undefined) => (el instanceof HTMLElement ? el.offsetHeight : 0);
export const FOLD_SECONDS = 0.24;
export const ALERT_PILL = "bg-alert text-charcoal";
/** compact: coffee / hot chocolate render as one line. */
export type SlotVariant = "focus" | "standard" | "compact";

function attachShrink(group: HTMLElement): number {
  let shrink = 0;
  const hero = group.querySelector("[data-meal-header]")?.parentElement;
  if (hero?.parentElement) shrink += boxHeight(hero.parentElement) - boxHeight(hero);
  const divider = group.querySelector<HTMLElement>("[data-after-dark-nutrition]");
  if (divider) shrink += [...divider.children].reduce((sum, child) => sum + boxHeight(child), 0);
  const tray = group.querySelector<HTMLElement>("[data-card-tray]");
  if (tray) {
    const s = getComputedStyle(tray);
    shrink += (parseFloat(s.marginTop) || 0) + (parseFloat(s.getPropertyValue("--tray-overlap")) || 0);
  }
  return shrink;
}

function useCardAttachScroll(group: RefObject<HTMLElement | null>, attached: boolean, reduce: boolean) {
  const was = useRef(attached);
  useLayoutEffect(() => {
    const opened = attached && !was.current;
    was.current = attached;
    const el = group.current;
    if (!opened || !el) return;
    return springScrollIntoView(el, reduce, attachShrink(el));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attached, group]);
}

function TrayFace({ children, className }: { children: ReactNode; className?: string }) {
  const reduce = useReducedMotionConfig() ?? false;
  const present = useIsPresent();
  return <motion.div inert={!present} aria-hidden={present ? undefined : true} className={className}
    initial={reduce ? false : SWAP.hidden} animate={{ ...SWAP.shown, transitionEnd: { filter: "none" } }}
    exit={{ ...SWAP.hidden, transition: reduce ? INSTANT : MORPH.contentOut }} transition={reduce ? INSTANT : MORPH.contentIn}>
    {children}
  </motion.div>;
}

const EmptyCardFlow = ({ open, children }: { open: boolean; children: ReactNode }) => (
  <AutoHeight spring="gentle"><AnimatePresence mode="wait" initial={false}>{open && children}</AnimatePresence></AutoHeight>
);

export function SlotCardEnter({ index, children }: { index: number; children: ReactNode }) {
  const reduceMotion = useReducedMotion();
  if (reduceMotion) return <>{children}</>;
  return (
    <motion.div className="relative has-[[data-rescheduling=true]]:z-20"
      initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.6, ease: ENTRANCE_EASE, delay: index * 0.12 }}>
      {children}
    </motion.div>
  );
}

export function formatTime(time: string): string {
  const [h, m] = time.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}`;
}

export const slotStatus = (slot: Pick<ResolvedSlot, "label" | "eaten">, focusLabel?: "Now" | "Next") =>
  slot.eaten ? "Eaten" : (focusLabel ?? slot.label);

function MealSlotPill({ slot, time, focusLabel }: { slot: Pick<ResolvedSlot, "slot" | "label" | "eaten">; time: string; focusLabel?: "Now" | "Next" }) {
  const formatted = formatTime(time);
  const [clock, meridiem = ""] = formatted.split(" ");
  const status = slotStatus(slot, focusLabel);
  return <span role="img" aria-label={`${slot.label}${status === slot.label ? "" : `, ${status.toLowerCase()}`}, scheduled for ${formatted}`}
    data-meal-time="true" data-meal-status={slot.eaten ? "eaten" : focusLabel ? focusLabel.toLowerCase() : "later"} className="meal-schedule">
    <span aria-hidden="true">{status}</span><span aria-hidden="true">·</span>
    <span aria-hidden="true"><span className="tabular-nums">{clock}</span> {meridiem.toUpperCase()}</span>
  </span>;
}

export default function SlotCard({
  slot, variant, focusLabel, canSwap, onToggleEaten, onOpenSwap, onOpenEdit, foods, onSaveComponents, onTimeChange,
  onPlanWithCoach, onLogWhatYouAte, sameAsYesterday, onAteSomethingElse, onClear, onDelete, dayTotals, eatenFeedback,
  mealFeedback, attachment, emptyReason, planMiss, favorite,
}: {
  slot: ResolvedSlot; variant: SlotVariant; focusLabel?: "Now" | "Next"; canSwap: boolean;
  onToggleEaten: () => void; onOpenSwap: () => void; onOpenNote?: () => void; onOpenEdit?: () => void;
  foods?: Record<string, Food>; onSaveComponents?: (components: FoodComponent[]) => void | Promise<void>;
  onTimeChange?: (time: string) => void | Promise<void>; onPlanWithCoach?: () => void; onLogWhatYouAte?: () => void;
  sameAsYesterday?: ReactNode; onAteSomethingElse?: () => void; onClear?: () => void; onDelete?: () => void;
  dayTotals?: DayTotals; eatenFeedback?: ActionFeedbackPhase; mealFeedback?: ActionFeedbackPhase; attachment?: ReactNode;
  emptyReason?: string | null; planMiss?: string | null; favorite?: MealFavorite;
}) {
  const reduceMotion = useReducedMotion();
  const { editor, draftMacros } = useIngredientDraft(slot.components, foods, onSaveComponents);
  const attached = attachment != null && attachment !== false;
  const groupRef = useRef<HTMLDivElement | null>(null);
  const [footerFocus, setFooterFocus] = useState(false);
  const wasAttached = useRef(attached);
  const planButton = useRef<HTMLButtonElement | null>(null);
  const logButton = useRef<HTMLButtonElement | null>(null);
  const openedBy = useRef<"plan" | "log" | "swap" | "other">("plan");
  const [returnTo, setReturnTo] = useState<"swap" | "toggle">("toggle");

  useLayoutEffect(() => {
    if (wasAttached.current && !attached) {
      const active = document.activeElement;
      const handOff = !active || active === document.body || !!groupRef.current?.contains(active);
      setFooterFocus(handOff);
      if (handOff && slot.meal === null) {
        (openedBy.current === "log" && logButton.current ? logButton : planButton).current?.focus({ preventScroll: true });
      }
      if (slot.meal !== null) { setReturnTo(openedBy.current === "swap" ? "swap" : "toggle"); openedBy.current = "other"; }
    }
    wasAttached.current = attached;
  }, [attached, slot.meal]);

  const planEmpty = () => { openedBy.current = "plan"; onPlanWithCoach?.(); };
  const logEmpty = () => { openedBy.current = "log"; onLogWhatYouAte?.(); };
  const eatenControl = <MealEatenButton eaten={slot.eaten} label={slot.label} feedback={eatenFeedback} onToggleEaten={onToggleEaten} className={dark.zoneButton} />;
  const meal = useMealDetail(slot, onOpenEdit, dayTotals, onPlanWithCoach, editor, draftMacros, slot.eaten ? undefined : onAteSomethingElse, footerFocus, {
    eatenControl, onSwap: canSwap && !slot.eaten ? () => { openedBy.current = "swap"; onOpenSwap(); } : undefined, returnTo,
  });
  const expanded = meal.expanded && !attached;
  const shownMacros = (expanded && draftMacros) || slot.macros;
  const flowKey = isValidElement(attachment) && attachment.key != null ? String(attachment.key) : "flow";
  const [folding, setFolding] = useState(false);
  const [wasExpanded, setWasExpanded] = useState(expanded);
  if (wasExpanded !== expanded) { setWasExpanded(expanded); setFolding(!expanded && !reduceMotion); }
  useEffect(() => {
    if (!folding) return;
    const timer = setTimeout(() => setFolding(false), FOLD_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [folding]);
  useCardAttachScroll(groupRef, attached, !!reduceMotion);

  const gesture = useMealReschedule(slot.time, onTimeChange, canSwap && !slot.eaten ? onOpenSwap : undefined, slot.eaten ? undefined : onDelete);
  const shownTime = gesture.preview ?? slot.time;
  const mealProps = feedbackStateProps(mealFeedback);
  const cardProps = {
    ref: gesture.ref, "data-meal-card": true, "data-feedback-state": mealProps["data-feedback-state"],
    "data-rescheduling": gesture.preview !== null ? "true" : undefined,
    style: {
      position: "relative" as const, translate: `${gesture.swipeX}px 0`, transition: gesture.dragging ? "none" : SWIPE_SETTLE,
      opacity: gesture.preview !== null ? 0.35 : undefined, zIndex: gesture.preview !== null ? 20 : undefined,
    },
  };
  const canAct = !slot.eaten && !!onClear && !!onDelete;
  const withActions = (card: ReactNode) => (
    <div ref={groupRef} data-card-group="true" data-slot-card={slot.slot} data-card-attached={attached ? "true" : undefined}
      className="min-w-0 w-full max-w-full scroll-mt-3">
      {!canAct ? card : (
        <MealCardActions label={slot.label} revealed={-gesture.swipeX} settle={gesture.dragging ? undefined : SWIPE_SETTLE}
          onClear={() => { gesture.closeActions(); onClear?.(); }} onDelete={() => { gesture.closeActions(); onDelete?.(); }}
          onToggle={gesture.toggleActions}>{card}</MealCardActions>
      )}
    </div>
  );
  const reasonLine = <AnimatePresence initial={false}>
    {emptyReason && !attached && <Fold key="reason"><p data-slot-empty-reason="true" className="m-0 text-caption text-muted">{emptyReason}</p></Fold>}
  </AnimatePresence>;
  const flowFace = (className: string) => <TrayFace key={`flow:${flowKey}`} className={className}><InsetSheetHost>{attachment}</InsetSheetHost></TrayFace>;

  if (slot.meal === null) {
    const focus = variant === "focus";
    return withActions(
      <div className={`shell min-w-0 w-full max-w-full ${styles.card} ${mealProps.className}`} {...cardProps}>
        <div className={`surface ${focus ? "card-md" : "card-sm"} card-ivory flex flex-col`}>
          <div className={`flex ${focus ? "items-baseline" : "min-h-11 items-center"} justify-between gap-${focus ? "2" : "3"}`}>
            <span className={focus ? "text-body font-semibold text-charcoal" : "flex min-w-0 items-baseline gap-2"}>
              {focus && focusLabel && <span data-meal-status={focusLabel.toLowerCase()} className="eyebrow mr-2 text-muted">{focusLabel}</span>}
              <span className={focus ? undefined : "truncate text-body font-semibold text-charcoal"}>{slot.label}</span>
              {!focus && <span className="text-tiny tabular-nums text-muted">{formatTime(slot.time).toUpperCase()}</span>}
            </span>
            {focus ? <span className="text-tiny font-normal tabular-nums text-muted">{formatTime(slot.time).toUpperCase()}</span>
              : !attached && <Button ref={planButton} onClick={planEmpty}>Plan</Button>}
          </div>
          {focus && !attached && <>
            <p className="m-0 text-caption text-muted">Nothing planned yet.</p>
            {reasonLine}
            <div className="flex flex-col gap-2">
              <Button ref={planButton} block variant="primary" onClick={planEmpty}>{`Plan with ${ASSISTANT_NAME}`}</Button>
              <Button ref={logButton} block variant="tertiary" onClick={logEmpty}>Log what you ate</Button>
              {sameAsYesterday}
            </div>
          </>}
          {!focus && reasonLine}
          <EmptyCardFlow open={attached}>{flowFace("")}</EmptyCardFlow>
        </div>
      </div>,
    );
  }

  const compact = variant !== "focus" || meal.expanded || folding || attached;
  return withActions(
    <div className={`${slot.eaten ? "meal-card" : "shell"} min-w-0 w-full max-w-full ${styles.card} ${mealProps.className}`}
      {...cardProps} data-after-dark-meal="true" data-meal-logged={slot.eaten || undefined} data-card-density={compact ? "compact" : "featured"}>
      {gesture.timeline && <MealTimeline position={gesture.timeline} time={shownTime} name={slot.meal.name} />}
      {gesture.swipeX > 12 && <span className={styles.swapHint} aria-hidden="true">Swap →</span>}
      {!attached && <button type="button" data-card-edit="true" aria-hidden="true" tabIndex={-1} className="tap absolute inset-0 z-[1] rounded-[inherit]"
        onClick={(e) => { if (gesture.consumeSuppressedClick() && e.detail !== 0) return; meal.toggle(); }} />}
      {(gesture.saving || gesture.error) && <span role={gesture.error ? "alert" : "status"}
        className={`pointer-events-none absolute -top-3 right-4 z-20 rounded-full px-4 py-2 text-tiny shadow-lg ${gesture.error ? ALERT_PILL : "bg-primary text-on-primary"}`}>
        {gesture.error ?? (gesture.saving ? "Saving time…" : `${formatTime(shownTime)} · Release to save`)}
      </span>}
      <div className={`${slot.eaten ? "meal-card-in meal-card-complete" : "surface"} flex flex-col gap-0 ${dark.mealSurface}`}>
        <AutoHeight spring="gentle">
          <MealPanel node={{ type: "meal", name: slot.meal.name, ...shownMacros, items: slot.components.map((i) => i.name) }}
            compact={compact} expanded={meal.expanded} schedule={<MealSlotPill slot={slot} time={shownTime} focusLabel={focusLabel} />}
            favorite={favorite && <MealFavoriteHeart label={slot.meal.name} favorite={favorite} />} />
        </AutoHeight>
        <div className={`matte-reset ${dark.details}`} data-card-tray={attached ? "flow" : "detail"}>
          <AutoHeight spring="gentle">
            <AnimatePresence mode="wait" initial={false}>
              {attached ? flowFace(dark.flowFace) : <TrayFace key="detail" className={dark.detailFace}>
                <SlotRuleMarkLine mark={meal.ruleMark} />
                {!slot.eaten && <><ReasonChips reasons={slot.meal.reasons} className="self-start" />{variant === "focus" && <MealDayNote macros={shownMacros} day={dayTotals} eaten={false} slot={slot.slot} />}</>}
                <AnimatePresence initial={false}>
                  {Boolean(planMiss) && !attached && !slot.eaten && (
                    <Fold key="miss"><div data-slot-plan-miss="true" className="pt-3"><Notice tone="attention" title={planMiss!} /></div></Fold>
                  )}
                </AnimatePresence>
                <AnimatePresence initial={false}>{meal.detail}</AnimatePresence>
                {meal.footer}
              </TrayFace>}
            </AnimatePresence>
          </AutoHeight>
        </div>
      </div>
    </div>,
  );
}
