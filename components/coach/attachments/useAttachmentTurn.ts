"use client";
import { useCallback, useRef, useState, type RefObject } from "react";
import type { CoachShellEvent } from "@/components/coach/attachments/shell-state";
import type { ChatScope } from "@/components/dock/chat-scope";
import type { CoachAttachment } from "@/lib/coach/attachments";
import { builderChat, moveBuilderSession, returnToNewChat } from "@/lib/coach/program-intent";
import type { LogDraftBlockV1 } from "@/lib/coach/ui-blocks";
import { CoachError, NO_CONNECTION_COPY, postAttachmentTurn } from "@/lib/coach-client";
import type { AccountHandle } from "@/lib/device/account";
export type AttachmentSendOptions = { onDispatched?: () => void };
export type CoachShellControls = {
  disabled: boolean; scanDisabled: boolean; retryableAttachmentMessageId: string | null;
  sendText: (text: string) => boolean;
  sendAttachment: (attachment: CoachAttachment, optimisticText: string, opts?: AttachmentSendOptions) => Promise<boolean>;
  retryAttachment: () => Promise<boolean>;
  onBlockStatus: (blockId: string, status: LogDraftBlockV1["status"], entryIds?: string[]) => void;
};
type Pending = { threadId: string | null; messageId: string; attachment: CoachAttachment; optimisticText: string };
export function useAttachmentControls({
  blocked, newTurnBlocked = false, scanBlocked, threadId, tz, scope, account, alive, dispatch,
  onThreadSaved, sendText, onBlockStatus,
}: {
  blocked: boolean; newTurnBlocked?: boolean; scanBlocked: boolean; threadId: string | null;
  tz: string; scope?: ChatScope; account: AccountHandle | null; alive: RefObject<boolean>;
  dispatch: (event: CoachShellEvent) => void; onThreadSaved: (threadId: string | null) => void;
  sendText: (text: string) => boolean; onBlockStatus: CoachShellControls["onBlockStatus"];
}): CoachShellControls {
  const pending = useRef(new Map<string, Pending>()), inFlight = useRef<string | null>(null);
  const [failedMessageId, setFailedMessageId] = useState<string | null>(null);
  const post = useCallback(async (turn: Pending, first: boolean, onDispatched?: () => void) => {
    if ((turn.attachment.kind === "barcode" ? scanBlocked : blocked) || inFlight.current !== null) return false;
    inFlight.current = turn.messageId; const chat = builderChat(turn.threadId);
    dispatch(first ? { type: "send", messageId: turn.messageId, text: turn.optimisticText, attachment: turn.attachment }
      : { type: "attachment_retry" });
    onDispatched?.();
    try {
      const response = await postAttachmentTurn({
        threadId: turn.threadId, messageId: turn.messageId, text: "", attachment: turn.attachment, tz,
        ...(scope ? { scope } : {}),
      } as Parameters<typeof postAttachmentTurn>[0], { account: account ?? undefined });
      if (!alive.current) { if (turn.threadId === null && response.threadId) moveBuilderSession(response.threadId, chat); return false; }
      dispatch({ type: "turn", response }); onThreadSaved(response.threadId);
      pending.current.delete(turn.messageId);
      setFailedMessageId((cur) => (cur === turn.messageId ? null : cur));
      return true;
    } catch (caught) {
      if (!alive.current) { if (turn.threadId === null) returnToNewChat(chat); return false; }
      const err = caught instanceof CoachError ? caught : new CoachError(0, "network", NO_CONNECTION_COPY);
      setFailedMessageId(turn.messageId);
      dispatch({ type: "attachment_error", status: err.status, code: err.code, message: err.message,
        retryAfterSeconds: err.retryAfterSeconds, messageId: turn.messageId });
      return false;
    } finally { inFlight.current = null; }
  }, [account, alive, blocked, dispatch, onThreadSaved, scanBlocked, scope, tz]);
  const sendAttachment = useCallback((attachment: CoachAttachment, optimisticText: string, opts?: AttachmentSendOptions) => {
    if ((attachment.kind === "barcode" ? scanBlocked : blocked) || newTurnBlocked) return Promise.resolve(false);
    const turn = { threadId, messageId: crypto.randomUUID(), attachment, optimisticText };
    pending.current.set(turn.messageId, turn); setFailedMessageId(null);
    return post(turn, true, opts?.onDispatched);
  }, [blocked, newTurnBlocked, post, scanBlocked, threadId]);
  const retryAttachment = useCallback(() => {
    const turn = failedMessageId ? pending.current.get(failedMessageId) : undefined;
    return turn ? post(turn, false) : Promise.resolve(false);
  }, [failedMessageId, post]);
  return { disabled: blocked || newTurnBlocked, scanDisabled: scanBlocked || newTurnBlocked,
    retryableAttachmentMessageId: failedMessageId, sendText, sendAttachment, retryAttachment, onBlockStatus };
}
