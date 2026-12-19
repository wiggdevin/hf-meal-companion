"use client";

import { APP_NAME } from "@/lib/brand";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { AnimatePresence, motion, useReducedMotionConfig, type Variants } from "motion/react";
import Button from "@/components/ui/Button";
import AutoHeight from "@/components/ui/AutoHeight";
import { SproutFigure } from "@/components/today/island/SproutFigure";
import { MASCOTS, type MascotKey } from "@/components/today/island/mascots";
import TourDemo from "@/components/tour/TourDemos";
import { TourIcon } from "@/components/tour/TourIcons";
import { TOUR_STEPS } from "@/components/tour/tour-steps";
import { INSTANT, SPRINGS } from "@/lib/design/motion";
import { isSheetCloseKey, nextTrapFocus } from "@/lib/dom/sheet-a11y";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import styles from "@/components/tour/AppTour.module.css";

export type TourCloseReason = "skip" | "done" | "escape" | "scrim";
const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
const originOffset = (origin: DOMRect | null | undefined) => !origin || typeof window === "undefined"
  ? { x: 0, y: 120 }
  : { x: origin.left + origin.width / 2 - window.innerWidth / 2, y: origin.top + origin.height / 2 - window.innerHeight / 2 };

export const tourSlideVariants = (reduce: boolean): Variants => reduce
  ? { enter: { opacity: 0 }, center: { opacity: 1, x: 0, transition: INSTANT }, exit: { opacity: 0, transition: INSTANT } }
  : {
    enter: (dir: 1 | -1) => ({ opacity: 0, x: 32 * dir }),
    center: { opacity: 1, x: 0, transition: { x: SPRINGS.smooth, opacity: { duration: 0.2 } } },
    exit: (dir: 1 | -1) => ({ opacity: 0, x: -32 * dir, transition: { x: SPRINGS.snappy, opacity: { duration: 0.15 } } }),
  };

/** First-run modal overview; grows from `origin` and traps focus. */
export default function AppTour({ onClose, origin, mascot = "sprout", guide = true, returnFocusTo }: {
  onClose: (reason: TourCloseReason) => void;
  origin?: DOMRect | null; mascot?: MascotKey; guide?: boolean; returnFocusTo?: HTMLElement | null;
}) {
  const reduce = useReducedMotionConfig() ?? false;
  const [step, setStep] = useState(0), [direction, setDirection] = useState<1 | -1>(1);
  const rootRef = useRef<HTMLDivElement>(null), scrollerRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null), onCloseRef = useRef(onClose);
  const [from] = useState(() => originOffset(origin));
  const titleId = useId(), leadId = useId();
  const current = TOUR_STEPS[step], last = step === TOUR_STEPS.length - 1;
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => lockBodyScroll(document.body), []);
  useLayoutEffect(() => {
    scrollerRef.current?.scrollTo?.({ top: 0 });
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [step]);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const active = document.activeElement as HTMLElement | null;
    const returnTo = active && active !== document.body && !root.contains(active) ? active : returnFocusTo ?? null;
    nextRef.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (isSheetCloseKey(e.key)) { e.preventDefault(); onCloseRef.current("escape"); return; }
      if (e.key !== "Tab") return;
      const list = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
      const next = nextTrapFocus(list, document.activeElement as HTMLElement | null, e.shiftKey);
      if (next) { e.preventDefault(); next.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      (returnTo?.isConnected ? returnTo : returnFocusTo?.isConnected ? returnFocusTo : null)?.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const show = (next: number) => {
    if (next === step || next < 0) return;
    if (next >= TOUR_STEPS.length) { onClose("done"); return; }
    setDirection(next > step ? 1 : -1); setStep(next);
    if (next === 0) requestAnimationFrame(() => nextRef.current?.focus({ preventScroll: true }));
  };
  const onArrow = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[role="group"]')) return;
    if (e.key === "ArrowRight") { e.preventDefault(); show(step + 1); }
    if (e.key === "ArrowLeft") { e.preventDefault(); show(step - 1); }
  };
  const eyebrow = `${guide ? `${MASCOTS[mascot].name} shows you` : "Quick tour"} · ${step + 1} of ${TOUR_STEPS.length}`;
  const slide = <motion.div key={current.id} className="flex min-w-0 flex-col gap-4" data-step={current.id}
    variants={tourSlideVariants(reduce)} custom={direction} initial="enter" animate="center" exit="exit">
    <TourDemo kind={current.id} reduce={reduce} />
    <div className="flex items-center gap-3">
      {guide && <SproutFigure className={styles.guide} mascot={mascot} mood={current.pose} size={56} />}
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-overline uppercase text-muted">{eyebrow}</span>
        <h2 id={titleId} className="m-0 font-display text-heading font-light leading-none tracking-display-md text-charcoal">
          {current.title}</h2>
      </div>
    </div>
    <div className="flex flex-col gap-2">
      <p id={leadId} className="m-0 text-body font-normal leading-body-sm text-charcoal">{current.lead}</p>
      <ul className={`text-caption leading-body-sm text-graphite ${styles.points}`}>
        {current.points.map((pt) => typeof pt === "string"
          ? <li key={pt} className={styles.point}>{pt}</li>
          : <li key={pt.text} className={styles.iconPoint}>
            <span className={`text-charcoal ${styles.pointIcon}`}><TourIcon name={pt.icon} size={16} /></span>
            <span>{pt.text}</span></li>)}
      </ul>
    </div>
  </motion.div>;
  const closed = reduce ? { opacity: 0, transition: INSTANT }
    : { opacity: 0, scale: 0.3, x: from.x, y: from.y, transition: { ...SPRINGS.smooth, opacity: { duration: 0.2, delay: 0.1 } } };
  return <div ref={rootRef} className={`fixed inset-0 z-[75] min-w-0 w-full max-w-full ${styles.root}`}
    role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={leadId} onKeyDown={onArrow}>
    <motion.div aria-hidden="true" className="sheet-popover-scrim absolute inset-0" data-tour-scrim=""
      onClick={() => onClose("scrim")} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: INSTANT }} transition={reduce ? INSTANT : { duration: 0.2 }} />
    <motion.div className={`sheet-surface min-w-0 ${styles.panel}`} data-tour-panel=""
      initial={reduce ? false : { opacity: 0, scale: 0.3, x: from.x, y: from.y }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, x: 0, y: 0 }} exit={closed}
      transition={reduce ? INSTANT : { ...SPRINGS.gentle, opacity: { duration: 0.18 } }}>
      <div className="flex min-h-0 flex-col gap-4 px-4 pb-4 pt-3">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <div className={styles.dots}>{TOUR_STEPS.map((s, i) => <button key={s.id} type="button" onClick={() => show(i)}
            className="inline-flex min-h-11 min-w-8 items-center justify-center bg-transparent p-0"
            aria-label={`Go to step ${i + 1} of ${TOUR_STEPS.length}`} aria-current={i === step ? "step" : undefined}>
            <motion.span className={styles.dot} data-on={i === step || undefined}
              initial={false} animate={{ width: i === step ? 20 : 8 }} transition={reduce ? INSTANT : SPRINGS.snappy} />
          </button>)}</div>
          <span className="sr-only" aria-live="polite">{`Step ${step + 1} of ${TOUR_STEPS.length}: ${current.title}`}</span>
          <Button variant="ghost" size="sm" onClick={() => onClose("skip")}>Skip</Button>
        </div>
        <div ref={scrollerRef} className={styles.scroller}><AutoHeight spring="smooth">
          {reduce ? slide : <AnimatePresence mode="wait" initial={false} custom={direction}>{slide}</AnimatePresence>}
        </AutoHeight></div>
        <div className="flex items-center gap-2">
          {step > 0 && <Button variant="tertiary" onClick={() => show(step - 1)}>Back</Button>}
          <Button ref={nextRef} variant="primary" className="flex-1" onClick={() => show(step + 1)}>
            {last ? `Start using ${APP_NAME}` : "Next"}</Button>
        </div>
      </div>
    </motion.div>
  </div>;
}
