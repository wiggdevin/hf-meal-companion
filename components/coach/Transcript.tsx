"use client";
import { Fragment, forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import CoachActionCard from "@/components/CoachActionCard";
import CoachMessage from "@/components/CoachMessage";
import NewMessagePill from "@/components/coach/NewMessagePill";
import Notice from "@/components/ui/Notice";
import { LABELS_HIDDEN_MESSAGE, NO_MEAL_FIT_MESSAGE, NO_SNACK_FIT_MESSAGE } from "@/lib/coach/suggest-messages";
import HalalKosherNote from "@/components/HalalKosherNote";
import { ASSISTANT_NAME } from "@/lib/brand";
import { isCoachActionApplying } from "@/lib/coach/apply-client";
import type { ChatAction, ChatMessage } from "@/lib/coach/chat-state";
import { useBottomFollow } from "@/lib/coach/use-bottom-follow";
import styles from "./Transcript.module.css";
export type TranscriptHandle = {
  cancelPrependAnchor: () => void; captureBeforeUpdate: (force?: boolean) => void;
  capturePrependAnchor: () => void; getScroller: () => HTMLDivElement | null; restorePrependAnchor: () => void;
};
type Props = {
  messages: readonly ChatMessage[]; actions?: readonly ChatAction[]; contentVersion: unknown;
  children?: ReactNode; hasOlder?: boolean; loadingOlder?: boolean; onLoadOlder?: () => void;
  onUndo?: (entry: ChatAction) => void; onRetryAction?: (actionId: string) => void;
  onAnswerAction?: (actionId: string, confirm: boolean, named?: readonly string[]) => void;
  historyError?: string | null; onRetryHistory?: () => void; renderExtras?: (message: ChatMessage) => ReactNode;
};
function useReplyAnnouncement(messages: readonly ChatMessage[]): string {
  const latest = messages.at(-1), latestId = latest?.id ?? null;
  const prevId = useRef<string | null>(latestId);
  // A failed question is taken away again, which makes the reply before it the last message for a second time.
  const seen = useRef<ReadonlySet<string>>(new Set());
  const [text, setText] = useState("");
  useEffect(() => {
    const prev = prevId.current, known = latestId !== null && seen.current.has(latestId);
    prevId.current = latestId;
    seen.current = new Set([...seen.current, ...messages.filter((m) => !m.pending).map((m) => m.id)]);
    if (prev !== null && prev !== latestId && !known && latest?.role === "assistant" && !latest.pending) {
      setText(`${ASSISTANT_NAME}: ${latest.content}`);
    }
  }, [latest, latestId, messages]);
  return text;
}
/** Coach answers that hold food back say one of these. */
const HELD_FOOD = [NO_MEAL_FIT_MESSAGE, NO_SNACK_FIT_MESSAGE, LABELS_HIDDEN_MESSAGE,
  "I ran out of time to check those foods"]; // OUT_OF_TIME_GROUNDING; lib/coach/turn.ts is server-sized
/** Refusals that name the food: plan, recipe, favor, log and shopping each word it their own way. A block says none of these. */
const UNCHECKED = /marked Not verified|Not verified: |not been verified against your|(?:[Cc]ouldn[’']t|[Cc]ould not|[Cc]annot|[Cc]an[’']t)[^\n]*?(?:check|verify|confirm)[^\n]*?your (?:current )?food rules/;

const Transcript = forwardRef<TranscriptHandle, Props>(function Transcript({
  messages, actions = [], contentVersion, children, hasOlder = false, loadingOlder = false,
  onLoadOlder, onUndo, onRetryAction, onAnswerAction, historyError, onRetryHistory, renderExtras,
}, ref) {
  const {
    scroller, content, hasNewMessage, scrollToBottom, onScroll,
    cancelPrependAnchor, captureBeforeUpdate, capturePrependAnchor, restorePrependAnchor,
  } = useBottomFollow(contentVersion);
  const latest = messages.at(-1);
  const announcement = useReplyAnnouncement(messages);
  const card = (e: ChatAction) => (
    <CoachActionCard key={e.action.actionId} action={e.action} server={e.server} status={e.status}
      reason={e.reason} nutritionUnchecked={e.nutritionUnchecked} already={e.already} notices={e.notices}
      canUndo={e.token !== undefined || e.serverUndoable === true}
      busy={isCoachActionApplying(e.action.actionId) || e.status === "undoing"}
      onUndo={() => onUndo?.(e)} onRetry={e.closed ? undefined : () => onRetryAction?.(e.action.actionId)}
      onConfirm={(named) => onAnswerAction?.(e.action.actionId, true, named)}
      onDismiss={() => onAnswerAction?.(e.action.actionId, false)} />
  );
  useImperativeHandle(ref, () => ({
    cancelPrependAnchor, captureBeforeUpdate, capturePrependAnchor,
    getScroller: () => scroller.current, restorePrependAnchor,
  }), [cancelPrependAnchor, captureBeforeUpdate, capturePrependAnchor, restorePrependAnchor, scroller]);
  return <div className="relative flex min-h-0 flex-1 flex-col">
    <div ref={scroller} role="region" aria-label="Conversation"
      className={`${styles.scroller} min-h-0 flex-1 overflow-y-auto`} style={{ overscrollBehavior: "contain" }}
      onScroll={() => {
        onScroll();
        if (hasOlder && !loadingOlder && scroller.current && scroller.current.scrollTop <= 200) onLoadOlder?.();
      }}>
      <div ref={content} className="jados-transcript flex flex-col gap-3 px-4 py-3">
        {historyError && <Notice tone="error" title={historyError} action={{ label: "Retry", onClick: () => onRetryHistory?.() }} />}
        {messages.map((m) => <Fragment key={m.id}>
          <CoachMessage role={m.role} content={m.content} pending={m.pending} provenance={m.provenance} />
          {renderExtras?.(m)}{actions.filter((e) => e.messageId === m.id).map(card)}
        </Fragment>)}
        {actions.filter((e) => e.server && e.messageId === null).map(card)}{children}
        {latest?.role === "assistant" && !latest.pending && (UNCHECKED.test(latest.content) || HELD_FOOD.some((said) => latest.content.includes(said))) && <HalalKosherNote />}
      </div>
    </div>
    <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    {hasNewMessage && <NewMessagePill onClick={scrollToBottom} />}
  </div>;
});
export default Transcript;
