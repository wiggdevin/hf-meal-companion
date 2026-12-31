"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Segmented, { tabId } from "@/components/Segmented";
import { getReports, sendDecision, socialErrMsg } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import PageTitle from "@/components/ui/PageTitle";
import Tag from "@/components/ui/Tag";
import { onAccountGone, onAccountReady } from "@/lib/device/account";
import type { ReviewAction, ReviewItem, ReviewList } from "@/lib/social/types";

type Show = "open" | "closed";
const DONE: Record<ReviewAction, string> = {
  keep: "The reports are closed. Nothing changed for its author.", remove: "It is taken down. You can put it back under Decided.",
  suspend: "The account is paused. You can let it back in under Decided.", restore: "People can see it again.",
  readmit: "The account is back in Community.",
};
const dayText = (at: string) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function Report({ item, show, busy, decide }: { item: ReviewItem; show: Show; busy: boolean; decide: (item: ReviewItem, action: ReviewAction) => void }) {
  const { person } = item, urgent = item.reports.some((r) => r.reason === "Minor safety");
  const button = (label: string, action: ReviewAction, danger = false) => <Button key={action} variant={danger ? "danger" : "secondary"} size="md"
    disabled={busy} onClick={() => decide(item, action)}>{label}</Button>;
  return <CardFrame as="article" title={person ? `${item.title} by @${person.handle}` : item.title} titleAs="h2"
    aside={urgent ? <Tag tone="red" size="md">Look at this first</Tag> : undefined}>
    <div className="mt-2 flex flex-col gap-3">
      {item.text && <p className="m-0 whitespace-pre-line break-words text-body text-charcoal">{item.text}</p>}
      {item.mediaUrl && <Disclosure variant="row" size="sm" keepMounted={false} title={item.mediaIsVideo ? "Show the video" : "Show the photo"}>
        {item.mediaIsVideo ? <video controls playsInline preload="metadata" src={item.mediaUrl} poster={item.posterUrl ?? undefined} className="w-full rounded-[16px]" />
          // eslint-disable-next-line @next/next/no-img-element -- a signed link that lives for minutes
          : <img src={item.mediaUrl} alt="What was reported" className="w-full rounded-[16px]" />}
      </Disclosure>}
      <ul aria-label="Reports" className="m-0 flex list-none flex-col gap-1 p-0">
        {item.reports.map((r, i) => <li key={`${r.at}-${i}`} className="break-words text-caption text-charcoal">
          <span className="font-semibold">{r.reason}</span>{r.detail && `: ${r.detail}`}<span className="text-muted">{` · ${dayText(r.at)}`}</span></li>)}
      </ul>
      {item.gone && <p className="m-0 text-caption text-muted">It is no longer there.</p>}
      {person && !person.active && <p className="m-0 text-caption text-muted">This account is paused. Nobody sees its posts.</p>}
      {person?.you ? <Notice tone="attention" title="This is about you. Another reviewer has to decide." />
        : <div className="flex flex-wrap gap-2">
          {show === "open" && button(item.gone ? "Close the report" : "It is fine", "keep")}
          {item.up && button("Take it down", "remove")}
          {item.up === false && button("Put it back", "restore")}
          {person?.active && button("Pause the account", "suspend", true)}
          {person && !person.active && button("Let the account back in", "readmit")}
        </div>}
    </div>
  </CardFrame>;
}

/** For the people who act on reports. The server answers nobody else here. */
export default function ReportReview() {
  const [show, setShow] = useState<Show>("open"), [list, setList] = useState<ReviewList | null>(null);
  const [error, setError] = useState<string | null>(null), [done, setDone] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const turn = useRef(0), said = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try { const next = await getReports(show); if (turn.current === mine) { setList(next); setError(null); } }
    catch (e) { if (turn.current === mine) setError(socialErrMsg(e, "Could not load the reports.")); }
  }, [show]);
  useEffect(() => {
    const ready = onAccountReady(() => { void load(); }), gone = onAccountGone(() => { turn.current += 1; setList(null); });
    return () => { turn.current += 1; ready(); gone(); };
  }, [load]);
  // The card that was decided goes away, so the answer takes the focus.
  useEffect(() => { if (done) said.current?.focus(); }, [done]);
  const decide = async (item: ReviewItem, action: ReviewAction) => {
    if (busy) return;
    setBusy(true); setDone(null); setError(null);
    try { await sendDecision({ targetKind: item.targetKind, targetId: item.targetId, action }); await load(); setDone(DONE[action]); }
    catch (e) { setError(socialErrMsg(e, "Could not save the decision.")); }
    finally { setBusy(false); }
  };
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title="Reports" back={{ href: "/community", label: "Community" }} />
    <Segmented label="Reports" panel="reports-panel" value={show} onChange={(next) => { setShow(next); setList(null); setDone(null); setError(null); }}
      options={[{ value: "open", label: "To decide" }, { value: "closed", label: "Decided" }]} />
    <section id="reports-panel" role="tabpanel" aria-labelledby={tabId(show)} aria-busy={busy} className="flex flex-col gap-4">
      {error && <Notice tone="error" title={error} action={{ label: "Try again", onClick: () => { void load(); } }} />}
      {done && <div ref={said} tabIndex={-1} className="outline-none"><Notice tone="success" title={done} /></div>}
      {!list && !error && <p role="status" className="m-0 px-1 text-caption text-muted">Opening…</p>}
      {list?.items.length === 0 && <EmptyState title={show === "open" ? "Nothing to decide" : "Nothing decided yet"} body="A report from a member shows up here." />}
      {list?.items.map((item) => <Report key={`${item.targetKind}:${item.targetId}`} item={item} show={show} busy={busy} decide={(i, a) => { void decide(i, a); }} />)}
      {list && list.total > list.items.length && <p className="m-0 px-1 text-caption text-muted">
        {show === "open" ? `${list.total - list.items.length} more come up when you decide these.` : `These are the ${list.items.length} newest.`}</p>}
    </section>
  </main>;
}
