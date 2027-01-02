"use client";

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import RoutineControls from "./RoutineSharing";
import type { RoutineSharing } from "@/lib/coach/types";
import { coachExpression } from "@/components/dash/coach-expression";
import CoachComposedCard from "@/components/CoachComposedCard";
import CoachSuggestions from "@/components/CoachSuggestions";
import bubble from "@/components/CoachMessage.module.css";
import { workingCopy } from "@/components/WorkingLine";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import Thinking from "@/components/ui/Thinking";
import CoachFrame from "@/components/coach/CoachFrame";
import DashStart from "@/components/coach/DashStart";
import ShellComposedCards from "@/components/coach/ShellComposedCards";
import Transcript, { type TranscriptHandle } from "@/components/coach/Transcript";
import { useAttachmentControls, type CoachShellControls } from "@/components/coach/attachments/useAttachmentTurn";
import { nextCoachShellState, type CoachShellEvent, type CoachShellState } from "@/components/coach/attachments/shell-state";
import { useCoachUndo } from "@/components/coach/use-coach-undo";
import { useBroadcastDockComposerState } from "@/components/coach/use-dock-composer-state";
import { useCoachDockSubmit } from "@/components/coach/use-dock-submit";
import type { ChatScope } from "@/components/dock/chat-scope";
import { doubtBlock } from "@/lib/capture/unchecked";
import { applyCoachAction } from "@/lib/coach/apply-client";
import type { CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import { asksAboutAnotherConversation, COMPOSER_OFFLINE_COPY, initialChatState, localDate, nextChatState, type ChatAction,
  type ChatMessage } from "@/lib/coach/chat-state";
import { builderChat, leaveNewChat, moveBuilderSession, returnToNewChat, type BuilderChat } from "@/lib/coach/program-intent";
import { carriedCode, turnErrorView, turnFailureMessage } from "@/lib/coach/turn-error";
import { CoachError, fetchOlder, getThread, NO_CONNECTION_COPY, postTurn, readCache, recentEntriesFor,
  writeCache } from "@/lib/coach-client";
import { HISTORY_PAGE_SIZE, oldestMessageSeq, pageMayHaveOlder, prependMessages } from "@/lib/coach/thread-history";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import type { CoachDraft, CoachTurnRequest } from "@/lib/coach/types";
import { scopeDate } from "@/lib/coach/scope";
import { readShownDay } from "@/lib/coach/shown-day-client";
import { readTrainingPlan } from "@/lib/coach/training-plan-client";
import { loadStore } from "@/lib/store";
export { default as CoachFrame } from "@/components/coach/CoachFrame";
export { COMPOSER_OFFLINE_COPY };
export const DRAFT_CHECKING_COPY = "Checking this answer";
export type CoachShellProps = {
  userId: string; threadId: string | null;
  onOpenDraft: (draft: CoachDraft) => void; onThreadSaved: (threadId: string | null) => void;
  header?: ReactNode; toolbar?: ReactNode | ((controls: CoachShellControls) => ReactNode);
  renderExtras?: (message: ChatMessage, controls: CoachShellControls, messages: readonly ChatMessage[],
    applyAction: (action: CoachAction) => void, sendText: (text: string) => boolean,
    rules: RulesStamp | undefined) => ReactNode;
  historySourceThreadId?: string | null; historySourceTitle?: string | null;
  onOpenHistorySource?: () => void; onClearHistorySource?: () => void;
  onBusyChange?: (busy: boolean) => void; scope?: ChatScope;
  onThreadOpened?: (threadId: string, cleared: boolean, kind?: string) => void;
};
export const nextPendingAction = (actions: ChatAction[]) => actions.find((a) => a.status === "pending");
export function CoachComposedCards({ meals, tz, onAction, newId, now }: {
  meals: readonly ComposedMeal[]; tz: string; onAction: (a: CoachAction, i: number) => void;
  newId?: () => string; now?: () => Date;
}) {
  return <>{meals.map((meal, i) => <CoachComposedCard key={`${meal.anchorProtein ?? meal.wish}-${i}`}
    meal={meal} tz={tz} onAction={(a) => onAction(a, i)} newId={newId} now={now} />)}</>;
}
export function CoachErrorNotice({ message, detail, retryable, onRetry }: {
  message: string; detail?: string; retryable: boolean; onRetry: () => void;
}) {
  return <Notice tone="error" title={message} className="mx-3"
    action={retryable ? { label: "Try again", onClick: onRetry } : undefined}>{detail}</Notice>;
}
export function threadRestoreFailure(error: unknown): "missing" | "denied" | "transient" {
  if (error instanceof CoachError) {
    if (error.status === 401 || error.status === 403) return "denied";
    if (error.status === 404 || error.status === 410) return "missing";
  }
  return "transient";
}
function RestoreNotice({ error, restoring, onStart, onRetry }: {
  error: "missing" | "denied" | "transient"; restoring: boolean; onStart: () => void; onRetry: () => void;
}) {
  if (error === "denied") return <Notice tone="error" title="Sign in to read your conversation.">
    <a className="tap underline" href="/sign-in?next=/coach">Sign in</a>
  </Notice>;
  return error === "missing"
    ? <Notice tone="error" title="This conversation is no longer available."
        action={{ label: "Start a new conversation", onClick: onStart }} />
    : <Notice tone="error" title="Could not refresh saved messages. Your saved copy is shown."
        action={{ label: "Retry loading", disabled: restoring, onClick: onRetry }} />;
}
function initialShellState({ threadId }: { threadId: string | null; userId: string }) {
  const base = initialChatState(threadId);
  if (!threadId) return base as CoachShellState;
  const cached = readCache(currentAccountOrNull(), threadId);
  // Until the server answers, no food on the phone's saved copy is said to be fine.
  const messages = cached.messages.map((m) => m.blocks ? { ...m, blocks: m.blocks.map(doubtBlock) } : m);
  return nextChatState(base, { type: "restore", messages, actions: cached.actions }) as CoachShellState;
}
function DraftBubble({ draft }: { draft: string }) {
  const writing = draft.trim() !== "";
  return <div className="flex justify-start">
    <span className={`${bubble.theirs} flex max-w-[82%] flex-col gap-2 px-4 py-3`} data-draft={writing ? "true" : undefined}>
      {writing && <span aria-hidden="true"
        className="m-0 whitespace-pre-wrap break-words text-caption font-normal leading-label-md text-muted">{draft}</span>}
      <Thinking size="compact" label={writing ? DRAFT_CHECKING_COPY : workingCopy("sent")} />
    </span>
  </div>;
}
export default function CoachShell({
  userId, threadId, onOpenDraft, onThreadSaved, header, toolbar, renderExtras,
  historySourceThreadId, historySourceTitle, onOpenHistorySource, onClearHistorySource,
  onBusyChange, scope, onThreadOpened,
}: CoachShellProps) {
  const [state, dispatch] = useReducer(nextCoachShellState, { threadId, userId }, initialShellState);
  const [account] = useState(currentAccountOrNull);
  const [tz] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [restoring, setRestoring] = useState(!!threadId);
  const [restoreId, setRestoreId] = useState(threadId);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [restoreError, setRestoreError] = useState<"missing" | "denied" | "transient" | null>(null);
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(() => threadId
    ? pageMayHaveOlder(readCache(account, threadId).messages, HISTORY_PAGE_SIZE) : false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [followVersion, setFollowVersion] = useState(0);
  const [draft, setDraft] = useState("");
  const sendFeedback = useActionFeedback();
  const baseRun = sendFeedback.run;
  const runSendFeedback = useCallback(<T,>(op: () => Promise<T>, carried: string | null = null) =>
    baseRun(op, { kind: "commit", failureMessage: (e) =>
      turnFailureMessage(e instanceof CoachError ? e : null, NO_CONNECTION_COPY, carried) }), [baseRun]);
  const draftTurn = useRef<string | null>(null), transcript = useRef<TranscriptHandle>(null);
  const olderInFlight = useRef(false), olderPageCommitted = useRef(false), alive = useRef(true);
  const actionInFlight = useRef<string | null>(null);
  const followDispatch = useCallback((event: CoachShellEvent) => {
    transcript.current?.captureBeforeUpdate(event.type === "send" || event.type === "restore" || event.type === "reset");
    dispatch(event); setFollowVersion((v) => v + 1);
  }, []);
  const firstAnswerDue = useRef<BuilderChat | null>(null);
  useEffect(() => { firstAnswerDue.current = state.typing && state.threadId === null ? builderChat(null) : null; }, [state.typing, state.threadId]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (firstAnswerDue.current) leaveNewChat(firstAnswerDue.current); }; }, []);
  useEffect(() => {
    const entry = nextPendingAction(state.actions);
    if (!entry || actionInFlight.current !== null) return;
    actionInFlight.current = entry.action.actionId;
    const settle = (res: Awaited<ReturnType<typeof applyCoachAction>>) => {
      if (!alive.current) return;
      dispatch(res.status === "applied"
        ? { type: "action_applied", actionId: entry.action.actionId, token: res.token,
            ...(res.nutritionUnchecked ? { nutritionUnchecked: true } : {}),
            ...(res.notices?.length ? { notices: res.notices } : {}) }
        : { type: "action_failed", actionId: entry.action.actionId, reason: res.reason, askConfirm: res.askConfirm });
    };
    void applyCoachAction(entry.action, {
      owner: account?.userId ?? null, rules: entry.rules ?? null, tz, fastPath: entry.fastPath, threadId: state.threadId, messageId: entry.messageId,
      ...(entry.source ? { source: entry.source } : {}), confirmed: entry.confirmed, named: entry.named, onSettled: settle,
      deleted: state.actions.flatMap((a) => (a.messageId === entry.messageId && a.status === "applied" && a.token?.kind === "delete_entry" ? [a.token] : [])),
    }).then(settle).catch((err: unknown) => {
      if (alive.current) dispatch({ type: "action_failed", actionId: entry.action.actionId,
        reason: err instanceof Error ? err.message : "That did not save." });
    }).finally(() => { actionInFlight.current = null; });
  }, [state.actions, state.threadId, tz, account]);
  useEffect(() => {
    const sync = () => dispatch({ type: "connection", online: navigator.onLine });
    sync();
    window.addEventListener("online", sync); window.addEventListener("offline", sync);
    return () => { window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, []);
  useEffect(() => {
    if (!restoreId) return;
    let current = true;
    void getThread(restoreId, { limit: HISTORY_PAGE_SIZE }).then((res) => {
      onThreadOpened?.(restoreId, res.cleared !== false, res.thread?.kind);
      if (!current) return;
      setOlderMessages([]); setOlderError(null); followDispatch({ type: "restore", messages: res.messages });
      setHasOlder(pageMayHaveOlder(res.messages, HISTORY_PAGE_SIZE)); setRestoreError(null);
    }).catch((err: unknown) => {
      onThreadOpened?.(restoreId, false);
      if (!current) return;
      const kind = threadRestoreFailure(err); setRestoreError(kind);
      if (kind !== "transient") {
        if (account === null || isCurrent(account)) writeCache(account, restoreId, { messages: [], actions: [] });
        followDispatch({ type: "reset" }); onThreadSaved(null);
      }
    }).finally(() => { if (current) setRestoring(false); });
    return () => { current = false; };
  }, [restoreId, restoreAttempt, userId, onThreadSaved, onThreadOpened, followDispatch, account]);
  useEffect(() => {
    if (!restoring && state.threadId && (account === null || isCurrent(account))) {
      writeCache(account, state.threadId, { messages: state.messages, actions: state.actions });
    }
  }, [restoring, state.threadId, state.messages, state.actions, account]);
  const messages = prependMessages(state.messages, olderMessages);
  const loadOlder = useCallback(async () => {
    const before = state.threadId && !olderInFlight.current && hasOlder ? oldestMessageSeq(messages) : null;
    if (!state.threadId || before === null) return;
    olderInFlight.current = true; transcript.current?.capturePrependAnchor();
    setLoadingOlder(true); setOlderError(null);
    try {
      const page = await fetchOlder(state.threadId, before, HISTORY_PAGE_SIZE);
      transcript.current?.capturePrependAnchor(); olderPageCommitted.current = true;
      setOlderMessages((cur) => prependMessages(cur, page.messages));
      setHasOlder(pageMayHaveOlder(page.messages, HISTORY_PAGE_SIZE));
    } catch {
      transcript.current?.cancelPrependAnchor();
      if (alive.current) setOlderError("Couldn’t load earlier messages.");
    } finally { olderInFlight.current = false; if (alive.current) setLoadingOlder(false); }
  }, [hasOlder, messages, state.threadId]);
  useLayoutEffect(() => {
    if (!olderPageCommitted.current) return;
    olderPageCommitted.current = false; transcript.current?.restorePrependAnchor();
    const scroller = transcript.current?.getScroller();
    if (hasOlder && scroller && scroller.scrollTop <= 200) void loadOlder();
  }, [hasOlder, loadOlder, olderMessages]);
  const [unresolvedFirstTurn, inlineDetail, toastDetail] =
    turnErrorView(state.threadId, state.retryable, state.pendingMessageId, state.errorCode);
  const [sharing,share]=useState<{epoch?:number;thread:string|null;fields:RoutineSharing}|null>(null);
  const routineSharing=sharing && sharing.epoch===account?.epoch && sharing.thread===state.threadId ? sharing.fields : undefined;
  const send = useCallback((text: string, retryOf?: string | null): boolean => {
    if (restoring || restoreError || state.typing || state.composerDisabled) return false;
    if (unresolvedFirstTurn && retryOf !== state.pendingMessageId) return false;
    if (onOpenHistorySource && !historySourceThreadId && asksAboutAnotherConversation(text)) {
      onOpenHistorySource(); return false;
    }
    const messageId = retryOf ?? crypto.randomUUID(), chat = builderChat(state.threadId);
    setDraft(""); draftTurn.current = messageId; followDispatch({ type: "send", messageId, text });
    const clearDraft = () => { if (draftTurn.current === messageId) setDraft(""); };
    void (async () => {
      try {
        const now = new Date();
        const shownDay = account ? await readShownDay(account, scopeDate(scope) ?? localDate(tz, now)) : undefined;
        const trainingPlan = account ? readTrainingPlan(account, localDate(tz, now)) : undefined;
        const request: CoachTurnRequest & { historySourceThreadId?: string } = {
          threadId: state.threadId, messageId, text, now: now.toISOString(), tz, showsMemory: true, confirmsLogs: true,
          ...(routineSharing&&Object.values(routineSharing).some(Boolean)?{routineSharing}:{}),
          recentEntries: recentEntriesFor(localDate(tz, now), tz, loadStore),
          ...(shownDay ? { shownDay } : {}), ...(trainingPlan ? { trainingPlan } : {}), ...(historySourceThreadId ? { historySourceThreadId } : {}), ...(scope ? { scope } : {}),
        };
        const onDraft = (next: string) => {
          if (!alive.current || draftTurn.current !== messageId) return;
          transcript.current?.captureBeforeUpdate(); setDraft(next); setFollowVersion((v) => v + 1);
        };
        const res = await runSendFeedback(() => postTurn(request, { onDraft, account: account ?? undefined }),
          carriedCode(state.pendingMessageId, state.errorCode, messageId));
        if(alive.current && !request.threadId && res.ok && routineSharing)share(prev=>prev?.fields===routineSharing?{...prev,thread:res.value.threadId}:prev);
        if (!alive.current && request.threadId === null) return void (res.ok && res.value.threadId ? moveBuilderSession(res.value.threadId, chat) : returnToNewChat(chat));
        if (!alive.current) return;
        clearDraft(); if (!res.ok) throw res.error;
        followDispatch({ type: "turn", response: res.value }); onThreadSaved(res.value.threadId);
        if (historySourceThreadId) onClearHistorySource?.();
      } catch (caught) {
        if (!alive.current) return; clearDraft();
        const err = caught instanceof CoachError ? caught : new CoachError(0, "network", NO_CONNECTION_COPY);
        followDispatch({ type: "error", status: err.status, code: err.code,
          message: err.message, retryAfterSeconds: err.retryAfterSeconds, messageId });
      }
    })();
    return true;
  }, [account, routineSharing, followDispatch, historySourceThreadId, onClearHistorySource, onOpenHistorySource,
    onThreadSaved, restoreError, restoring, runSendFeedback, scope, state, tz, unresolvedFirstTurn]);
  useCoachDockSubmit(send, !restoring && !restoreError && !state.typing && !state.composerDisabled);
  const turnBlocked = state.composerDisabled || restoring || state.typing || !!restoreError;
  const composerOff = turnBlocked || unresolvedFirstTurn;
  const controls = useAttachmentControls({
    account, blocked: turnBlocked, newTurnBlocked: unresolvedFirstTurn,
    scanBlocked: restoring || state.typing || !!restoreError, threadId: state.threadId, tz, scope, alive,
    dispatch: followDispatch, onThreadSaved, sendText: send,
    onBlockStatus: (blockId, status, entryIds) => followDispatch({ type: "block_status", blockId, status, entryIds }),
  });
  const { undo, shown: shownActions } = useCoachUndo({
    account, threadId: state.threadId, ready: !restoring, reloadKey: restoreAttempt,
    alive, dispatch, messages, actions: state.actions,
  });
  const busy = restoring || state.typing || shownActions.some((e) => e.status === "pending" || e.status === "undoing");
  const retryFailed = () => void (controls.retryableAttachmentMessageId !== null
    && controls.retryableAttachmentMessageId === state.pendingMessageId
    ? controls.retryAttachment() : send(state.pendingText, state.pendingMessageId));
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useBroadcastDockComposerState({
    disabled: composerOff, scanDisabled: controls.scanDisabled, offline: state.composerDisabled, thinking: state.typing,
    expression: restoreError ? "error" : restoring ? "idle" : coachExpression(state, shownActions, sendFeedback.phase === "success"),
    sendFeedbackState: sendFeedback.controlProps["data-feedback-state"], sendFeedbackClassName: sendFeedback.controlProps.className,
  });
  return <CoachFrame header={header}
    transcript={<Transcript ref={transcript} messages={messages} actions={shownActions} contentVersion={followVersion}
      hasOlder={hasOlder} loadingOlder={loadingOlder} onLoadOlder={() => void loadOlder()} onUndo={(e) => void undo(e)}
      onRetryAction={(actionId) => dispatch({ type: "action_retry", actionId })}
      onAnswerAction={(actionId, confirm, named) => dispatch(confirm ? { type: "action_confirm", actionId, named } : { type: "action_dismiss", actionId })}
      historyError={olderError} onRetryHistory={() => void loadOlder()}
      renderExtras={renderExtras ? (m) => renderExtras(m, controls, messages,
        (action) => dispatch({ type: "compose_action", action, messageId: m.id }),
        (text) => send(text), state.rulesByMessage?.[m.id]) : undefined}>
      {!restoring && !restoreError && <DashStart scope={scope} send={send} disabled={composerOff} tz={tz}
        empty={!messages.length && !shownActions.length && (!state.error || state.error === COMPOSER_OFFLINE_COPY)} />}
      {restoring && <p role="status">Loading saved messages…</p>}
      {restoreError && <RestoreNotice error={restoreError} restoring={restoring}
        onStart={() => { setRestoreId(null); setRestoreError(null); setOlderMessages([]); setHasOlder(false);
          followDispatch({ type: "reset" }); }}
        onRetry={() => { setRestoring(true); setRestoreAttempt((n) => n + 1); }} />}
      {state.typing && <DraftBubble draft={draft} />}
      <CoachSuggestions suggestions={state.suggestions} draft={state.draft} onOpenDraft={onOpenDraft} />
      <ShellComposedCards composed={state.composed} messages={state.messages} blocksShown={!!renderExtras} tz={tz}
        onAction={(action, cardIndex, messageId) => dispatch({ type: "compose_action", action, cardIndex, messageId })} />
      {state.error && !sendFeedback.notice && <CoachErrorNotice message={state.error}
        retryable={state.retryable} detail={inlineDetail} onRetry={retryFailed} />}
    </Transcript>}
    composer={<div className="flex flex-col gap-2 px-4 pb-2">
      {account&&!scope&&<RoutineControls disabled={!!busy||composerOff} value={routineSharing??{}} change={fields=>share({epoch:account.epoch,thread:state.threadId,fields})}/>}
      {onOpenHistorySource && <div className="flex min-w-0 flex-wrap gap-2">
        <Button variant="tertiary" size="sm" onClick={onOpenHistorySource} disabled={busy}>Ask from history</Button>
        {historySourceThreadId && <Button variant="tertiary" size="sm" onClick={onClearHistorySource}
          disabled={busy} aria-label="Remove history source" className="max-w-full">
          <span className="truncate">Using {historySourceTitle
            || (historySourceThreadId === state.threadId ? "this conversation" : "saved conversation")} · Remove</span>
        </Button>}
      </div>}
      {typeof toolbar === "function" ? toolbar(controls) : toolbar}
      <ActionFeedbackToast notice={sendFeedback.notice} onDismiss={sendFeedback.dismiss} detail={toastDetail}
        action={state.error && state.retryable ? { label: "Try again", action: retryFailed } : undefined} />
    </div>} />;
}
