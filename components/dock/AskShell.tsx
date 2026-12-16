"use client";
/**
 * The one ask-box surface. The dock's assistant ask field (components/dock/AssistantField.tsx) and
 * every meal-card panel's AI box (components/plan/PlanComposer.tsx) draw from these pieces, so the
 * basalt composer skin, its bone hairline rim and focus ring, the bone text, the light under the finger
 * and the springs a control pops in on stay one thing. Styles live in TabBar.module.css only.
 */
import type { ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { INSTANT, PRESS } from "@/components/dock/dock-motion";
import styles from "@/components/TabBar.module.css";

/** The composer skin under an open field; fades in as the dock bubble opens. */
export function AskSkin({ open = true, reduce }: { open?: boolean; reduce?: boolean }) {
  return <motion.span aria-hidden="true" className={styles.composerSkin} initial={false}
    animate={{ opacity: open ? 1 : 0 }} transition={reduce ? INSTANT : { duration: 0.28 }} />;
}

function AskPopButton({ label, onClick, disabled, reduce, type, composerAction, children }: {
  label: string; onClick?: () => void; disabled?: boolean; reduce?: boolean | null;
  type: "button" | "submit"; composerAction?: boolean; children: ReactNode;
}) {
  const present = useIsPresent();
  return <motion.button type={type} aria-label={label} onClick={onClick}
    inert={!present} aria-hidden={present ? undefined : true}
    data-composer-action={composerAction ? true : undefined} disabled={disabled}
    className={`${styles.tab} tap flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40`}
    initial={reduce ? false : { opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }}
    exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, scale: 0.6, transition: { duration: 0.1 } }}
    whileTap={reduce ? undefined : { scale: 0.92 }}
    transition={reduce ? INSTANT : PRESS}>
    {children}
  </motion.button>;
}

/** A round control that pops in and out on the house press spring (clear, send). */
export function AskPop({ show, popKey, label, onClick, disabled, reduce, type = "button", composerAction,
  children }: {
  show: boolean; popKey: string; label: string; onClick?: () => void; disabled?: boolean;
  reduce?: boolean | null; type?: "button" | "submit"; composerAction?: boolean; children: ReactNode;
}) {
  return <AnimatePresence initial={false}>
    {show && <AskPopButton key={popKey} label={label} onClick={onClick} disabled={disabled}
      reduce={reduce} type={type} composerAction={composerAction}>{children}</AskPopButton>}
  </AnimatePresence>;
}

/** A plain round glyph control in the field (camera, attach), pressing on the same spring. */
export function AskIconButton({ label, onClick, disabled, children }: {
  label: string; onClick: () => void; disabled?: boolean; children: ReactNode;
}) {
  const reduce = useReducedMotion();
  return <motion.button type="button" aria-label={label} disabled={disabled} onClick={onClick}
    className={`${styles.tab} tap flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40`}
    whileTap={reduce ? undefined : { scale: 0.92 }} transition={reduce ? INSTANT : PRESS}>
    {children}
  </motion.button>;
}

/** The input's class: the dock's own text, placeholder and line height. 16 px, so iOS never zooms
 *  into the field and every ask tier reads at the same size (U12, 2026-10-04). */
export const ASK_INPUT_CLASS =
  `${styles.coachInput} min-w-0 flex-1 resize-none bg-transparent px-1 py-3 text-body font-normal outline-none disabled:opacity-40`;
