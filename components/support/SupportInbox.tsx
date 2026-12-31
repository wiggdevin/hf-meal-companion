"use client";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import Segmented, { tabId } from "@/components/Segmented";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import Tag from "@/components/ui/Tag";
import { spring } from "@/lib/design/motion";
import { onAccountGone, onAccountReady } from "@/lib/device/account";
import { formatUnknownError } from "@/lib/errors/user-message";
import { askSupport, SUPPORT_AGAIN } from "@/lib/support/client";
import type { SupportList, SupportMessage } from "@/lib/support/types";

type Show = "open" | "closed";
const PAGE = 30, MOST = 300;
const KIND: Record<SupportMessage["kind"], string> = {
  account_access: "Signing in", billing: "Payment", cancellation: "Cancelling", technical: "Problem with the app", restricted: "Sensitive", unknown: "Other",
};
const CLOSED_BY = { you: "Done by you", reviewer: "Done by another reviewer", email: "Answered by email" };
const whenText = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const wordsOf = (e: unknown) => formatUnknownError(e, { subject: "Messages", fallback: SUPPORT_AGAIN });

function Message({ item, busy, onMove }: { item: SupportMessage; busy: boolean; onMove: () => void }) {
  const present = useIsPresent(), reduce = useReducedMotion(), { closed } = item;
  return <motion.div layout={reduce ? false : "position"} inert={!present} aria-hidden={present ? undefined : true}
    exit={{ opacity: 0, scale: 0.98 }} transition={spring("snappy", reduce)}>
    <CardFrame as="article" title={KIND[item.kind]} titleAs="h2"
      aside={item.urgent && !closed ? <Tag tone="red" size="md">Look at this first</Tag> : undefined}>
      <div className="mt-2 flex flex-col gap-3">
        <p className="m-0 text-caption text-muted">{whenText(item.at)}</p>
        <p className="m-0 whitespace-pre-line break-words text-body text-charcoal">{item.text}</p>
        {item.screen && <p className="m-0 break-words text-caption text-muted">{`Sent from ${item.screen}`}</p>}
        {item.caseRef && <p className="m-0 break-all text-caption text-muted">{`Case: ${item.caseRef}`}</p>}
        {closed && <p className="m-0 text-caption text-muted">{`${CLOSED_BY[closed.by]} · ${whenText(closed.at)}`}</p>}
        <Button size="md" className="self-start" disabled={busy} onClick={onMove}>{closed ? "Open again" : "Done"}</Button>
      </div>
    </CardFrame>
  </motion.div>;
}

/** For the people who look after the messages from Settings. The server answers nobody else here. */
export default function SupportInbox() {
  const [view, setView] = useState<{ show: Show; take: number }>({ show: "open", take: PAGE }), [list, setList] = useState<SupportList | null>(null);
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [reading, setReading] = useState(false);
  const [said, setSaid] = useState<{ title: string; undo?: string; failed?: true } | null>(null);
  const turn = useRef(0), answer = useRef<HTMLDivElement>(null), { show, take } = view;
  const load = useCallback(async () => {
    const mine = ++turn.current;
    setReading(true);
    const next = await askSupport<SupportList>(`?show=${show}&take=${take}`).catch(wordsOf);
    if (turn.current !== mine) return;
    setReading(false);
    // A list that cannot be read again is not shown any more: it may be out of date.
    if (typeof next === "string") { setList(null); setError(next); } else { setList(next); setError(null); }
  }, [show, take]);
  useEffect(() => {
    const ready = onAccountReady(() => { void load(); }), gone = onAccountGone(() => { turn.current += 1; setList(null); setSaid(null); });
    return () => { turn.current += 1; ready(); gone(); };
  }, [load]);
  // The card that was moved goes away, and the answer stands above a long list, so it takes the focus.
  useEffect(() => { if (said) answer.current?.focus(); }, [said]);
  const move = async (id: string, closed: boolean) => {
    if (busy) return;
    const began = turn.current;
    setBusy(true); setSaid(null); setError(null);
    const failed = await askSupport("", { id, closed }).then(() => null, wordsOf);
    setBusy(false);
    if (turn.current !== began) return;
    if (failed) { setSaid({ title: failed, failed: true }); return; }
    setSaid(closed ? { title: "Marked as done.", undo: id } : { title: "It is open again." });
    // Each read is written down on the server, so a message that only leaves the list does not load it again.
    const left = list?.items.filter((item) => item.id !== id) ?? [];
    if (list && left.length < list.items.length && (left.length > 0 || list.total === 1)) setList({ items: left, total: list.total - 1 });
    else await load();
  };
  const again = { label: "Try again", onClick: () => { setSaid((was) => (was?.failed ? null : was)); void load(); } };
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title="Messages" back={{ href: "/settings#account", label: "Settings" }} />
    <p className="m-0 px-1 text-caption text-muted">What people sent from Settings. You do not see who wrote it, and you cannot answer from here. The app notes who reads a message.</p>
    <Segmented label="Messages" panel="support-panel" value={show} options={[{ value: "open", label: "Open" }, { value: "closed", label: "Done" }]}
      onChange={(next) => { if (busy || next === show) return; setView({ show: next, take: PAGE }); setList(null); setSaid(null); setError(null); }} />
    <section id="support-panel" role="tabpanel" aria-labelledby={tabId(show)} aria-busy={busy || reading} className="flex flex-col gap-4">
      {said && <div ref={answer} tabIndex={-1} className="outline-none"><Notice tone={said.failed ? "error" : "success"} title={said.title}
        action={said.failed ? again : said.undo ? { label: "Undo", onClick: () => { void move(said.undo!, false); } } : undefined} /></div>}
      {error && <Notice tone="error" title={error} action={again} />}
      {!list && !error && <p role="status" className="m-0 px-1 text-caption text-muted">Opening…</p>}
      {list?.items.length === 0 && <EmptyState title={show === "open" ? "No open messages" : "Nothing done yet"} body="A message from Settings shows up here." />}
      {/* Nothing moves while a list is on its way: it would bring the message back, or be lost. */}
      <AnimatePresence initial={false}>
        {list?.items.map((item) => <Message key={item.id} item={item} busy={busy || reading} onMove={() => { void move(item.id, !item.closed); }} />)}
      </AnimatePresence>
      {list && list.total > list.items.length && take < MOST
        && <Button variant="secondary" block disabled={busy} onClick={() => setView({ show, take: take + PAGE })}>{`Show more of ${list.total}`}</Button>}
    </section>
  </main>;
}
