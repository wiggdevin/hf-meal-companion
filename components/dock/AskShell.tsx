"use client";

import type { ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { INSTANT, PRESS } from "@/components/dock/dock-motion";
import styles from "@/components/TabBar.module.css";

const BTN = `${styles.tab} tap flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40`;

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
    data-composer-action={composerAction ? true : undefined} disabled={disabled} className={BTN}
    initial={reduce ? false : { opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }}
    exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, scale: 0.6, transition: { duration: 0.1 } }}
    whileTap={reduce ? undefined : { scale: 0.92 }} transition={reduce ? INSTANT : PRESS}>
    {children}
  </motion.button>;
}

export function AskPop({ show, popKey, ...rest }: {
  show: boolean; popKey: string; label: string; onClick?: () => void; disabled?: boolean;
  reduce?: boolean | null; type?: "button" | "submit"; composerAction?: boolean; children: ReactNode;
}) {
  return <AnimatePresence initial={false}>
    {show && <AskPopButton key={popKey} type={rest.type ?? "button"} {...rest} />}
  </AnimatePresence>;
}

export const ASK_INPUT_CLASS =
  `${styles.coachInput} min-w-0 flex-1 resize-none bg-transparent px-1 py-3 text-body font-normal outline-none disabled:opacity-40`;
