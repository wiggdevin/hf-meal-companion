"use client";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, type PanInfo } from "motion/react";
import CompanionFace, { StateName } from "@/components/dash/DashFace";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Fold from "@/components/ui/Fold";
import Notice from "@/components/ui/Notice";
import SearchField from "@/components/ui/SearchField";
import UnreadDot from "@/components/ui/UnreadDot";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { filterThreads, groupThreads, relativeTime, titleOf } from "@/components/coach/conversations/list";
import { SEARCH_MIN, ThreadsUnavailable, TITLE_MAX, searchThreads, type ThreadSearchHit } from "@/lib/coach/threads-client";
import type { ThreadSummary } from "@/lib/coach-client";
import { INSTANT, MORPH, SPRINGS } from "@/lib/design/motion";
import { useUnreadThreads } from "@/components/coach/unread-threads";
import styles from "@/components/coach/conversations/Conversations.module.css";
type Props = {
  mode: "conversations" | "source"; threads: readonly ThreadSummary[];
  reviews?: readonly ThreadSummary[]; currentThreadId: string | null; selectedSourceId: string | null;
  busy: boolean; loading: boolean; error: string | null; limit?: number;
  onSelect: (id: string) => void; onNew: () => void; onClose: () => void; onRetry: () => void;
  onDelete?: (id: string) => Promise<void>; onClear?: (id: string) => Promise<void>;
  onRename?: (id: string, title: string) => Promise<void>;
  search?: (query: string, signal: AbortSignal) => Promise<ThreadSearchHit[]>; now?: () => Date;
};
const REVEAL_PX = 148, DISARM_MS = 6000;
const UNAVAILABLE = "Deleting, clearing and renaming chats arrive with the next update.";
const defaultSearch = (q: string, signal: AbortSignal) => searchThreads(q, { signal });
export function limitLine(count: number, limit: number): string {
  const over = count - limit + 1;
  return over <= 1
    ? `You can keep ${limit} chats. Delete one to start a new chat: swipe it left, or use its … menu.`
    : `You can keep ${limit} chats and have ${count}. Delete ${over} to start a new chat: swipe each left, or use its … menu.`;
}
function marked(snippet: string, query: string): ReactNode {
  const words = query.trim().split(/\s+/).filter((w) => w.length >= 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.length ? snippet.split(new RegExp(`(${words.join("|")})`, "gi"))
    .map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p)) : snippet;
}
function TwoStepButton({ label, armedLabel, doneLabel, run, disabled }: {
  label: string; armedLabel: string; doneLabel: string; run: () => Promise<void>; disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false), status = useButtonStatus();
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), DISARM_MS); return () => clearTimeout(t); }, [armed]);
  return <Button variant="danger" size="sm" disabled={disabled} status={status.status}
    data-armed={armed ? "true" : undefined} errorLabel="Try again" confirmLabel={doneLabel}
    aria-label={armed ? armedLabel : label} onBlur={() => setArmed(false)}
    onClick={() => { if (!armed) { setArmed(true); return; } setArmed(false); void status.run(run); }}>
    <span className={styles.twoStep}>
      <span data-shown={!armed}>{label}</span><span data-shown={armed} aria-hidden={!armed}>{armedLabel}</span>
    </span>
  </Button>;
}
function RenameForm({ initial, onSave, onCancel }: { initial: string; onSave: (t: string) => Promise<void>; onCancel: () => void }) {
  const [value, setValue] = useState(initial), save = useButtonStatus(), field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); }
  };
  const trimmed = value.trim();
  return <form className={styles.rename} onSubmit={(e) => {
    e.preventDefault(); if (trimmed) void save.run(() => onSave(trimmed)).then((r) => { if (r.ok) onCancel(); });
  }}>
    <div className="field"><input ref={field} className="field-input" aria-label="Chat name" value={value} maxLength={TITLE_MAX}
      enterKeyHint="done" autoComplete="off" onChange={(e) => setValue(e.target.value)} onKeyDown={onKeyDown} /></div>
    <div className="flex justify-end gap-2">
      <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      <Button type="submit" variant="primary" size="sm" disabled={!trimmed} status={save.status} confirmLabel="Saved">Save</Button>
    </div>
  </form>;
}
function Row({ thread, time, current, disabled, manageable, snippet, onOpen, actions, unread = false }: {
  thread: ThreadSummary; time: string; current: boolean; disabled: boolean; manageable: boolean;
  snippet?: ReactNode; onOpen: () => void; unread?: boolean;
  actions?: { onDelete: () => Promise<void>; onClear: () => Promise<void>; onRename: (t: string) => Promise<void> };
}) {
  const reduce = useReducedMotion(), title = titleOf(thread), x = useMotionValue(0), dragged = useRef(false);
  const [revealed, setRevealed] = useState(false), [menu, setMenu] = useState(false), [renaming, setRenaming] = useState(false);
  const settle = (open: boolean) => { setRevealed(open); animate(x, open ? -REVEAL_PX : 0, reduce ? { duration: 0 } : SPRINGS.snappy); };
  const dragEnd = (_: unknown, info: PanInfo) => {
    settle(x.get() < -REVEAL_PX / 2 || info.velocity.x < -400); setTimeout(() => { dragged.current = false; }, 0);
  };
  if (renaming && actions) return <div className={styles.row}>
    <RenameForm initial={thread.title ?? ""} onSave={actions.onRename} onCancel={() => setRenaming(false)} />
  </div>;
  return <>
    <div className={styles.row}>
      {actions && <div className={styles.behind} style={{ width: REVEAL_PX }} inert={!revealed}>
        <TwoStepButton label="Delete" armedLabel="Delete for good" doneLabel="Deleted" run={actions.onDelete} disabled={!manageable} />
      </div>}
      <motion.div className={styles.face} style={{ x }} data-current={current ? "true" : undefined}
        data-unread={unread ? "true" : undefined} drag={manageable && actions ? "x" : false} dragDirectionLock dragMomentum={false}
        dragElastic={0.08} dragConstraints={{ left: -REVEAL_PX, right: 0 }}
        onDragStart={() => { dragged.current = true; }} onDragEnd={dragEnd}>
        <button type="button" className={`tap ${styles.open}`} disabled={disabled} aria-current={current ? "true" : undefined}
          onClick={() => { if (!dragged.current) { if (revealed) settle(false); else onOpen(); } }}>
          <span className={styles.line}>
            <UnreadDot show={unread} className={styles.unread} />{unread && <span className="sr-only">New: </span>}
            <span className={`${styles.title} text-caption font-medium`}>{title}</span>
            <span className={`${styles.time} text-tiny`}>{time}</span>
          </span>
          {snippet && <span className={`${styles.snippet} text-tiny`}>{snippet}</span>}
        </button>
        {actions && <Button variant="ghost" shape="circle" aria-label={`More for ${title}`} aria-expanded={menu}
          disabled={!manageable} onClick={() => { settle(false); setMenu((o) => !o); }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
          </svg>
        </Button>}
      </motion.div>
    </div>
    <AnimatePresence initial={false}>{menu && actions && <Fold key="menu">
      <div className={styles.menu} role="group" aria-label={`Actions for ${title}`}>
        <Button variant="secondary" size="sm" onClick={() => { setMenu(false); setRenaming(true); }}>Rename</Button>
        <TwoStepButton label="Clear messages" armedLabel="Clear for good" doneLabel="Cleared" run={actions.onClear} />
        <TwoStepButton label="Delete" armedLabel="Delete for good" doneLabel="Deleted" run={actions.onDelete} />
      </div>
    </Fold>}</AnimatePresence>
  </>;
}
function useServerSearch(query: string, search: NonNullable<Props["search"]>) {
  const [hits, setHits] = useState<{ query: string; rows: ThreadSearchHit[] } | null>(null);
  const [state, setState] = useState<"idle" | "searching" | "unavailable" | "failed">("idle");
  const q = query.trim();
  useEffect(() => {
    if (q.length < SEARCH_MIN) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setState("searching");
      void search(q, ctrl.signal).then((rows) => { if (!ctrl.signal.aborted) { setHits({ query: q, rows }); setState("idle"); } })
        .catch((err) => { if (!ctrl.signal.aborted) setState(err instanceof ThreadsUnavailable ? "unavailable" : "failed"); });
    }, 250);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [q, search]);
  const active = q.length >= SEARCH_MIN;
  return { hits: active && hits?.query === q ? hits.rows : [], state: active ? state : "idle" };
}
export default function ConversationPicker({
  mode, threads, reviews = [], currentThreadId, selectedSourceId, busy, loading, error,
  onSelect, onNew, onClose, onRetry, limit = 8, onDelete, onClear, onRename, search = defaultSearch, now = () => new Date(),
}: Props) {
  const sourceMode = mode === "source", reduce = useReducedMotion(), list = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState(""), [notice, setNotice] = useState<string | null>(null), [roomAsked, setRoomAsked] = useState(false);
  const server = useServerSearch(sourceMode ? "" : query, search), atLimit = threads.length >= limit;
  const options = sourceMode ? threads.filter((t) => t.id !== currentThreadId) : threads;
  const unread = new Set(useUnreadThreads().map((t) => t.id));
  const reviewRows = sourceMode ? [] : filterThreads(reviews, query);
  const rows = useMemo(() => {
    const titled = filterThreads(options, query), seen = new Set(titled.map((t) => t.id));
    return [...titled, ...server.hits.map((h) => options.find((t) => t.id === h.threadId))
      .filter((t): t is ThreadSummary => !!t && !seen.has(t.id))];
  }, [options, query, server.hits]);
  const snippets = new Map(server.hits.map((h) => [h.threadId, h.matches[0]?.snippet])), at = now();
  const guarded = (action: () => Promise<void>) => async () => {
    setNotice(null);
    try { await action(); } catch (caught) {
      setNotice(caught instanceof ThreadsUnavailable ? UNAVAILABLE
        : caught instanceof Error ? caught.message : "That did not save. Try again.");
      throw caught;
    }
  };
  const renderSection = (heading: string, items: readonly ThreadSummary[], allowSource = false) => (
    <section key={heading} className={styles.group}>
      <h3 className="m-0 px-1 text-overline uppercase text-muted">{heading}</h3>
      <ul className={styles.list}><AnimatePresence initial={false}>
        {items.map((thread) => <motion.li key={thread.id} className={styles.item}
          exit={{ height: 0, opacity: 0, transition: reduce ? INSTANT : MORPH.frame }}>
          {allowSource ? <button type="button" className={`tap ${styles.open}`} disabled={busy || loading}
            aria-pressed={selectedSourceId === thread.id} data-selected={selectedSourceId === thread.id ? "true" : undefined}
            onClick={() => onSelect(thread.id)}>
            <span className={styles.line}>
              <span className={`${styles.title} text-caption font-medium`}>{titleOf(thread)}</span>
              <span className={`${styles.time} text-tiny`}>{relativeTime(thread, at)}</span>
            </span>
          </button> : <Row thread={thread} time={relativeTime(thread, at)} current={thread.id === currentThreadId}
            disabled={busy || loading} unread={unread.has(thread.id)}
            manageable={!!onDelete && !(busy && thread.id === currentThreadId)}
            snippet={snippets.get(thread.id) ? marked(snippets.get(thread.id)!, query) : undefined}
            onOpen={() => onSelect(thread.id)} actions={{
              onDelete: guarded(() => onDelete?.(thread.id) ?? Promise.resolve()),
              onClear: guarded(() => onClear?.(thread.id) ?? Promise.resolve()),
              onRename: (t) => guarded(() => onRename?.(thread.id, t) ?? Promise.resolve())(),
            }} />}
        </motion.li>)}
      </AnimatePresence></ul>
    </section>
  );
  const newChat = () => {
    if (!atLimit) { onNew(); return; }
    setRoomAsked(true); list.current?.focus({ preventScroll: true }); list.current?.scrollIntoView?.({ block: "nearest" });
  };
  return <Sheet title={sourceMode ? "Ask from history" : "Conversations"} onClose={onClose}
    subtitle={sourceMode ? "Choose one saved conversation for your next question." : "Tap to open. Swipe left to delete."}>
    <div className="flex min-w-0 flex-col gap-4">
      {!sourceMode && <div className="flex flex-col gap-2">
        <Button variant={atLimit ? "secondary" : "primary"} block disabled={busy || loading}
          aria-describedby={atLimit ? "conversation-limit" : undefined} onClick={newChat}>
          {atLimit ? "New chat · make room first" : "New chat"}
        </Button>
        {atLimit && !roomAsked && <p id="conversation-limit" className={`${styles.limit} text-tiny`}>{limitLine(threads.length, limit)}</p>}
        {atLimit && roomAsked && <div id="conversation-limit"><Notice tone="attention" title="Delete a chat to make room">
          {limitLine(threads.length, limit)}</Notice></div>}
      </div>}
      {!sourceMode && <SearchField value={query} onValueChange={setQuery} label="Search chats" />}
      {busy && <p role="status" className="m-0 text-caption text-graphite">Finishing this reply…</p>}
      {error && <Notice tone="error" title={error} action={{ label: "Retry", onClick: onRetry }} />}
      {notice && <Notice tone="attention" title={notice} onDismiss={() => setNotice(null)} />}
      {server.state === "searching" && <div role="status" className="dash-research">
        <CompanionFace size={30} state="search" /><StateName state="search" />
      </div>}
      {loading && <p role="status" className="m-0 text-caption text-graphite">Loading conversations…</p>}
      {server.state === "unavailable" && <p className="m-0 text-tiny text-muted">
        Searching inside messages arrives with the next update. Titles are searched.</p>}
      {server.state === "failed" && <p className="m-0 text-tiny text-muted">Message search did not answer. Titles are searched.</p>}
      {sourceMode && <Button variant={selectedSourceId === currentThreadId ? "primary" : "secondary"} block
        disabled={!currentThreadId || busy || loading} aria-pressed={selectedSourceId === currentThreadId}
        onClick={() => currentThreadId && onSelect(currentThreadId)}>This conversation</Button>}
      <div ref={list} tabIndex={-1} role="group" className="flex min-w-0 flex-col gap-4 outline-none" aria-label="Saved conversations">
        {reviewRows.length > 0 && renderSection("Reviews", reviewRows)}
        {groupThreads(rows, at).map((s) => renderSection(s.group, s.threads, sourceMode))}
        {!rows.length && !reviewRows.length && !loading && <Notice tone="neutral" title={query.trim()
          ? `No chats match “${query.trim()}”.` : sourceMode ? "No other saved conversations yet." : "No saved conversations yet."} />}
      </div>
    </div>
  </Sheet>;
}
