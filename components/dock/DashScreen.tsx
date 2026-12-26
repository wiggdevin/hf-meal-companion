"use client";

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import DashFrame from "@/components/coach/DashFrame";
import DashPane from "@/components/coach/DashPane";
import type { ChatScope } from "@/components/dock/chat-scope";
import { inertOutside } from "@/components/dock/inert-outside";
import { ASSISTANT_NAME } from "@/lib/brand";
import { fade, FADES, INSTANT, MORPH, SPRINGS } from "@/lib/design/motion";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import { keyBelongsTo } from "@/lib/dom/sheet-a11y";
import styles from "@/components/coach/Dash.module.css";

const WHOLE = "inset(0px 0px 0px 0px round 0px)";

function opensThisPage(event: MouseEvent<HTMLElement>): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  return Boolean(link && (!link.target || link.target === "_self")
    && link.origin === window.location.origin && link.pathname === window.location.pathname);
}
/** The Dash button's place on the screen, which the whole screen grows out of and goes back into. */
function fromButton(button: RefObject<HTMLElement | null>): string {
  const box = button.current?.getBoundingClientRect(), { innerWidth: w, innerHeight: h } = window;
  if (!box?.width) return `inset(${h - 80}px ${w / 2 - 32}px 16px ${w / 2 - 32}px round 32px)`;
  return `inset(${box.top}px ${w - box.right}px ${h - box.bottom}px ${box.left}px round 32px)`;
}
/** Dash over the page it was opened from. The page keeps its place underneath, inert. */
export default function DashScreen({ scope, button, onClose, onLeaveForPage }: {
  scope: ChatScope; button: RefObject<HTMLElement | null>; onClose: () => void; onLeaveForPage: () => void;
}) {
  const reduce = useReducedMotion() === true, present = useIsPresent(), root = useRef<HTMLDivElement>(null);
  const [from] = useState(() => fromButton(button)), latest = useRef({ onClose, present });
  useEffect(() => { latest.current = { onClose, present }; }, [onClose, present]);
  useLayoutEffect(() => {
    if (!present) return;
    root.current?.focus({ preventScroll: true });
    const release = inertOutside([root.current]), unlock = lockBodyScroll(document.body);
    return () => { release(); unlock(); };
  }, [present]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !latest.current.present) return;
      if (!keyBelongsTo(event.target, root.current) || root.current?.querySelector("[data-page-sheet]")) return;
      latest.current.onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
  return <div ref={root} role="dialog" aria-modal="true" aria-label={`Chat with ${ASSISTANT_NAME}`} tabIndex={-1}
    className="fixed inset-0 z-50 outline-none" data-dash-screen={present ? "true" : "leaving"}
    inert={!present} aria-hidden={present ? undefined : true} onClick={(e) => { if (opensThisPage(e)) onLeaveForPage(); }}>
    <motion.div className={`${styles.reveal} absolute inset-0`} initial={reduce ? { opacity: 0 } : { clipPath: from, opacity: 1 }}
      animate={reduce ? { opacity: 1 } : { clipPath: WHOLE, opacity: 1 }}
      exit={reduce ? { opacity: 0 } : { clipPath: from, opacity: 0, transition: { ...SPRINGS.smooth, opacity: { ...FADES.quick, delay: 0.2 } } }}
      transition={reduce ? fade("quick", false) : SPRINGS.smooth}>
      <motion.div className="absolute inset-0" initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1, transition: reduce ? INSTANT : MORPH.contentIn }}
        exit={{ opacity: 0, transition: reduce ? INSTANT : MORPH.contentOut }}>
        <DashFrame><DashPane scope={scope} onClose={onClose} /></DashFrame>
      </motion.div>
    </motion.div>
  </div>;
}
