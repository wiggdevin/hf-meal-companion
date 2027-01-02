"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { BodyCapability } from "@/lib/health/capability";
import { clearDockIntent } from "@/components/coach/attachments/dock-intent";
import { UNREAD_SUFFIX, useHasUnread, useUnreadTracking } from "@/components/coach/unread-threads";
import { clearCoachDockText, deliverDockText } from "@/components/coach/use-dock-submit";
import CompanionFace from "@/components/dash/DashFace";
import { useChatHistory } from "@/components/dock/chat-history";
import { useChatFocusReturn } from "@/components/dock/chat-focus";
import { localIsoDate, scopeForLocation, type ChatScope } from "@/components/dock/chat-scope";
import DashScreen from "@/components/dock/DashScreen";
import { BUBBLE, COACH_HREF, COMPACT_SPLIT, DOCK_BOTTOM_OFFSET, lensVar, PRESS, sheen, sheenOff, SPLIT } from "@/components/dock/dock-motion";
import { LiquidLensFilters, useLensing } from "@/components/dock/liquid-lens";
import { OPEN_COACH_EVENT, type OpenCoach } from "@/components/dock/open-coach";
import { attachSource, clearUnsent, keepUnsent, unsentWords } from "@/components/dock/unsent";
import TabCapsule, { TABS, rememberTab, tabIndexFor } from "@/components/dock/TabCapsule";
import UnreadDot from "@/components/ui/UnreadDot";
import { ASSISTANT_NAME } from "@/lib/brand";
import styles from "./TabBar.module.css";

export { tabSlots } from "@/components/dock/TabCapsule";
export const COMPACT_BELOW_PX = 360;
export const tabBarLayout = (width: number, tabCount: number) => ({ compact: width < COMPACT_BELOW_PX, columns: tabCount });

const NON_TEXT_INPUTS = ["checkbox", "radio", "range", "file", "color", "button", "submit", "reset", "hidden"];
export function isTypingField(node: EventTarget | null): boolean {
  if (!(node instanceof HTMLElement)) return false;
  return node.isContentEditable || node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && !NON_TEXT_INPUTS.includes(node.type));
}

/** The dock makes room for the keyboard of a page. Dash covers the dock, and needs it back the moment it closes. */
function useStepAsideWhileTyping(dock: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    let pressed = false;
    const sync = () => {
      const active = document.activeElement;
      if (isTypingField(active) && !dock.current?.contains(active) && !active?.closest("[data-dash-screen]")) document.body.dataset.typing = "field";
      else if (!pressed) delete document.body.dataset.typing;
    };
    const later = () => requestAnimationFrame(sync);
    const press = () => { pressed = true; };
    const release = () => { pressed = false; later(); };
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", later);
    document.addEventListener("mousedown", press, true);
    document.addEventListener("mouseup", release, true);
    return () => {
      document.removeEventListener("mousedown", press, true);
      document.removeEventListener("mouseup", release, true);
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", later);
      delete document.body.dataset.typing;
    };
  }, [dock]);
}

/** Without words about it, what Dash was opened from is over. A question that is still being said gets its words while Dash leaves. */
const dropSource = () => { if (!unsentWords().words.trim()) attachSource(null); };

/** The Dash button. Dash grows out of it and goes back into it. */
function DashButton({ button, reduce, onOpen }: { button: RefObject<HTMLButtonElement | null>; reduce: boolean; onOpen: () => void }) {
  const unread = useHasUnread(), name = unread ? `Ask ${ASSISTANT_NAME}, ${UNREAD_SUFFIX}` : `Ask ${ASSISTANT_NAME}`;
  return <motion.button ref={button} type="button" data-dock-assistant="true" aria-label={name} title={name} aria-haspopup="dialog"
    onClick={onOpen}
    className={`${styles.glass} ${styles.ask} tap relative flex size-16 shrink-0 items-center justify-center overflow-hidden`}
    style={lensVar("round")} whileTap={reduce ? undefined : { scale: 0.92 }} transition={PRESS} onPointerMove={sheen} onPointerLeave={sheenOff}>
    <span className="flex flex-col items-center gap-0.5 text-tiny font-semibold"><CompanionFace size={26} state="idle" />Coach</span>
    <UnreadDot show={unread} className="absolute right-4 top-4" /></motion.button>;
}

export default function TabBar(_props: { bodyCapability?: BodyCapability } = {}) {
  const pathname = usePathname() ?? "/";
  const reduce = useReducedMotion() ?? false;
  const onCoach = pathname === COACH_HREF || pathname.startsWith(`${COACH_HREF}/`);
  const activeIndex = tabIndexFor(pathname);
  useEffect(() => { rememberTab(activeIndex); }, [activeIndex]);
  useUnreadTracking();

  const [dash, setDash] = useState<{ path: string; scope: ChatScope } | null>(null);
  if (dash && dash.path !== pathname) setDash(null); // Coming back to the page must not open Dash again.
  const open = !onCoach && dash !== null && dash.path === pathname;
  const [rowWidth, setRowWidth] = useState(0);
  const dock = useRef<HTMLElement>(null), row = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => setRowWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onCoach]);

  const lensing = useLensing();
  useStepAsideWhileTyping(dock);

  const compact = rowWidth > 0 && tabBarLayout(rowWidth + 32, TABS.length).compact;
  const split = compact ? COMPACT_SPLIT : SPLIT;
  const capsuleWidth = rowWidth > 0 ? rowWidth - split - BUBBLE : 0;
  const closeNow = useCallback(() => setDash(null), []);
  const dismiss = useChatHistory(open, closeNow);
  const rememberOpener = useChatFocusReturn(open, pathname, button);
  const show = useCallback((own: boolean, { prompt, send, page, source }: OpenCoach = {}) => {
    if (!open) rememberOpener(); // An Ask button in the chat itself did not open Dash.
    const here = scopeForLocation(pathname, window.location.search, localIsoDate());
    const about: ChatScope = page && !(here.kind === "page" && here.page === page) ? { kind: "page", page } : here;
    if (prompt && !send) { clearUnsent(); keepUnsent(prompt, about); }
    if (own) attachSource(source ?? null);
    const { words, about: written } = unsentWords();
    setDash({ path: pathname, scope: !own && words.trim() && written ? written : about });
  }, [open, pathname, rememberOpener]);

  useEffect(() => {
    if (onCoach) return;
    const ask = (e: Event) => {
      e.preventDefault();
      const what = (e as CustomEvent<OpenCoach | null>).detail ?? {};
      if (what.prompt && what.send) deliverDockText(what.prompt);
      show(true, what);
    };
    window.addEventListener(OPEN_COACH_EVENT, ask);
    return () => window.removeEventListener(OPEN_COACH_EVENT, ask);
  }, [onCoach, show]);
  useEffect(() => dropSource, []); // A page without a dock ends Dash before it has left.
  // What was handed over and never reached a chat must not turn up in a later one.
  const live = open || onCoach, was = useRef({ live, onCoach });
  useEffect(() => {
    if (was.current.live && !live) {
      clearCoachDockText(); clearDockIntent();
      if (was.current.onCoach) dropSource();
    }
    was.current = { live, onCoach };
  }, [live, onCoach]);

  return <>
    <AnimatePresence onExitComplete={() => { if (!live) dropSource(); }}>
      {open && dash && <DashScreen key="dash" scope={dash.scope} button={button} onClose={dismiss} onLeaveForPage={closeNow} />}
    </AnimatePresence>
    {!onCoach && <nav ref={dock} className={`morphing-dock matte ${styles.dock} fixed inset-x-4 z-40 mx-auto max-w-[26rem]`} aria-label="Primary"
      data-lens={lensing ? "on" : undefined} style={{ bottom: `calc(var(--safe-bottom) + ${DOCK_BOTTOM_OFFSET}px)` }}>
      {lensing && <LiquidLensFilters pillWidth={capsuleWidth} height={BUBBLE} />}
      <div ref={row} className="flex min-h-16 items-end justify-between" style={{ gap: split }}>
        <TabCapsule activeIndex={activeIndex} width={capsuleWidth} compact={compact} reduce={reduce} />
        <DashButton button={button} reduce={reduce} onOpen={() => show(false)} />
      </div>
    </nav>}
  </>;
}
