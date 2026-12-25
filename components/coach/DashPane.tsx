"use client";
import type { RefObject } from "react";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import CoachConversation from "@/components/coach/CoachConversation";
import CoachHeader from "@/components/coach/CoachHeader";
import DashComposer from "@/components/coach/DashComposer";
import type { ChatScope } from "@/components/dock/chat-scope";
import Notice from "@/components/ui/Notice";
import { COACH_UNAVAILABLE_COPY } from "@/lib/coach/chat-state";
import styles from "./Dash.module.css";

/** Dash: the conversation and the box to ask in. The same on every page and on `/coach`. */
export default function DashPane({ scope, draftRef, onClose }: { scope: ChatScope; draftRef?: RefObject<string>; onClose: () => void }) {
  const { coach } = useCapabilities();
  return <div className={styles.pane}>
    <div className="min-h-0 flex-1">
      {coach ? <CoachConversation scope={scope} onClose={onClose} /> : <>
        <CoachHeader scope={scope} thinking={false} onClose={onClose} />
        <div className="px-4 py-5"><Notice tone="attention" title={COACH_UNAVAILABLE_COPY} /></div></>}
    </div>
    <DashComposer draftRef={draftRef} onClose={onClose} />
  </div>;
}
