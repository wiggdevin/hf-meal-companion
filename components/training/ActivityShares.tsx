"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import GlassSelect from "@/components/ui/GlassSelect";
import Notice from "@/components/ui/Notice";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { distanceText } from "@/lib/training/figures";
import { keepDraft, readDraft } from "@/lib/training/kept-drafts";
import { projectShareTrace, SHARE_TRACE_HEIGHT, SHARE_TRACE_WIDTH } from "@/lib/training/share-trace";
import type { ActivityCard, SharePreview } from "@/lib/training/shares";
import { actOnShare, confirmShare, previewShare, readOwnedShares, readShare, readShares, revokeShare, viewerHandle, type ReadyShare,
  type ShareAnswer, type ShareFeed, type ShareTrouble } from "@/lib/training/shares-client";
import { focusAfter } from "./place";
import { AccountGate, Aside, BtnRow, H3_CLS, LIST_CLS, preferredDistance, Stack, StatusLine, TraceSvg, useFocusSwap } from "./ui";

type Slot = { id: string; card: ActivityCard | null; trouble: ShareTrouble | null };
type Feed = { state: "unread" | "reading" } | { state: "trouble"; trouble: ShareTrouble }
  | { state: "read"; own: Omit<ShareFeed, "cards">; slots: Slot[] };
type Pair = readonly [string, string];
type CardAction = "read" | "kudos" | "copy" | "revoke";
const KIND: Record<SharePreview["kind"], string> = { lift: "Lift", run: "Run", ride: "Ride" };
const READ_T: Record<ShareTrouble, Pair> = {
  offline: ["Activity sharing needs a connection", "Connect to read what is shared now."],
  forbidden: ["Sharing isn't open to this account", "It needs a confirmed adult account that has opted in."],
  unavailable: ["This activity isn't available", "It is no longer shared, or it was removed."],
  changed: ["This activity changed", "Read it again to see it as it is now."],
  busy: ["Sharing is busy right now", "Try again in a moment."],
  failed: ["This couldn't be read", "Nothing old is shown in its place. Try again in a moment."],
};
const PREVIEW_T: Record<ShareTrouble, Pair> = {
  ...READ_T,
  offline: ["A preview needs a connection", "Nothing was shared."],
  unavailable: ["That activity or handle isn't available", "Check both. Nothing was shared."],
  changed: ["This activity can't make a card", "Choose a lift with 1 to 12 completed catalog exercises. Nothing was shared."],
  failed: ["The preview couldn't be read", "Nothing was shared. Try again in a moment."],
};
const WRITE_T: Record<ShareTrouble, Pair> = {
  ...READ_T,
  offline: ["This needs a connection", "Nothing was sent. Try again when you are online."],
  failed: ["We couldn't confirm that this worked", "You can try again. It won't be done twice."],
};
const REFUSED: Pair = ["Nothing new was shared",
  "You may share this with them already: check Shared cards. If the activity changed, preview it again."];
const ACT_SAID = { kudos: "Kudos sent.", copy: "Copied to your routines. Open Routines to start or edit it.",
  read: "This card is up to date." };
/** Private 1-to-1 activity sharing with server-built preview before confirm; uncached across opens/accounts. */
export default function ActivityShares({ h }: { h: AccountHandle }) {
  return <AccountGate h={h}><SharesPanel h={h} /></AccountGate>;
}
function SharesPanel({ h }: { h: AccountHandle }) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState<string[] | null>(null);
  const [feed, setFeed] = useState<Feed>({ state: "unread" });
  const [choice, setChoice] = useState("");
  const [handle, setTyped] = useState(() => readDraft<string>(h, "share-handle") ?? "");
  const setHandle = (next: string) => { keepDraft(h, "share-handle", next); setTyped(next); };
  const [tried, setTried] = useState(false);
  const [ready, setReady] = useState<ReadyShare | null>(null);
  const [unsure, setUnsure] = useState(false);
  const [trouble, setTrouble] = useState<Pair | null>(null);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const job = useRef<{ ctrl: AbortController; share: boolean } | null>(null);
  const previewH = useRef<HTMLHeadingElement>(null);
  const cardsH = useRef<HTMLHeadingElement>(null);
  const formH = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => { job.current?.ctrl.abort(); job.current = null; }, []);
  // The same function on every render: a new one would pull the focus, and the page with it, back to the preview after each sync.
  const afterPreview = useCallback(() => formH.current ?? cardsH.current, []);
  useFocusSwap(ready !== null, previewH, afterPreview, true);
  const pressed = useRef<{ at: HTMLElement; place: HTMLElement | null } | null>(null);
  useEffect(() => { // A button waits disabled, which takes the keyboard off it, and may be gone or stay disabled once the answer is in.
    const was = pressed.current; if (busy !== null || !was) return;
    pressed.current = null;
    const usable = was.at.isConnected && !was.at.matches(":disabled");
    if (usable && document.activeElement === was.at) return; // It never lost the keyboard: the page stays where it was scrolled to.
    focusAfter(was.at, usable ? was.at : was.place?.isConnected ? was.place : cardsH.current);
  }, [busy]);
  const run = async <T,>(key: string, work: (s: AbortSignal) => Promise<ShareAnswer<T>>, isShare = false) => {
    if (job.current) return null;
    const mine = { ctrl: new AbortController(), share: isShare };
    const at = document.activeElement;
    pressed.current = at instanceof HTMLElement ? { at, place: at.closest<HTMLElement>("[data-place]") } : null;
    job.current = mine; setBusy(key);
    const ans = await work(mine.ctrl.signal).catch((): ShareAnswer<T> => ({ ok: false, trouble: "failed" }));
    if (job.current !== mine || !isCurrent(h)) return null;
    job.current = null; setBusy(null); return ans;
  };
  const shut = () => { setReady(null); setUnsure(false); setTrouble(null); setFeed({ state: "trouble", trouble: "forbidden" }); };
  const load = async () => {
    setHidden(null); setFeed({ state: "reading" });
    const ans = await run("feed", (s) => readShares(h, s));
    if (!ans) return;
    if (!ans.ok) { setFeed({ state: "trouble", trouble: ans.trouble }); return; }
    const { cards, ...own } = ans.value;
    setFeed({ state: "read", own, slots: cards.map((card) => ({ id: card.id, card, trouble: null })) });
  };
  const toggle = (next: boolean) => {
    setOpen(next); setHidden(null);
    if (job.current?.share || unsure) return;
    job.current?.ctrl.abort(); job.current = null;
    setBusy(null); setReady(null); setTrouble(null); setSaid(""); setFeed({ state: "unread" });
    if (next) void load();
  };
  const leave = (why: Pair | null, reload = unsure) => { setReady(null); setTrouble(why); setUnsure(false); if (reload) void load(); };
  const setSlot = (id: string, next: Partial<Slot> | null) => setFeed((held) => held.state !== "read" ? held
    : { ...held, slots: held.slots.flatMap((s) => (s.id !== id ? [s] : next ? [{ ...s, ...next }] : [])) });
  const own = feed.state === "read" ? feed.own : null;
  const picked = own?.choices.find((c) => `${c.kind}:${c.id}` === choice);
  const viewer = viewerHandle(handle);
  const handleProblem = viewer === null ? "Enter one handle with 3 to 24 letters, numbers or underscores."
    : viewer === own?.handle ? "That is your own handle." : null;
  const preview = async (e: FormEvent) => {
    e.preventDefault(); setTried(true); setSaid("");
    if (!picked || viewer === null || handleProblem !== null) return;
    setTrouble(null);
    const ans = await run("preview", (s) => previewShare(h, { kind: picked.kind, id: picked.id, viewer }, s));
    if (!ans) return;
    if (ans.ok) setReady(ans.value);
    else if (ans.trouble === "forbidden") shut();
    else setTrouble(PREVIEW_T[ans.trouble]);
  };
  const share = async () => {
    if (!ready) return;
    setTrouble(null);
    const ans = await run("share", (s) => confirmShare(h, ready, s), true);
    if (!ans) return;
    if (ans.ok) {
      const card = ans.value;
      setFeed((held) => held.state !== "read" ? held
        : { ...held, slots: [{ id: card.id, card, trouble: null }, ...held.slots.filter((s) => s.id !== card.id)] });
      setReady(null); setUnsure(false); setChoice(""); setHandle(""); setTried(false); setSaid(`Shared with @${card.viewer} only.`);
    } else if (ans.trouble === "forbidden") shut();
    else if (ans.trouble === "changed") leave(REFUSED, true);
    else if (ans.trouble === "unavailable") leave(PREVIEW_T.unavailable);
    else { if (ans.trouble !== "offline") setUnsure(true); setTrouble(WRITE_T[ans.trouble]); }
  };
  const act = async (action: CardAction, id: string) => {
    setSaid(""); setSlot(id, { trouble: null });
    const ans = await run<ActivityCard | true>(`${action}:${id}`, (s) =>
      action === "read" ? readShare(h, id, s) : action === "revoke" ? revokeShare(h, id, s) : actOnShare(h, action, id, s));
    if (!ans) return;
    if (!ans.ok) {
      if (ans.trouble === "forbidden") { shut(); return; }
      const gone = action === "read" || ans.trouble === "unavailable" || ans.trouble === "changed";
      setSlot(id, { trouble: ans.trouble, ...(gone && { card: null }) }); return;
    }
    if (ans.value === true) {
      setSlot(id, null); setSaid("Sharing stopped. The card is no longer available to them."); return;
    }
    setSlot(id, { card: ans.value }); setSaid(ACT_SAID[action as keyof typeof ACT_SAID]);
  };
  const manage = async () => {
    setSaid(""); setTrouble(null); setHidden(null);
    const res = await run("manage", (s) => readOwnedShares(h, s));
    if (!res) return;
    if (!res.ok) { setTrouble(READ_T[res.trouble]); return; }
    const shown = new Set(feed.state === "read" ? feed.slots.filter((s) => s.card?.mine).map((s) => s.id) : []);
    setHidden(res.value.filter((id) => !shown.has(id)));
  };
  const withdraw = async (id: string) => {
    setTrouble(null);
    const res = await run("withdraw", (s) => revokeShare(h, id, s));
    if (!res) return;
    if (!res.ok) { setTrouble(WRITE_T[res.trouble]); return; }
    setHidden((ids) => ids?.filter((o) => o !== id) ?? null); setSlot(id, null); setSaid("Sharing stopped.");
  };
  const unit = preferredDistance(h);
  const errBox = trouble && <Notice tone="error" title={trouble[0]}>{trouble[1]}</Notice>;
  return (
    <Disclosure title="Activity sharing" heading={2} open={open} onOpenChange={toggle}><Stack gap={4}>
      <Notice tone="neutral" title="Private 1-to-1 sharing">
        A card goes only to the one person you name. Nothing is posted to the Community feed, and you can stop sharing at any time.</Notice>
      <StatusLine text={said} />
      {ready ? <section aria-label="Share preview" className="flex flex-col gap-3">
        <h3 ref={previewH} tabIndex={-1} className={`${H3_CLS} break-words`}>{`What @${ready.preview.viewer} will see`}</h3>
        <div className="well rounded-[16px] p-3"><CardFace shown={ready.preview} unit={unit} /></div>
        <Aside>{`Only @${ready.preview.viewer} can open this card. It has no notes, weights, dates or times. They can send kudos${
          ready.preview.kind === "lift" ? " and copy the exercises to their own routines" : ""}. You can stop sharing at any time.${
          ready.preview.kind === "lift" ? " Exercises with custom names are left out." : ""}`}</Aside>
        {errBox}
        <BtnRow>
          <Button variant="primary" status={busy === "share" ? "pending" : "idle"}
            onClick={() => { void share(); }}>{`Share with @${ready.preview.viewer}`}</Button>
          <Button variant="tertiary" disabled={busy !== null}
            onClick={() => leave(null)}>{unsure ? "Close preview" : "Don't share"}</Button></BtnRow>
      </section> : <>
        {errBox}
        {own && <form className="flex flex-col gap-3" onSubmit={(e) => { void preview(e); }}>
          <h3 ref={formH} tabIndex={-1} className={H3_CLS}>Share one activity</h3>
          <p className="m-0 break-words text-caption text-muted">{`Sharing as @${own.handle}.`}</p>
          {own.choices.length === 0
            ? <Notice tone="neutral" title="Nothing to share yet">Finish a lift or save a private route first.</Notice>
            : <fieldset disabled={busy !== null} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-caption text-muted">Activity</span>
                <GlassSelect aria-label="Activity" value={choice} onChange={setChoice}
                  options={own.choices.map((c) => ({ value: `${c.kind}:${c.id}`, label: c.label }))} />
                {tried && !picked && <span role="alert" className="text-tiny text-alert">Choose an activity.</span>}</div>
              <Field id="share-handle" label="Share with one handle" value={handle} error={tried ? handleProblem : null}
                maxLength={25} autoComplete="off" autoCapitalize="none" spellCheck={false}
                onChange={(e) => setHandle(e.target.value)} />
              <BtnRow><Button variant="secondary" type="submit"
                status={busy === "preview" ? "pending" : "idle"}>Preview card</Button></BtnRow>
            </fieldset>}
        </form>}
        <section aria-label="Shared cards" className="flex flex-col gap-3 border-t border-hairline pt-3">
          <div className="flex items-center justify-between gap-2">
            <h3 ref={cardsH} tabIndex={-1} className={H3_CLS}>Shared cards</h3>
            <Button variant="ghost" disabled={busy !== null}
              onClick={() => { setSaid(""); setTrouble(null); void load(); }}>Refresh</Button></div>
          {feed.state === "reading" && <Aside>Reading shared cards…</Aside>}
          {feed.state === "trouble" && <Notice tone={feed.trouble === "failed" ? "error" : "attention"}
            title={READ_T[feed.trouble][0]}>{READ_T[feed.trouble][1]}</Notice>}
          {feed.state === "read" && feed.slots.length === 0 && (
            <Notice tone="neutral" title="No shared cards">Cards you share, and cards shared with you, appear here.</Notice>)}
          {feed.state === "read" && feed.slots.length > 0 && <ul className={LIST_CLS}>{feed.slots.map((slot) => (
            <li key={slot.id} className="py-3">
              <SharedCard slot={slot} unit={unit} busy={busy} onAct={(a) => { void act(a, slot.id); }} /></li>
          ))}</ul>}
          <Button variant="ghost" disabled={busy !== null} onClick={() => { void manage(); }}>Find older or hidden shares</Button>
          {hidden && <div data-place="" tabIndex={-1} role="group" aria-label="Older or hidden shares" className="flex flex-col gap-3 outline-none">
            <Aside>{hidden.length === 0 ? "No other shares to stop."
              : "Newest first. Private details stay hidden. Stopping a share is permanent."}</Aside>
            {hidden.map((id) => <Button key={id} variant="secondary" disabled={busy !== null}
              onClick={() => { void withdraw(id); }}>Stop sharing card {id.slice(0, 8)}</Button>)}</div>}</section>
      </>}
    </Stack></Disclosure>);
}
function SharedCard({ slot: { id, card, trouble }, unit, busy, onAct }: {
  slot: Slot; unit: DistanceUnit; busy: string | null; onAct: (a: CardAction) => void;
}) {
  if (!card) {
    const [title, body] = READ_T[trouble ?? "failed"];
    return <Notice tone="attention" title={title} action={trouble === "unavailable" ? undefined
      : { label: "Read it again", onClick: () => onAct("read"), disabled: busy !== null }}>{body}</Notice>;
  }
  const about = `${KIND[card.kind].toLowerCase()} ${card.mine ? `shared with @${card.viewer}` : `from @${card.owner}`}`;
  const btn = (a: CardAction, text: string, done = false) => <Button variant={a === "read" ? "ghost" : "secondary"}
    aria-label={`${text}: ${about}`} status={busy === `${a}:${id}` ? "pending" : "idle"}
    disabled={done || busy !== null} onClick={() => onAct(a)}>{text}</Button>;
  return <article aria-label={`${KIND[card.kind]} ${card.mine ? `shared with @${card.viewer}` : `from @${card.owner}`}`}
    data-place="" tabIndex={-1} className="flex flex-col gap-3 outline-none">
    <CardFace shown={card} unit={unit} />
    {card.mine && <p className="m-0 break-words text-caption text-muted">
      {`You shared this with @${card.viewer} only.${card.kudos ? ` @${card.viewer} sent kudos.` : ""}`}</p>}
    {trouble && <Notice tone="error" title={WRITE_T[trouble][0]}>{WRITE_T[trouble][1]}</Notice>}
    <BtnRow>
      {card.mine ? btn("revoke", "Stop sharing") : <>
        {btn("kudos", card.kudos ? "Kudos sent" : "Send kudos", card.kudos)}
        {card.kind === "lift" && card.exercises.length > 0
          && btn("copy", card.copied ? "Copied to routines" : "Copy to my routines", card.copied)}</>}
      {btn("read", "Check again")}</BtnRow>
  </article>;
}
/** Shared preview/recipient activity card face. */
export function CardFace({ shown: { kind, owner, segments, exercises, distanceM }, unit }: { shown: SharePreview; unit: DistanceUnit }) {
  const route = kind !== "lift";
  return <div className="flex min-w-0 flex-col gap-2">
    <p className="m-0 break-words text-body font-semibold text-charcoal">
      {`${KIND[kind]}${route || distanceM !== null ? ` · ${distanceText(distanceM, unit)}` : ""}`}</p>
    <Aside>{`From @${owner}`}</Aside>
    {exercises.length > 0 && <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {exercises.map((name, i) => <li key={i} className="break-words text-body text-charcoal">{name}</li>)}</ul>}
    {segments.length > 0 && <>
      <TraceSvg paths={projectShareTrace(segments)} width={SHARE_TRACE_WIDTH} height={SHARE_TRACE_HEIGHT}
        label={`${KIND[kind]} route shape, ${distanceText(distanceM, unit)}`} />
      <Aside>Route shape only, not where it is. The start and finish are left out.</Aside></>}
    {route && segments.length === 0 && <Aside>Map hidden. This route has no shareable outline.</Aside>}
  </div>;
}
