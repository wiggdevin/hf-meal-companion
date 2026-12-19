"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AnimatePresence, useReducedMotion } from "motion/react";
import type { BodyCapability } from "@/lib/health/capability";
import AssistantField from "@/components/dock/AssistantField";
import ChatOverlay from "@/components/dock/ChatOverlay";
import { ASK_IN_PAGE_EVENT } from "@/components/dock/ask-in-page";
import { onOverlayEntry, useChatHistory } from "@/components/dock/chat-history";
import { useChatFocusReturn } from "@/components/dock/chat-focus";
import { useDraftScope } from "@/components/dock/draft-scope";
import { localIsoDate, scopeForLocation, type ChatScope } from "@/components/dock/chat-scope";
import TabCapsule, { TABS, rememberTab, tabIndexFor } from "@/components/dock/TabCapsule";
import { BUBBLE, COACH_HREF, COMPACT_SPLIT, DOCK_BOTTOM_OFFSET, SPLIT } from "@/components/dock/dock-motion";
import { LiquidLensFilters, useLensing } from "@/components/dock/liquid-lens";
import { useUnreadTracking } from "@/components/coach/unread-threads";
import styles from "./TabBar.module.css";

export { tabSlots } from "@/components/dock/TabCapsule";
export const COMPACT_BELOW_PX = 360;
export const tabBarLayout = (width: number, tabCount: number) => ({ compact: width < COMPACT_BELOW_PX, columns: tabCount });

const NON_TEXT_INPUTS = ["checkbox", "radio", "range", "file", "color", "button", "submit", "reset", "hidden"];
export function isTypingField(node: EventTarget | null): boolean {
  if (!(node instanceof HTMLElement)) return false;
  return node.isContentEditable || node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && !NON_TEXT_INPUTS.includes(node.type));
}

function useKeyboardLift(dock: React.RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const vp = window.visualViewport;
    const el = dock.current;
    if (!vp || !el) return;
    const write = (v: string) => [el, document.documentElement].forEach((t) => t.style.setProperty("--dock-lift", v));
    if (!active) { write("0px"); return; }
    const apply = () => write(`${Math.max(0, Math.round(window.innerHeight - (vp.height + vp.offsetTop)))}px`);
    apply();
    vp.addEventListener("resize", apply);
    vp.addEventListener("scroll", apply);
    return () => { vp.removeEventListener("resize", apply); vp.removeEventListener("scroll", apply); write("0px"); };
  }, [dock, active]);
}

function useDockHeight(dock: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = dock.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const write = () => root.style.setProperty("--dock-height", `${Math.round(el.getBoundingClientRect().height)}px`);
    write();
    const observer = new ResizeObserver(write);
    observer.observe(el);
    return () => { observer.disconnect(); root.style.removeProperty("--dock-height"); };
  }, [dock]);
}

function useStepAsideWhileTyping(dock: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    let pressed = false;
    const sync = () => {
      const active = document.activeElement;
      if (isTypingField(active) && !dock.current?.contains(active)) document.body.dataset.typing = "field";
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

export default function TabBar(_props: { bodyCapability?: BodyCapability } = {}) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const reduce = useReducedMotion() ?? false;
  const onCoach = pathname === COACH_HREF || pathname.startsWith(`${COACH_HREF}/`);
  const activeIndex = tabIndexFor(pathname);
  useEffect(() => { rememberTab(activeIndex); }, [activeIndex]);
  useUnreadTracking();

  const [search, setSearch] = useState({ path: pathname, open: onCoach });
  const open = search.path === pathname ? search.open : onCoach;
  const setOpen = useCallback((next: boolean) => setSearch({ path: pathname, open: next }), [pathname]);
  const [chat, setChat] = useState<{ path: string; scope: ChatScope } | null>(null);
  const chatOpen = !onCoach && chat !== null && chat.path === pathname;
  const [rowWidth, setRowWidth] = useState(0);
  const [typing, setTyping] = useState(false);
  const dock = useRef<HTMLElement>(null);
  const row = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => setRowWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const lensing = useLensing();
  useKeyboardLift(dock, (open || chatOpen) && typing);
  useStepAsideWhileTyping(dock);
  useDockHeight(dock);

  const compact = rowWidth > 0 && tabBarLayout(rowWidth + 32, TABS.length).compact;
  const split = compact ? COMPACT_SPLIT : SPLIT;
  const capsuleWidth = rowWidth > 0 ? rowWidth - split - BUBBLE : 0;
  const closeChatNow = useCallback(() => { setChat(null); setOpen(false); }, [setOpen]);
  const dismissChat = useChatHistory(chatOpen, closeChatNow);
  const openScope = chatOpen && chat ? chat.scope : null;
  const { onDraft, scopeToOpen } = useDraftScope(useCallback(() => openScope ?? scopeForLocation(pathname, window.location.search, localIsoDate()), [openScope, pathname]));
  const rememberOpener = useChatFocusReturn(chatOpen, pathname, dock);
  const openChat = useCallback((own = false) => {
    if (onCoach) return;
    rememberOpener();
    setChat({ path: pathname, scope: scopeToOpen(own) });
  }, [onCoach, pathname, rememberOpener, scopeToOpen]);

  useEffect(() => {
    if (onCoach) return;
    const ask = (e: Event) => { e.preventDefault(); openChat(true); };
    window.addEventListener(ASK_IN_PAGE_EVENT, ask);
    return () => window.removeEventListener(ASK_IN_PAGE_EVENT, ask);
  }, [onCoach, openChat]);

  const fieldOpen = open || chatOpen;
  function openField() {
    flushSync(() => setOpen(true));
    dock.current?.querySelector<HTMLTextAreaElement>('textarea[role="searchbox"]')?.focus({ preventScroll: true });
  }
  function closeField() {
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (chatOpen) dismissChat();
    setOpen(false);
  }

  return <>
    <AnimatePresence>
      {chatOpen && chat && <ChatOverlay key="chat" scope={chat.scope} dock={dock} onClose={dismissChat} onLeaveForPage={closeChatNow}
        onOpenFull={() => (onOverlayEntry() ? router.replace(COACH_HREF) : router.push(COACH_HREF))} />}
    </AnimatePresence>
    <nav ref={dock} className={`morphing-dock matte ${styles.dock} fixed inset-x-4 z-40 mx-auto max-w-[26rem]`} aria-label="Primary"
      data-composing={fieldOpen || undefined} data-lens={lensing ? "on" : undefined}
      onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
      style={{ bottom: `calc(var(--safe-bottom) + ${DOCK_BOTTOM_OFFSET}px)` }}>
      {lensing && <LiquidLensFilters pillWidth={capsuleWidth} height={BUBBLE} />}
      <div ref={row} className="flex min-h-16 items-end justify-between" style={{ gap: split }}>
        <TabCapsule activeIndex={activeIndex} folded={fieldOpen} width={capsuleWidth} compact={compact} reduce={reduce} onUnfold={closeField} />
        <AssistantField open={fieldOpen} width={capsuleWidth} split={split} onCoach={onCoach} reduce={reduce} onOpen={openField}
          onClose={() => setOpen(false)} dock={dock} chatOpen={chatOpen} onOpenChat={openChat} onCloseChat={dismissChat} onDraft={onDraft} />
      </div>
    </nav>
  </>;
}
