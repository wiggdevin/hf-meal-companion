"use client";

import type { ReactNode } from "react";
import { ChevronLeft, RotateCcw, X } from "lucide-react";
import CompanionFace, { StateName } from "@/components/dash/DashFace";
import CoachStateTitle from "@/components/coach/CoachStateTitle";
import { useDockComposerState } from "./use-dock-composer-state";
import { scopeLabel, type ChatScope } from "@/components/dock/chat-scope";
import styles from "./CoachHeader.module.css";

/** The page and dock overlay share the Round 3 Dash strip, dynamic state title, and source chip. */
export default function CoachHeader({
  variant,
  scope,
  thinking,
  trailing,
  onBack,
  onNewThread,
  newThreadDisabled = false,
  source = null,
  onRemoveSource,
  doneLabel = null,
  idleTitle,
}: {
  variant: "page" | "overlay";
  scope: ChatScope;
  thinking: boolean;
  trailing?: ReactNode;
  onBack?: () => void;
  onNewThread?: () => void;
  newThreadDisabled?: boolean;
  source?: string | null;
  onRemoveSource?: () => void;
  doneLabel?: string | null;
  idleTitle?: string;
}) {
  const page = variant === "page";
  const broadcast = useDockComposerState(true);
  const baseExpression = broadcast.expression ?? (thinking ? "think" : "idle");
  const expression = thinking || baseExpression === "think"
    ? "think"
    : source
      ? "look"
      : doneLabel
        ? "done"
        : baseExpression;
  const label = scopeLabel(scope);
  const Title = page ? "h1" : "h2";

  return (
    <div className={styles.wrap} data-coach-header={variant}>
      <div className={`${styles.head} ${page ? "" : styles.compact}`.trim()}>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className={`${styles.iconBtn} tap min-h-11 min-w-11`}
          >
            <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
          </button>
        )}
        <span className={styles.orb}>
          <CompanionFace state={expression} size={32} />
        </span>
        <div className={styles.titles}>
          <CoachStateTitle
            as={Title}
            expression={expression}
            thinking={thinking}
            hasSource={!!source}
            doneLabel={doneLabel}
            idleTitle={idleTitle}
            className={`${styles.title} ${
              page
                ? "ground m-0 font-display text-title font-extrabold leading-none tracking-display-md"
                : "m-0 font-display text-body font-extrabold leading-none tracking-display-md"
            }`}
          />
          <span className={styles.scope} data-scope={scope.kind}>
            {expression === "idle" || expression === "think" || expression === "look" || expression === "done"
              ? <span className={styles.scopeDot} data-thinking={expression === "think" || undefined} aria-hidden="true" />
              : <StateName state={expression} />}
            <span className={styles.scopeLabel}>{label}</span>
          </span>
        </div>
        <div className={styles.actions}>
          {trailing}
          {onNewThread && (
            <button
              type="button"
              onClick={onNewThread}
              disabled={newThreadDisabled}
              aria-label="New thread"
              title="New thread"
              className={`${styles.iconBtn} tap min-h-11 min-w-11`}
            >
              <RotateCcw size={18} strokeWidth={1.9} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {source && (
        <div className="coach-source-row">
          <div className="glass-pill coach-source-pill" data-coach-source-chip="true">
            <span className="coach-source-pill-text">Viewing · {source}</span>
            {onRemoveSource && (
              <button
                type="button"
                className="coach-source-remove"
                aria-label="Remove source"
                onClick={onRemoveSource}
              >
                <X size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The count beside Conversations. */
export function ConversationCount({ count }: { count: number }) {
  return <span className={`${styles.count} text-tiny`} aria-hidden="true">{count}</span>;
}
