"use client";
import { MessagesSquare, SquarePen, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import CompanionFace, { StateName } from "@/components/dash/DashFace";
import type { Expression } from "@/components/dash/companions";
import { UNREAD_SUFFIX, useHasUnread } from "@/components/coach/unread-threads";
import { scopeLabel, type ChatScope } from "@/components/dock/chat-scope";
import UnreadDot from "@/components/ui/UnreadDot";
import { useDockComposerState } from "./use-dock-composer-state";
import styles from "./CoachHeader.module.css";
const ICON = `${styles.iconBtn} tap min-h-11 min-w-11`;
export default function CoachHeader({
  scope, thinking, onClose, onConversations, count = 0, onNewThread, newThreadDisabled = false, source = null, onRemoveSource, doneLabel = null,
}: {
  scope: ChatScope; thinking: boolean; onClose: () => void; onConversations?: () => void; count?: number;
  onNewThread?: () => void; newThreadDisabled?: boolean; source?: string | null; onRemoveSource?: () => void; doneLabel?: string | null;
}) {
  const base = useDockComposerState(true).expression ?? (thinking ? "think" : "idle"), unread = useHasUnread(), pathname = usePathname();
  const expression: Expression = thinking || base === "think" ? "think" : source ? "look" : doneLabel ? "done" : base;
  const stateKey = expression === "think" ? "thinking" : expression === "look" ? "looking"
    : doneLabel || expression === "done" ? "done" : "idle";
  const titles = { thinking: "Thinking…", looking: "Looking…", done: doneLabel || "Done", idle: "Dash" };
  const dot = expression === "idle" || expression === "think" || expression === "look" || expression === "done";
  return <div className={`${styles.wrap} page-safe-top ground px-4 pb-3`} data-coach-header="">
    <div className={styles.head}>
      <span className={styles.orb}><CompanionFace state={expression} size={36} /></span>
      <div className={styles.titles}>
        <h1 className={`${styles.title} m-0 font-display text-title font-extrabold leading-none tracking-display-md`}
          data-coach-state-title={stateKey}>{titles[stateKey]}</h1>
        <span className={styles.scope} data-scope={scope.kind}>
          {dot ? <span className={styles.scopeDot} data-thinking={expression === "think" || undefined} aria-hidden="true" />
            : <StateName state={expression} />}
          <span className={styles.scopeLabel}>{scopeLabel(scope, pathname)}</span>
        </span>
      </div>
      <div className={styles.actions}>
        {onConversations && <button type="button" onClick={onConversations} title="Conversations" className={`${ICON} relative`}
          aria-label={[count > 0 ? `Conversations, ${count} saved` : "Conversations", unread ? UNREAD_SUFFIX : null].filter(Boolean).join(", ")}>
          <MessagesSquare size={18} strokeWidth={1.75} aria-hidden="true" />
          <UnreadDot show={unread} className="absolute right-2.5 top-2.5" /></button>}
        {onNewThread && <button type="button" onClick={onNewThread} disabled={newThreadDisabled}
          aria-label="New thread" title="New thread" className={ICON}>
          <SquarePen size={18} strokeWidth={1.75} aria-hidden="true" /></button>}
        <button type="button" onClick={onClose} aria-label="Close chat" title="Close chat" className={ICON}>
          <X size={20} strokeWidth={1.9} aria-hidden="true" /></button>
      </div>
    </div>
    <nav aria-label="Coach tools" className="flex flex-wrap items-center gap-x-4">
      <Link className="tap inline-flex min-h-11 items-center text-caption font-semibold underline underline-offset-2" href="/settings#coach-memory" onClick={() => { if (pathname !== "/coach") onClose(); }}>What Coach knows</Link>
      <Link className="tap inline-flex min-h-11 items-center text-caption font-medium text-muted underline underline-offset-2" href="/routine#ask" onClick={() => { if (pathname !== "/coach") onClose(); }}>On-device routine helper</Link>
    </nav>
    {source && <div className="coach-source-row"><div className="glass-pill coach-source-pill" data-coach-source-chip="true">
      <span className="coach-source-pill-text">Viewing · {source}</span>
      {onRemoveSource && <button type="button" className="coach-source-remove" aria-label="Remove source" onClick={onRemoveSource}>
        <X size={14} strokeWidth={2} aria-hidden="true" /></button>}
    </div></div>}
  </div>;
}
