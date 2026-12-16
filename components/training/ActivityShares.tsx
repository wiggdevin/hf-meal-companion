"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import GlassSelect from "@/components/ui/GlassSelect";
import Notice from "@/components/ui/Notice";
import { isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { distanceText } from "@/lib/training/figures";
import {
  projectShareTrace, SHARE_TRACE_HEIGHT, SHARE_TRACE_WIDTH, type SharePoint,
} from "@/lib/training/share-trace";
import type { ActivityCard, SharePreview } from "@/lib/training/shares";
import {
  actOnShare, confirmShare, previewShare, readShare, readShares, readOwnedShares, revokeShare, viewerHandle,
  type ReadyShare, type ShareAnswer, type ShareFeed, type ShareTrouble,
} from "@/lib/training/shares-client";
import { preferredDistance } from "./units";

const KIND: Record<SharePreview["kind"], string> = { lift: "Lift", run: "Run", ride: "Ride" };

/** A card as it was last read. `card` null: its content is gone from this screen, and `trouble` says why. */
type Slot = { id: string; card: ActivityCard | null; trouble: ShareTrouble | null };
type Feed = { state: "unread" | "reading" } | { state: "read"; own: Omit<ShareFeed, "cards">; slots: Slot[] }
  | { state: "trouble"; trouble: ShareTrouble };
type Words = { title: string; body: string };
type CardAction = "read" | "kudos" | "copy" | "revoke";

const READ_TROUBLE: Record<ShareTrouble, Words> = {
  offline: { title: "Activity sharing needs a connection", body: "Connect to read what is shared now." },
  forbidden: { title: "Sharing isn't open to this account", body: "It needs a confirmed adult account that has opted in." },
  unavailable: { title: "This activity isn't available", body: "It is no longer shared, or it was removed." },
  changed: { title: "This activity changed", body: "Read it again to see it as it is now." },
  busy: { title: "Sharing is busy right now", body: "Try again in a moment." },
  failed: { title: "This couldn't be read", body: "Nothing old is shown in its place. Try again in a moment." },
};
const PREVIEW_TROUBLE: Record<ShareTrouble, Words> = {
  ...READ_TROUBLE,
  offline: { title: "A preview needs a connection", body: "Nothing was shared." },
  unavailable: { title: "That activity or handle isn't available", body: "Check both. Nothing was shared." },
  // A preview sends no revision, so a 409 here is a lift with nothing on it that may be shared.
  changed: { title: "This activity can't make a card", body: "Choose a lift with 1 to 12 completed catalog exercises. Nothing was shared." },
  failed: { title: "The preview couldn't be read", body: "Nothing was shared. Try again in a moment." },
};
/** A 409 on the share itself. The feed is read again with it, so a card that stands already is on the screen. */
const REFUSED: Words = { title: "Nothing new was shared", body: "You may share this with them already: check Shared cards. If the activity changed, preview it again." };
const WRITE_TROUBLE: Record<ShareTrouble, Words> = {
  ...READ_TROUBLE,
  offline: { title: "This needs a connection", body: "Nothing was sent. Try again when you are online." },
  failed: { title: "We couldn't confirm that this worked", body: "You can try again. It won't be done twice." },
};

/**
 * Private 1-to-1 activity sharing: one activity goes to one handle, after the person has seen the
 * server's preview of that card and confirmed it. Nothing is read until it is opened and nothing is
 * cached; an account change takes the screen and any request with it.
 */
export default function ActivityShares({ h }: { h: AccountHandle }) {
  const here = useSyncExternalStore(onAccountGone, () => isCurrent(h), () => true);
  return here ? <SharesPanel key={`${h.userId}:${h.epoch}`} h={h} /> : null;
}

function SharesPanel({ h }: { h: AccountHandle }) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState<string[] | null>(null);
  const [feed, setFeed] = useState<Feed>({ state: "unread" });
  const [choice, setChoice] = useState("");
  const [handle, setHandle] = useState("");
  const [tried, setTried] = useState(false);
  const [ready, setReady] = useState<ReadyShare | null>(null);
  /** A share was sent and its end is not known here, so the feed may be old. */
  const [unsure, setUnsure] = useState(false);
  const [trouble, setTrouble] = useState<Words | null>(null);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const job = useRef<{ ctrl: AbortController; share: boolean } | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const cardsHeading = useRef<HTMLHeadingElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const wasReady = useRef(false);

  useEffect(() => () => { job.current?.ctrl.abort(); job.current = null; }, []);
  // The preview takes the form's place, and gives the keyboard back when it goes.
  useEffect(() => {
    if (ready !== null) previewHeading.current?.focus();
    else if (wasReady.current) (formHeading.current ?? cardsHeading.current)?.focus();
    wasReady.current = ready !== null;
  }, [ready]);

  /** One request at a time. Null: it was dropped (closed, or another account), so its answer is nobody's. */
  const run = async <T,>(key: string, work: (signal: AbortSignal) => Promise<ShareAnswer<T>>, share = false): Promise<ShareAnswer<T> | null> => {
    if (job.current !== null) return null;
    const mine = { ctrl: new AbortController(), share };
    job.current = mine;
    setBusy(key);
    const answer = await work(mine.ctrl.signal).catch((): ShareAnswer<T> => ({ ok: false, trouble: "failed" }));
    if (job.current !== mine || !isCurrent(h)) return null;
    job.current = null;
    setBusy(null);
    return answer;
  };

  const load = async () => {
    setHidden(null);
    setFeed({ state: "reading" });
    const answer = await run("feed", (signal) => readShares(h, signal));
    if (answer === null) return;
    if (!answer.ok) { setFeed({ state: "trouble", trouble: answer.trouble }); return; }
    const { cards, ...own } = answer.value;
    setFeed({ state: "read", own, slots: cards.map((card) => ({ id: card.id, card, trouble: null })) });
  };
  const toggle = (next: boolean) => {
    setOpen(next);
    setHidden(null);
    // A share on its way, or whose end is unknown, keeps its preview, so a retry is the same request and never a second card.
    if (job.current?.share || unsure) return;
    job.current?.ctrl.abort();
    job.current = null;
    setBusy(null);
    setReady(null);
    setTrouble(null);
    setSaid("");
    setFeed({ state: "unread" });
    if (next) void load();
  };
  /** The account lost access: nothing that was read before stays on the screen. */
  const shut = () => { setReady(null); setUnsure(false); setTrouble(null); setFeed({ state: "trouble", trouble: "forbidden" }); };

  const own = feed.state === "read" ? feed.own : null;
  const picked = own?.choices.find((c) => `${c.kind}:${c.id}` === choice);
  const viewer = viewerHandle(handle);
  const handleProblem = viewer === null ? "Enter one handle with 3 to 24 letters, numbers or underscores."
    : viewer === own?.handle ? "That is your own handle." : null;

  const preview = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    setSaid("");
    if (!picked || viewer === null || handleProblem !== null) return;
    setTrouble(null);
    const draft = { kind: picked.kind, id: picked.id, viewer };
    const answer = await run("preview", (signal) => previewShare(h, draft, signal));
    if (answer === null) return;
    if (answer.ok) setReady(answer.value);
    else if (answer.trouble === "forbidden") shut();
    else setTrouble(PREVIEW_TROUBLE[answer.trouble]);
  };
  const leave = (why: Words | null, reload = unsure) => {
    setReady(null);
    setTrouble(why);
    setUnsure(false);
    if (reload) void load();
  };
  const share = async () => {
    if (ready === null) return;
    setTrouble(null);
    const answer = await run("share", (signal) => confirmShare(h, ready, signal), true);
    if (answer === null) return;
    if (answer.ok) {
      const card = answer.value;
      setFeed((held) => (held.state !== "read" ? held
        : { ...held, slots: [{ id: card.id, card, trouble: null }, ...held.slots.filter((s) => s.id !== card.id)] }));
      setReady(null);
      setUnsure(false);
      setChoice("");
      setHandle("");
      setTried(false);
      setSaid(`Shared with @${card.viewer} only.`);
    } else if (answer.trouble === "forbidden") shut();
    else if (answer.trouble === "changed") leave(REFUSED, true);
    else if (answer.trouble === "unavailable") leave(PREVIEW_TROUBLE.unavailable);
    else {
      if (answer.trouble !== "offline") setUnsure(true);
      setTrouble(WRITE_TROUBLE[answer.trouble]);
    }
  };

  const setSlot = (id: string, next: Partial<Slot> | null) => setFeed((held) => (held.state !== "read" ? held
    : { ...held, slots: held.slots.flatMap((s) => (s.id !== id ? [s] : next === null ? [] : [{ ...s, ...next }])) }));
  const act = async (action: CardAction, id: string) => {
    setSaid("");
    setSlot(id, { trouble: null });
    const answer = await run<ActivityCard | true>(`${action}:${id}`, (signal) => (action === "read" ? readShare(h, id, signal)
      : action === "revoke" ? revokeShare(h, id, signal) : actOnShare(h, action, id, signal)));
    if (answer === null) return;
    if (!answer.ok) {
      if (answer.trouble === "forbidden") { shut(); return; }
      // A read that failed, and a card that is gone or different, leave nothing old to look at.
      const gone = action === "read" || answer.trouble === "unavailable" || answer.trouble === "changed";
      setSlot(id, { trouble: answer.trouble, ...(gone && { card: null }) });
      if (gone) cardsHeading.current?.focus();
      return;
    }
    if (answer.value === true) {
      setSlot(id, null);
      setSaid("Sharing stopped. The card is no longer available to them.");
      cardsHeading.current?.focus();
      return;
    }
    setSlot(id, { card: answer.value });
    setSaid(action === "kudos" ? "Kudos sent." : action === "copy" ? "Copied to your routines. Open Routines to start or edit it." : "This card is up to date.");
  };

  const manage = async () => {
    setSaid("");
    setTrouble(null);
    setHidden(null);
    const result = await run("manage", (signal) => readOwnedShares(h, signal));
    if (!result) return;
    if (!result.ok) { setTrouble(READ_TROUBLE[result.trouble]); return; }
    const displayed = new Set(feed.state === "read" ? feed.slots.filter((s) => s.card?.mine).map((s) => s.id) : []);
    setHidden(result.value.filter((id) => !displayed.has(id)));
  };
  const withdraw = async (id: string) => {
    setTrouble(null);
    const result = await run("withdraw", (signal) => revokeShare(h, id, signal));
    if (!result) return;
    if (!result.ok) { setTrouble(WRITE_TROUBLE[result.trouble]); return; }
    setHidden((ids) => ids?.filter((other) => other !== id) ?? null);
    setSlot(id, null);
    setSaid("Sharing stopped.");
  };

  const unit = preferredDistance(h);
  return <Disclosure title="Activity sharing" heading={2} open={open} onOpenChange={toggle}>
    <div className="flex flex-col gap-4">
      <Notice tone="neutral" title="Private 1-to-1 sharing">
        A card goes only to the one person you name. Nothing is posted to the Community feed, and you can stop sharing at any time.
      </Notice>
      <p role="status" className={said === "" ? "sr-only" : "m-0 text-caption text-muted"}>{said}</p>
      {ready !== null ? <section aria-label="Share preview" className="flex flex-col gap-3">
        <h3 ref={previewHeading} tabIndex={-1} className="m-0 break-words text-body font-semibold text-charcoal outline-none">
          {`What @${ready.preview.viewer} will see`}</h3>
        <div className="well rounded-[16px] p-3"><CardFace shown={ready.preview} unit={unit} /></div>
        <p className="m-0 text-caption text-muted">
          {`Only @${ready.preview.viewer} can open this card. It has no notes, weights, dates or times. They can send kudos${
            ready.preview.kind === "lift" ? " and copy the exercises to their own routines" : ""}. You can stop sharing at any time.${
            ready.preview.kind === "lift" ? " Exercises with custom names are left out." : ""}`}</p>
        {trouble && <Notice tone="error" title={trouble.title}>{trouble.body}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" status={busy === "share" ? "pending" : "idle"} onClick={() => { void share(); }}>
            {`Share with @${ready.preview.viewer}`}</Button>
          <Button variant="tertiary" disabled={busy !== null} onClick={() => leave(null)}>{unsure ? "Close preview" : "Don't share"}</Button>
        </div>
      </section> : <>
        {trouble && <Notice tone="error" title={trouble.title}>{trouble.body}</Notice>}
        {own !== null && <form className="flex flex-col gap-3" onSubmit={(event) => { void preview(event); }}>
          <h3 ref={formHeading} tabIndex={-1} className="m-0 text-body font-semibold text-charcoal outline-none">Share one activity</h3>
          <p className="m-0 break-words text-caption text-muted">{`Sharing as @${own.handle}.`}</p>
          {own.choices.length === 0
            ? <Notice tone="neutral" title="Nothing to share yet">Finish a lift or save a private route first.</Notice>
            : <fieldset disabled={busy !== null} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-caption text-muted">Activity</span>
                <GlassSelect aria-label="Activity" value={choice} onChange={setChoice}
                  options={own.choices.map((c) => ({ value: `${c.kind}:${c.id}`, label: c.label }))} />
                {tried && !picked && <span role="alert" className="text-tiny text-alert">Choose an activity.</span>}
              </div>
              <Field id="share-handle" label="Share with one handle" value={handle} error={tried ? handleProblem : null} maxLength={25}
                autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => setHandle(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" type="submit" status={busy === "preview" ? "pending" : "idle"}>Preview card</Button>
              </div>
            </fieldset>}
        </form>}
        <section aria-label="Shared cards" className="flex flex-col gap-3 border-t border-hairline pt-3">
          <div className="flex items-center justify-between gap-2">
            <h3 ref={cardsHeading} tabIndex={-1} className="m-0 text-body font-semibold text-charcoal outline-none">Shared cards</h3>
            <Button variant="ghost" disabled={busy !== null} onClick={() => { setSaid(""); setTrouble(null); void load(); }}>Refresh</Button>
          </div>
          {feed.state === "reading" && <p className="m-0 text-caption text-muted">Reading shared cards…</p>}
          {feed.state === "trouble" && <Notice tone={feed.trouble === "failed" ? "error" : "attention"}
            title={READ_TROUBLE[feed.trouble].title}>{READ_TROUBLE[feed.trouble].body}</Notice>}
          {feed.state === "read" && feed.slots.length === 0 && <Notice tone="neutral" title="No shared cards">
            Cards you share, and cards shared with you, appear here.</Notice>}
          {feed.state === "read" && feed.slots.length > 0 && <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
            {feed.slots.map((slot) => <li key={slot.id} className="py-3">
              <SharedCard slot={slot} unit={unit} busy={busy} onAct={(action) => { void act(action, slot.id); }} /></li>)}
          </ul>}
          <Button variant="ghost" disabled={busy !== null} onClick={() => { void manage(); }}>Find older or hidden shares</Button>
          {hidden?.length === 0 && <p className="text-caption text-muted">No other shares to stop.</p>}
          {!!hidden?.length && <p className="text-caption text-muted">Newest first. Private details stay hidden. Stopping a share is permanent.</p>}
          {hidden?.map((id) => <Button key={id} variant="secondary" disabled={busy !== null}
            onClick={() => { void withdraw(id); }}>Stop sharing card {id.slice(0, 8)}</Button>)}
        </section>
      </>}
    </div>
  </Disclosure>;
}

function SharedCard({ slot: { id, card, trouble }, unit, busy, onAct }: {
  slot: Slot; unit: DistanceUnit; busy: string | null; onAct: (action: CardAction) => void;
}) {
  if (card === null) {
    const words = READ_TROUBLE[trouble ?? "failed"];
    return <Notice tone="attention" title={words.title} action={trouble === "unavailable" ? undefined
      : { label: "Read it again", onClick: () => onAct("read"), disabled: busy !== null }}>{words.body}</Notice>;
  }
  const about = `${KIND[card.kind].toLowerCase()} ${card.mine ? `shared with @${card.viewer}` : `from @${card.owner}`}`;
  const button = (action: CardAction, text: string, done = false) => <Button variant={action === "read" ? "ghost" : "secondary"}
    aria-label={`${text}: ${about}`} status={busy === `${action}:${id}` ? "pending" : "idle"} disabled={done || busy !== null}
    onClick={() => onAct(action)}>{text}</Button>;
  return <article aria-label={`${KIND[card.kind]} ${card.mine ? `shared with @${card.viewer}` : `from @${card.owner}`}`} className="flex flex-col gap-3">
    <CardFace shown={card} unit={unit} />
    {card.mine && <p className="m-0 break-words text-caption text-muted">
      {`You shared this with @${card.viewer} only.${card.kudos ? ` @${card.viewer} sent kudos.` : ""}`}</p>}
    {trouble && <Notice tone="error" title={WRITE_TROUBLE[trouble].title}>{WRITE_TROUBLE[trouble].body}</Notice>}
    <div className="flex flex-wrap gap-2">
      {card.mine ? button("revoke", "Stop sharing") : <>
        {button("kudos", card.kudos ? "Kudos sent" : "Send kudos", card.kudos)}
        {card.kind === "lift" && card.exercises.length > 0 && button("copy", card.copied ? "Copied to routines" : "Copy to my routines", card.copied)}
      </>}
      {button("read", "Check again")}
    </div>
  </article>;
}

function ShareTraceSvg({ segments, label }: { segments: readonly (readonly SharePoint[])[]; label: string }) {
  const paths = projectShareTrace(segments);
  return (
    <svg
      viewBox={`0 0 ${SHARE_TRACE_WIDTH} ${SHARE_TRACE_HEIGHT}`}
      role="img"
      aria-label={label}
      className="block h-auto w-full text-charcoal"
      fill="none"
    >
      {paths.map((d, index) => (
        <path
          key={index}
          data-segment={index}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

/** The card itself, the same for the preview and for the one who receives it. */
export function CardFace({ shown, unit }: { shown: SharePreview; unit: DistanceUnit }) {
  const { kind, owner, segments, exercises, distanceM } = shown;
  const route = kind !== "lift";
  const line = (text: ReactNode) => <p className="m-0 text-caption text-muted">{text}</p>;
  return <div className="flex min-w-0 flex-col gap-2">
    <p className="m-0 break-words text-body font-semibold text-charcoal">
      {`${KIND[kind]}${route || distanceM !== null ? ` · ${distanceText(distanceM, unit)}` : ""}`}</p>
    {line(`From @${owner}`)}
    {exercises.length > 0 && <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {exercises.map((name, i) => <li key={i} className="break-words text-body text-charcoal">{name}</li>)}</ul>}
    {segments.length > 0 && <>
      <ShareTraceSvg segments={segments} label={`${KIND[kind]} route shape, ${distanceText(distanceM, unit)}`} />
      {line("Route shape only, not where it is. The start and finish are left out.")}
    </>}
    {route && segments.length === 0 && line("Map hidden. This route has no shareable outline.")}
  </div>;
}
