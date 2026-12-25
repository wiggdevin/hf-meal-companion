"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence } from "motion/react";
import "@/app/jados-coach.css";
import CoachChat from "@/components/CoachChat";
import CoachFrame from "@/components/coach/CoachFrame";
import CoachHeader from "@/components/coach/CoachHeader";
import ConversationPicker from "@/components/coach/ConversationPicker";
import ProgramBuilderPage from "@/components/coach/ProgramBuilderPage";
import ProgramBuilderSlot from "@/components/coach/ProgramBuilderSlot";
import { lazySheet } from "@/components/ui/lazy-sheet";
import Notice from "@/components/ui/Notice";
import { rememberCoachThread, resumeChat, subscribeCoachResume, type Resume } from "@/components/coach/coach-resume";
import { useDockComposerState } from "@/components/coach/use-dock-composer-state";
import { COACH_DOCK_SUBMIT_EVENT } from "@/components/coach/use-dock-submit";
import { beginThreadOpen, beginThreadRead, dropThreadMark, isDeliveredAgain, noteThreads, settleThreadOpen, subscribeUnread,
  useUnreadThreads } from "@/components/coach/unread-threads";
import type { ChatScope } from "@/components/dock/chat-scope";
import { attachSource, useAttachedSource } from "@/components/dock/unsent";
import { draftToProposeResponse, listThreads, writeCache, type ThreadSummary } from "@/lib/coach-client";
import { builderChat, closedBuilderSession, extractSourceTitle, isProgramBuilderIntent, moveBuilderSession,
  OPEN_PROGRAM_BUILDER_EVENT, readBuilderSession, subscribeBuilderSession, writeBuilderSession, type BuilderChat,
  type BuilderSessionState, type ProgramBuilderSource } from "@/lib/coach/program-intent";
import { clearThreadMessages, deleteThread, renameThread } from "@/lib/coach/threads-client";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import type { CoachDraft } from "@/lib/coach/types";
export const CHAT_LIMIT = 8;
export const REVIEW_KIND = "weekly_review";
const CaptureSheet = lazySheet(() => import("@/components/CaptureSheet"), "Log meal");
/** The conversation of Dash: which thread is open, the header over it, and the pages it opens. */
export default function CoachConversation({ scope, onClose }: { scope: ChatScope; onClose: () => void }) {
  const [draft, setDraft] = useState<CoachDraft | null>(null);
  const [resume, setResume] = useState<Resume>({ userId: null, threadId: null, loading: true, error: null });
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [reviews, setReviews] = useState<ThreadSummary[]>([]);
  const [openedKinds, setOpenedKinds] = useState<Record<string, string>>({});
  const [picker, setPicker] = useState<"conversations" | "source" | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [attachedSource, setAttachedSource] = useState<string | null>(null);
  const [viewEpoch, setViewEpoch] = useState(0);
  const [busy, setBusy] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const lastList = useRef(-1), listGeneration = useRef(0), activeUser = useRef<string | null>(null);
  const openAttempts = useRef(new Map<number, { id: string; attempt: number }>());
  const reviewHeading = useRef<HTMLHeadingElement>(null), focusReview = useRef(false);
  const asked = useAttachedSource(), unread = useUnreadThreads(), { thinking = false } = useDockComposerState(true);
  const builder = useSyncExternalStore(subscribeBuilderSession, () => readBuilderSession(resume.threadId), closedBuilderSession);
  const syncBuilder = useCallback((to: BuilderChat | string | null, next: BuilderSessionState) => writeBuilderSession(to, next), []);
  const openBuilder = useCallback((source?: ProgramBuilderSource) => syncBuilder(resume.threadId, {
    open: true, done: false, undone: false, source: source ?? (attachedSource ? { title: attachedSource } : undefined),
  }), [attachedSource, resume.threadId, syncBuilder]);
  useEffect(() => {
    const onOpen = (e: Event) => openBuilder((e as CustomEvent<{ source?: ProgramBuilderSource }>).detail?.source);
    const onSubmit = (e: Event) => {
      const text = (e as CustomEvent<{ text?: unknown }>).detail?.text;
      if (typeof text !== "string" || !text.trim()) return;
      const source = extractSourceTitle(text);
      if (source) setAttachedSource(source);
      if (isProgramBuilderIntent(text)) openBuilder(source ? { title: source } : undefined);
    };
    window.addEventListener(OPEN_PROGRAM_BUILDER_EVENT, onOpen);
    window.addEventListener(COACH_DOCK_SUBMIT_EVENT, onSubmit);
    return () => {
      window.removeEventListener(OPEN_PROGRAM_BUILDER_EVENT, onOpen);
      window.removeEventListener(COACH_DOCK_SUBMIT_EVENT, onSubmit);
    };
  }, [openBuilder]);
  const refreshThreads = useCallback(async (userId: string) => {
    const req = ++listGeneration.current, account = currentAccountOrNull();
    const active = () => activeUser.current === userId && req === listGeneration.current && (!account || isCurrent(account));
    setListLoading(true); setListError(null);
    const started = beginThreadRead();
    try {
      const listed = await listThreads();
      noteThreads(listed, account, started);
      if (active() && started > lastList.current) {
        lastList.current = started;
        const chats = listed.filter((t) => t.kind === "chat");
        setThreads(chats); setReviews(listed.filter((t) => t.kind === REVIEW_KIND));
        setSourceId((s) => (s && !chats.some((t) => t.id === s) ? null : s));
      }
    } catch { if (active()) setListError("Could not refresh conversations."); }
    finally { if (active()) setListLoading(false); }
  }, []);
  const rememberThread = useCallback((id: string | null) => {
    if (!resume.userId || activeUser.current !== resume.userId) return;
    // A new chat gets its id here and its builder card moves with it. Read it now: it can change while an answer is on its way.
    if (id && resume.threadId === null) moveBuilderSession(id);
    rememberCoachThread(resume.userId, id);
    setResume((cur) => (cur.userId === resume.userId ? { ...cur, threadId: id } : cur));
    if (id) void refreshThreads(resume.userId);
  }, [refreshThreads, resume.threadId, resume.userId]);
  useEffect(() => subscribeCoachResume((next) => {
    if (activeUser.current !== next.userId) {
      activeUser.current = next.userId; ++listGeneration.current;
      setDraft(null); setSourceId(null); setAttachedSource(null); setPicker(null); setBusy(false);
      setReviews([]); setOpenedKinds({}); setViewEpoch((e) => e + 1);
    }
    setResume(next);
  }, (listed, userId, all, started) => {
    if (activeUser.current !== userId) return;
    if (started !== undefined) {
      if (started <= lastList.current) return;
      lastList.current = started; noteThreads(all, currentAccountOrNull(), started);
    }
    setThreads(listed);
    if (all) setReviews(all.filter((t) => t.kind === REVIEW_KIND));
  }), [retry]);
  const threadOpened = useCallback((id: string, cleared: boolean, kind?: string) => {
    const opening = openAttempts.current.get(viewEpoch);
    if (opening?.id === id) settleThreadOpen(id, cleared, opening.attempt);
    if (typeof kind === "string") setOpenedKinds((k) => (k[id] === kind ? k : { ...k, [id]: kind }));
  }, [viewEpoch]);
  const show = (id: string | null) => {
    if (!resume.userId) return;
    rememberCoachThread(resume.userId, id);
    setResume((cur) => ({ ...cur, threadId: id })); setViewEpoch((e) => e + 1);
    setDraft(null); setSourceId(null); setAttachedSource(null); setBusy(false);
  };
  useLayoutEffect(() => {
    if (resume.loading || !resume.threadId) return;
    for (const epoch of openAttempts.current.keys()) if (epoch < viewEpoch) openAttempts.current.delete(epoch);
    openAttempts.current.set(viewEpoch, { id: resume.threadId, attempt: beginThreadOpen(resume.threadId) });
  }, [resume.loading, resume.threadId, viewEpoch]);
  const isReview = (id: string | null) => !!id && (openedKinds[id] === REVIEW_KIND || reviews.some((t) => t.id === id));
  const reading = isReview(resume.threadId);
  useEffect(() => {
    const id = resume.threadId;
    if (!reading || busy || !id) return;
    let live = true;
    const check = () => { if (live && isDeliveredAgain(id)) setViewEpoch((e) => e + 1); };
    const stop = subscribeUnread(check); void Promise.resolve().then(check);
    return () => { live = false; stop(); };
  }, [reading, busy, resume.threadId]);
  useEffect(() => {
    if (!reading || !focusReview.current) return;
    focusReview.current = false; reviewHeading.current?.focus({ preventScroll: true });
  }, [reading, viewEpoch]);
  const waitingReview = unread.find((t) => t.kind === REVIEW_KIND && t.id !== resume.threadId);
  const choose = (id: string | null) => {
    if (busy || listLoading || !resume.userId || (id === null && threads.length >= CHAT_LIMIT)) return;
    show(id); setPicker(null);
  };
  const openPicker = (mode: "conversations" | "source") => { setPicker(mode); if (resume.userId) void refreshThreads(resume.userId); };
  const mapBoth = (id: string, fn: (t: ThreadSummary) => ThreadSummary) => {
    setThreads((c) => c.map((t) => (t.id === id ? fn(t) : t)));
    setReviews((c) => c.map((t) => (t.id === id ? fn(t) : t)));
  };
  const forget = (id: string) => writeCache(currentAccountOrNull(), id, { messages: [], actions: [] });
  const deleteChat = async (id: string) => {
    await deleteThread(id); forget(id); dropThreadMark(id);
    const rest = threads.filter((t) => t.id !== id);
    setThreads(rest); setReviews((c) => c.filter((t) => t.id !== id));
    if (sourceId === id) setSourceId(null);
    if (id === resume.threadId) show(resumeChat(rest, null));
  };
  const clearChat = async (id: string) => {
    await clearThreadMessages(id); forget(id); dropThreadMark(id);
    mapBoth(id, (t) => ({ ...t, lastMessageAt: null }));
    if (id === resume.threadId) setViewEpoch((e) => e + 1);
  };
  const renameChat = async (id: string, title: string) => {
    const renamed = await renameThread(id, title); mapBoth(id, (t) => ({ ...t, title: renamed.title }));
  };
  const historySourceTitle = threads.find((t) => t.id === sourceId)?.title ?? null;
  const header = <>
    <CoachHeader scope={scope} thinking={thinking} onClose={onClose} count={threads.length}
      onConversations={() => openPicker("conversations")} onNewThread={() => choose(null)}
      newThreadDisabled={busy || listLoading || !resume.userId || threads.length >= CHAT_LIMIT}
      source={asked?.title ?? attachedSource ?? historySourceTitle}
      onRemoveSource={() => { attachSource(null); setAttachedSource(null); setSourceId(null); }}
      doneLabel={builder.open && builder.done && !builder.undone ? "Added" : null} />
    {reading && <div className="px-4 pb-2">
      <h2 ref={reviewHeading} tabIndex={-1} className="m-0 font-display text-title font-normal outline-none">
        {reviews.find((t) => t.id === resume.threadId)?.title?.trim() || "Weekly review"}
      </h2>
    </div>}
    {waitingReview && <div className="px-4 pb-2">
      <Notice tone="info" title="Your weekly review is ready." action={{ label: "Read it", disabled: busy,
        onClick: () => {
          if (busy || !resume.userId) return;
          setReviews((c) => (c.some((t) => t.id === waitingReview.id) ? c : [...c, { ...waitingReview, lastMessageAt: null }]));
          focusReview.current = true; show(waitingReview.id);
        } }} />
    </div>}
  </>;
  const chat = builderChat(resume.threadId);
  const undoProgram = async () => {
    if (!builder.undo) return;
    const { undid, message, again } = await builder.undo(), undone = undid !== "none";
    if (readBuilderSession(chat) === builder) {
      syncBuilder(chat, { ...builder, done: !undone, undone, partly: undid === "part", undo: again && builder.undo, note: message });
    }
    if (again) throw new Error(message); // The button stays, so it must not say "Undone".
  };
  // Each opening is a page of its own: the last one can still be on its way out, with its answers.
  const building = !!resume.userId && builder.open && !builder.done && !builder.undone, [page, setPage] = useState({ building, nth: 0 });
  if (page.building !== building) setPage({ building, nth: page.nth + (building ? 1 : 0) });
  const closeBuilder = () => syncBuilder(chat, { open: false, done: false, undone: false });
  const programSlot = <ProgramBuilderSlot threadId={resume.threadId} open={builder.open}
    done={builder.done} undone={builder.undone} partly={builder.partly} note={builder.note}
    onUndo={builder.undo && undoProgram}
    onReopen={() => syncBuilder(chat, { open: true, done: false, undone: false, source: builder.source })}
    onClose={closeBuilder} />;
  const notice = <div className="px-4 py-5">
    {resume.loading && <p role="status">Loading your conversation…</p>}
    {resume.error && <Notice tone="error" title={resume.error}
      action={{ label: "Retry loading", onClick: () => setRetry((n) => n + 1) }} />}
  </div>;
  return <>
    {!resume.loading && resume.userId ? <CoachChat key={`${resume.userId}:${viewEpoch}`}
      userId={resume.userId} threadId={resume.threadId} onOpenDraft={setDraft} onThreadSaved={rememberThread}
      header={header} scope={scope} onThreadOpened={threadOpened} programSlot={programSlot}
      onOpenProgramBuilder={() => openBuilder()} historySourceThreadId={sourceId}
      historySourceTitle={historySourceTitle} onOpenHistorySource={() => openPicker("source")}
      onClearHistorySource={() => setSourceId(null)} onBusyChange={setBusy}
      onOpenConversation={(id) => { if (threads.some((t) => t.id === id)) choose(id); else openPicker("conversations"); }} />
      : <CoachFrame header={header} transcript={notice} />}
    <AnimatePresence>
      {building && <ProgramBuilderPage key={`builder-${page.nth}`} threadId={resume.threadId}
        source={builder.source} onClose={closeBuilder}
        onDone={(undo) => syncBuilder(chat, { open: true, done: true, undone: false, source: builder.source, undo })} />}
      {picker && resume.userId && <ConversationPicker key="picker" mode={picker} threads={threads} reviews={reviews}
        currentThreadId={resume.threadId} selectedSourceId={sourceId} busy={busy} loading={listLoading}
        error={listError} limit={CHAT_LIMIT} onNew={() => choose(null)} onClose={() => setPicker(null)}
        onRetry={() => { if (resume.userId) void refreshThreads(resume.userId); }}
        onDelete={deleteChat} onClear={clearChat} onRename={renameChat}
        onSelect={(id) => {
          if (listLoading) return;
          if (isReview(id) && picker === "conversations") { if (!busy) { show(id); setPicker(null); } return; }
          if (!threads.some((t) => t.id === id)) return;
          if (picker === "source") { setSourceId(id); setPicker(null); } else choose(id);
        }} />}
      {draft && resume.userId && <CaptureSheet key="draft" open initialMode="confirm"
        initialDraft={draftToProposeResponse(draft)} onClose={() => setDraft(null)}
        onLogged={() => setDraft(null)} onOpenSearch={() => setDraft(null)} />}
    </AnimatePresence>
  </>;
}
