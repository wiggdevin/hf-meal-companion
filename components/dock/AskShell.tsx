"use client";

import type { ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { INSTANT, PRESS } from "@/components/dock/dock-motion";
import styles from "@/components/TabBar.module.css";

const BTN = `${styles.tab} tap flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40`;
type PopProps = {
  label: string; onClick?: () => void; disabled?: boolean; reduce?: boolean | null;
  type?: "button" | "submit"; composerAction?: boolean; children: ReactNode;
};

export function AskSkin({ open = true, reduce }: { open?: boolean; reduce?: boolean }) {
  return <motion.span aria-hidden="true" className={styles.composerSkin} initial={false}
    animate={{ opacity: open ? 1 : 0 }} transition={reduce ? INSTANT : { duration: 0.28 }} />;
}
function PopButton({ label, onClick, disabled, reduce, type = "button", composerAction, children }: PopProps) {
  const present = useIsPresent();
  return <motion.button type={type} aria-label={label} onClick={onClick} disabled={disabled} className={BTN}
    inert={!present} aria-hidden={present ? undefined : true} data-composer-action={composerAction || undefined}
    initial={reduce ? false : { opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }}
    exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, scale: 0.6, transition: { duration: 0.1 } }}
    whileTap={reduce ? undefined : { scale: 0.92 }} transition={reduce ? INSTANT : PRESS}>{children}</motion.button>;
}
export function AskPop({ show, popKey, ...rest }: PopProps & { show: boolean; popKey: string }) {
  return <AnimatePresence initial={false}>{show && <PopButton key={popKey} {...rest} />}</AnimatePresence>;
}
export const ASK_INPUT_CLASS =
  `${styles.coachInput} min-w-0 flex-1 resize-none bg-transparent px-1 py-3 text-body font-normal outline-none disabled:opacity-40`;
