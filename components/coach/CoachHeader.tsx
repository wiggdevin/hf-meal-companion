"use client";
import type { ReactNode } from "react";
import { ChevronLeft, RotateCcw, X } from "lucide-react";
import CompanionFace, { StateName } from "@/components/dash/DashFace";
import type { Expression } from "@/components/dash/companions";
import { useDockComposerState } from "./use-dock-composer-state";
import { scopeLabel, type ChatScope } from "@/components/dock/chat-scope";
import styles from "./CoachHeader.module.css";
export default function CoachHeader({
  variant, scope, thinking, trailing, onBack, onNewThread,
  newThreadDisabled = false, source = null, onRemoveSource, doneLabel = null, idleTitle = "Dash",
}: {
  variant: "page" | "overlay"; scope: ChatScope; thinking: boolean; trailing?: ReactNode;
  onBack?: () => void; onNewThread?: () => void; newThreadDisabled?: boolean;
  source?: string | null; onRemoveSource?: () => void; doneLabel?: string | null; idleTitle?: string;
}) {
  const page = variant === "page";
  const base = useDockComposerState(true).expression ?? (thinking ? "think" : "idle");
  const expression: Expression = thinking || base === "think" ? "think" : source ? "look" : doneLabel ? "done" : base;
  const Title = page ? "h1" : "h2";
  const stateKey = expression === "think" ? "thinking" : expression === "look" ? "looking"
    : doneLabel || expression === "done" ? "done" : "idle";
  const titles = { thinking: "Thinking…", looking: "Looking at this", done: doneLabel || "Done", idle: idleTitle };
  const iconCls = `${styles.iconBtn} tap min-h-11 min-w-11`;
  const dot = expression === "idle" || expression === "think" || expression === "look" || expression === "done";
  const sizeCls = page ? "ground m-0 font-display text-title" : "m-0 font-display text-body";
  return <div className={styles.wrap} data-coach-header={variant}>
    <div className={`${styles.head} ${page ? "" : styles.compact}`.trim()}>
      {onBack && <button type="button" onClick={onBack} aria-label="Back" className={iconCls}>
        <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" /></button>}
      <span className={styles.orb}><CompanionFace state={expression} size={32} /></span>
      <div className={styles.titles}>
        <Title className={`${styles.title} ${sizeCls} font-extrabold leading-none tracking-display-md`}
          data-coach-state-title={stateKey}>{titles[stateKey]}</Title>
        <span className={styles.scope} data-scope={scope.kind}>
          {dot ? <span className={styles.scopeDot} data-thinking={expression === "think" || undefined} aria-hidden="true" />
            : <StateName state={expression} />}
          <span className={styles.scopeLabel}>{scopeLabel(scope)}</span>
        </span>
      </div>
      <div className={styles.actions}>{trailing}
        {onNewThread && <button type="button" onClick={onNewThread} disabled={newThreadDisabled}
          aria-label="New thread" title="New thread" className={iconCls}>
          <RotateCcw size={18} strokeWidth={1.9} aria-hidden="true" /></button>}
      </div>
    </div>
    {source && <div className="coach-source-row"><div className="glass-pill coach-source-pill" data-coach-source-chip="true">
      <span className="coach-source-pill-text">Viewing · {source}</span>
      {onRemoveSource && <button type="button" className="coach-source-remove" aria-label="Remove source" onClick={onRemoveSource}>
        <X size={14} strokeWidth={2} aria-hidden="true" /></button>}
    </div></div>}
  </div>;
}
export const ConversationCount = ({ count }: { count: number }) =>
  <span className={`${styles.count} text-tiny`} aria-hidden="true">{count}</span>;
