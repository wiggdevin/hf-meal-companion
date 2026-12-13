"use client";

import type { ReactNode } from "react";
import CompanionFace, { StateName } from "@/components/dash/DashFace";
import { useDockComposerState } from "./use-dock-composer-state";
import { scopeLabel, type ChatScope } from "@/components/dock/chat-scope";
import { ASSISTANT_NAME } from "@/lib/brand";
import styles from "./CoachHeader.module.css";

/** The page and dock overlay share the current companion and the scope of the next answer. */
export default function CoachHeader({ variant, scope, thinking, trailing }: {
  variant: "page" | "overlay";
  scope: ChatScope;
  thinking: boolean;
  trailing?: ReactNode;
}) {
  const page = variant === "page";
  const expression = useDockComposerState(true).expression ?? (thinking ? "think" : "idle");
  const label = scopeLabel(scope);
  const Title = page ? "h1" : "h2";
  return <div className={`${styles.head} ${page ? "" : styles.compact}`.trim()} data-coach-header={variant}>
    <CompanionFace state={expression} size={page ? 48 : 40} />
    <div className={styles.titles}>
      <Title className={`${styles.title} ${page ? "ground m-0 font-display text-heading-sm font-extrabold leading-none tracking-display-md"
        : "m-0 font-display text-title font-extrabold leading-none tracking-display-md"}`}>{ASSISTANT_NAME}</Title>
      <span className={styles.scope} data-scope={scope.kind}>
        {/* The transcript already announces thinking. Keep the scope visible in the header. */}
        {expression === "idle" || expression === "think"
          ? <span className={styles.scopeDot} data-thinking={expression === "think" || undefined} aria-hidden="true" />
          : <StateName state={expression} />}
        <span className={styles.scopeLabel}>{label}</span>
      </span>
    </div>
    {trailing}
  </div>;
}

/** The count beside Conversations. */
export function ConversationCount({ count }: { count: number }) {
  return <span className={`${styles.count} text-tiny`} aria-hidden="true">{count}</span>;
}
