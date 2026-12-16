"use client";

/**
 * The chat over the page (U22, 2026-10-04; Round 3 ink sheet redesign, Blueprint §4.2).
 *
 * A full-height Round 3 ink sheet with 28 px top radius and grab handle rises from the dock over a
 * charcoal scrim, showing the shared CoachConversation. The dock stays the composer. Nothing
 * navigates: the page underneath keeps its scroll and state, made inert while the sheet is up.
 */
import { useEffect, useLayoutEffect, useRef, type MouseEvent, type RefObject } from "react";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { Maximize2 } from "lucide-react";
import CoachConversation from "@/components/coach/CoachConversation";
import CoachHeader from "@/components/coach/CoachHeader";
import CloseButton from "@/components/ui/CloseButton";
import Button from "@/components/ui/Button";
import { inertOutside } from "@/components/dock/inert-outside";
import type { ChatScope } from "@/components/dock/chat-scope";
import { ASSISTANT_NAME } from "@/lib/brand";
import { INSTANT, MORPH, SPRINGS, fade } from "@/lib/design/motion";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import { keyBelongsTo } from "@/lib/dom/sheet-a11y";
import styles from "./ChatOverlay.module.css";

export const CHAT_OVERLAY_LABEL = `Chat with ${ASSISTANT_NAME}`;

/** A plain tap on a link to the page the chat is already over (the food search, on Foods): nothing
 *  navigates away, so the chat has to leave for the person to see what the link opened. */
function opensThisPage(event: MouseEvent<HTMLElement>): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link || (link.target && link.target !== "_self")) return false;
  return link.origin === window.location.origin && link.pathname === window.location.pathname;
}

export default function ChatOverlay({ scope, dock, onClose, onLeaveForPage, onOpenFull }: {
  scope: ChatScope;
  /** The dock: it stays live (it is the composer) while everything else is inert. */
  dock: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Close without stepping back in history: a link in the chat is opening this same page. */
  onLeaveForPage: () => void;
  onOpenFull: () => void;
}) {
  const reduce = useReducedMotion() === true;
  const present = useIsPresent();
  const root = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  const presentRef = useRef(present);
  useEffect(() => { presentRef.current = present; }, [present]);

  useLayoutEffect(() => {
    if (!present) return;
    const release = inertOutside([root.current, dock.current]);
    const unlock = lockBodyScroll(document.body);
    return () => { release(); unlock(); };
  }, [dock, present]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || !presentRef.current) return;
      if (!keyBelongsTo(event.target, root.current)) return;
      if (root.current?.querySelector(".sheet-popover-root")) return;
      onCloseRef.current();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const frame = reduce ? INSTANT : SPRINGS.smooth;
  // No aria-modal: inertOutside keeps both the overlay and its sibling dock composer reachable by VoiceOver.
  return <div ref={root} className={styles.root} role="dialog" aria-label={CHAT_OVERLAY_LABEL}
    onClick={(event) => { if (opensThisPage(event)) onLeaveForPage(); }}
    data-chat-overlay={present ? "true" : "leaving"} inert={!present} aria-hidden={present ? undefined : true}>
    <motion.button type="button" tabIndex={-1} aria-label="Close chat" className={styles.scrim}
      onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: reduce ? INSTANT : { ...fade("base", false), delay: 0.1 } }}
      transition={fade("base", reduce)} />
    {/* Full-height Round 3 ink sheet stopping cleanly above the dock. */}
    <motion.section className={`${styles.card} matte`}
      style={{ bottom: "calc(var(--safe-bottom) + var(--dock-height, 64px) + 20px + var(--dock-lift, 0px))" }}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 32, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduce ? { opacity: 0, transition: INSTANT }
        : { opacity: 0, y: 32, scale: 0.96, transition: { ...SPRINGS.smooth, delay: 0.08 } }}
      transition={reduce ? INSTANT : { ...frame, opacity: fade("quick", false) }}>
      <div className={styles.grabHandle} aria-hidden="true" />
      <motion.div className={styles.content}
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1, transition: reduce ? INSTANT : MORPH.contentIn }}
        exit={{ opacity: 0, transition: reduce ? INSTANT : MORPH.contentOut }}>
        <CoachConversation scope={scope} variant="overlay" renderHeader={({
          thinking, onNewThread, canNewThread, sourceTitle, clearSource, doneLabel,
        }) =>
          <div className={styles.head}>
            <CoachHeader
              variant="overlay"
              scope={scope}
              thinking={thinking}
              onNewThread={onNewThread}
              newThreadDisabled={canNewThread === false}
              source={sourceTitle ?? null}
              onRemoveSource={sourceTitle ? clearSource : undefined}
              doneLabel={doneLabel ?? null}
              trailing={<>
                <Button variant="ghost" size="sm" onClick={onOpenFull} aria-label="Open full chat">
                  <Maximize2 size={18} strokeWidth={1.75} aria-hidden="true" className="min-[360px]:hidden" />
                  <span className="max-[359px]:hidden">Open full chat</span>
                </Button>
                <CloseButton label="Close chat" onClick={onClose} />
              </>}
            />
          </div>} />
      </motion.div>
    </motion.section>
  </div>;
}
