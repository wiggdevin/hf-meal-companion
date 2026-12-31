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
const PAGE = 30, MOST = 300;
const DONE: Record<ReviewAction, string> = {
  keep: "The reports are closed. Nothing changed for its author.", remove: "It is hidden now. You can put it back under Decided.",
  suspend: "The account is paused, and what was reported is hidden. You can undo both under Decided.",
  restore: "It is back.", readmit: "The account is back. What was taken down stays hidden until you put it back.",
};
const WAS: Record<ReviewAction, string> = { keep: "Fine", remove: "Taken down", suspend: "Account paused", restore: "Put back", readmit: "Account let back in" };
const dayText = (at: string) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** Behind a tap, because it can be hard to look at. Its link lives for minutes, so one that ran out is asked for again. */
function Media({ item, reload }: { item: ReviewItem; reload: () => void }) {
  const [failed, setFailed] = useState<string | null>(null), fail = () => setFailed(item.mediaUrl), what = item.media;
  if (!what) return null;
  if (!item.mediaUrl || failed === item.mediaUrl) return <Notice tone="attention" title={`The ${what} could not be loaded.`} action={{ label: "Load it again", onClick: reload }} />;
  return <Disclosure variant="row" size="sm" keepMounted={false} title={`Show the ${what}`}>
    {what === "video" ? <video controls playsInline preload="metadata" src={item.mediaUrl} poster={item.posterUrl ?? undefined} onError={fail} className="w-full rounded-[16px]" />
      // eslint-disable-next-line @next/next/no-img-element -- a signed link that lives for minutes
      : <img src={item.mediaUrl} alt="What was reported" onError={fail} className="w-full rounded-[16px]" />}
  </Disclosure>;
}

/** What fits this item. Something that is hidden already can stay so, or come back; "It is fine" would leave it hidden. */
function answers({ up, gone, person, decided }: ReviewItem): [string, ReviewAction][] {
  const open = !decided, active = person?.active !== false, whole = up === null && !gone; // a message or a person: nothing but the account can be hidden
  return [
    ...(open && (gone || (whole ? active : up)) ? [[gone ? "Close the report" : "It is fine", "keep"]] as [string, ReviewAction][] : []),
    ...(up ? [["Take it down", "remove"]] as [string, ReviewAction][] : []),
    ...(up === false ? [...(open ? [["Keep it hidden", "remove"]] : []), ["Put it back", "restore"]] as [string, ReviewAction][] : []),
    ...(person && active ? [["Pause the account", "suspend"]] as [string, ReviewAction][] : []),
    ...(!active ? [...(open && whole ? [["Keep it paused", "suspend"]] : []), ["Let the account back in", "readmit"]] as [string, ReviewAction][] : []),
  ];
}

function Report({ item, busy, decide, reload }: {
  item: ReviewItem; busy: boolean; decide: (item: ReviewItem, action: ReviewAction) => void; reload: () => void;
}) {
  const { person, decided } = item;
  return <CardFrame as="article" title={person ? `${item.title} by @${person.handle}` : item.title} titleAs="h2"
    aside={decided ? <Tag tone="neutral" size="md">{`${WAS[decided.action]} · ${dayText(decided.at)}`}</Tag>
      : item.urgent ? <Tag tone="red" size="md">Look at this first</Tag> : undefined}>
    <div className="mt-2 flex flex-col gap-3">
      {item.earlier.length > 0 && (item.text || !item.gone) && <p className="m-0 text-caption text-muted">
        {`It was changed after a report. ${item.text ? "The newest text:" : "It has no text now."}`}</p>}
      {item.text && <p className="m-0 whitespace-pre-line break-words text-body text-charcoal">{item.text}</p>}
      {item.earlier.map((e) => <div key={e.at} className="flex flex-col gap-1 rounded-[16px] bg-fog p-3">
        <p className="m-0 text-caption text-muted">{`When it was reported on ${dayText(e.at)}, it said:`}</p>
        <p className="m-0 whitespace-pre-line break-words text-body text-charcoal">{e.text}</p>
      </div>)}
      <Media item={item} reload={reload} />
      <ul aria-label="Reports" className="m-0 flex list-none flex-col gap-1 p-0">
        {item.reports.map((r, i) => <li key={`${r.at}-${i}`} className="break-words text-caption text-charcoal"><span className="font-semibold">{r.reason}</span>
          {r.detail && `: ${r.detail}`}{!decided && <span className="text-muted">{` · ${dayText(r.at)}`}</span>}</li>)}
      </ul>
      {(item.gone || item.up === false) && <p className="m-0 text-caption text-muted">{item.gone ? "It is no longer there." : "It is hidden now."}</p>}
      {person && !person.active && <p className="m-0 text-caption text-muted">This account is paused. Nobody sees its posts.</p>}
      {person?.you ? <Notice tone="attention" title="This is about you. Another reviewer has to decide." />
        : <div className="flex flex-wrap gap-2">{answers(item).map(([label, action]) => <Button key={action} size="md" disabled={busy}
          variant={label === "Pause the account" ? "danger" : "secondary"} onClick={() => decide(item, action)}>{label}</Button>)}</div>}
    </div>
  </CardFrame>;
}

/** For the people who act on reports. The server answers nobody else here. */
export default function ReportReview() {
  const [view, setView] = useState<{ show: Show; take: number }>({ show: "open", take: PAGE }), [list, setList] = useState<ReviewList | null>(null);
  const [error, setError] = useState<string | null>(null), [done, setDone] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const turn = useRef(0), said = useRef<HTMLDivElement>(null), { show, take } = view;
  /** Says in words what went wrong. A list that cannot be read again is not shown any more: it may be out of date. */
  const load = useCallback(async (): Promise<string | null> => {
    const mine = ++turn.current;
    const next = await getReports(show, take).catch((e: unknown) => socialErrMsg(e, "Could not load the reports."));
    if (turn.current !== mine) return null;
    if (typeof next === "string") { setList(null); return next; }
    setList(next); return null;
  }, [show, take]);
  const reload = useCallback(() => { void load().then(setError); }, [load]);
  useEffect(() => {
    const ready = onAccountReady(reload), gone = onAccountGone(() => { turn.current += 1; setList(null); });
    return () => { turn.current += 1; ready(); gone(); };
  }, [reload]);
  // The card that was decided goes away, so the answer takes the focus.
  useEffect(() => { if (done) said.current?.focus(); }, [done]);
  const decide = async (item: ReviewItem, action: ReviewAction) => {
    if (busy) return;
    setBusy(true); setDone(null); setError(null);
    const failed = await sendDecision({ targetKind: item.targetKind, targetId: item.targetId, action, ...(!item.decided && { seen: item.reports[0]?.at }) })
      .then(() => null, (e: unknown) => socialErrMsg(e, "Could not save the decision."));
    // Read again also after a failure: a part of the decision may be saved.
    const stale = await load();
    if (!failed) setDone(DONE[action]);
    setError(failed ?? stale); setBusy(false);
  };
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title="Reports" back={{ href: "/community", label: "Community" }} />
    <Segmented label="Reports" panel="reports-panel" value={show} options={[{ value: "open", label: "To decide" }, { value: "closed", label: "Decided" }]}
      onChange={(next) => { if (busy || next === show) return; setView({ show: next, take: PAGE }); setList(null); setDone(null); setError(null); }} />
    <section id="reports-panel" role="tabpanel" aria-labelledby={tabId(show)} aria-busy={busy} className="flex flex-col gap-4">
      {done && <div ref={said} tabIndex={-1} className="outline-none"><Notice tone="success" title={done} /></div>}
      {error && <Notice tone="error" title={error} action={{ label: "Try again", onClick: reload }} />}
      {!list && !error && <p role="status" className="m-0 px-1 text-caption text-muted">Opening…</p>}
      {list?.items.length === 0 && <EmptyState title={show === "open" ? "Nothing to decide" : "Nothing decided yet"} body="A report from a member shows up here." />}
      {list?.items.map((item) => <Report key={`${item.targetKind}:${item.targetId}`} item={item} busy={busy} reload={reload} decide={(i, a) => { void decide(i, a); }} />)}
      {list && list.total > list.items.length && take < MOST
        && <Button variant="secondary" block disabled={busy} onClick={() => setView({ show, take: take + PAGE })}>{`Show more of ${list.total}`}</Button>}
    </section>
  </main>;
}
