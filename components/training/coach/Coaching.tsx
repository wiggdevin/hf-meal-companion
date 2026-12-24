"use client";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { clockText, inviteToken, type CoachNote } from "@/lib/training/coach-notes";
import { deleteNote, endCoaching, inviteClient, inviteLink, type CoachAnswer } from "@/lib/training/coach-notes-client";
import type { CoachRoom, RoomView } from "@/lib/training/coach-room";
import { focusAfter } from "../place";
import { AlertLine, Aside, BtnRow, H3_CLS, LIST_CLS, RowText, SheetDialog, Stack, StatusLine, useAbortSlot, useFocusSwap } from "../ui";

const dayText = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
/** Everything about coaching by voice: who coaches you, who you coach, and the notes both ways. */
export default function Coaching({ h, room, view, onClose }: { h: AccountHandle; room: CoachRoom; view: RoomView; onClose: () => void }) {
  const { feed, reached, playback } = view; const top = useRef<HTMLHeadingElement>(null);
  /** The row is gone, and its button with it: on to the title of its list, or to the first one when the list went too. */
  const gone = (pressed: Element, list: Element | null) => focusAfter(pressed, list?.isConnected ? list.querySelector<HTMLElement>("h3") : top.current);
  const people = feed?.clients ?? []; const coaches = feed?.coaches ?? [];
  const got = feed?.notes.filter((n) => !n.mine) ?? []; const sent = feed?.notes.filter((n) => n.mine) ?? [];
  const playing = (n: CoachNote) => playback.id === n.id && (playback.state === "playing" || playback.state === "loading");
  const listen = (n: CoachNote) => <Button variant="secondary" size="sm" aria-label={`${playing(n) ? "Pause" : "Play"} ${n.title}, ${dayText(n.day)}`}
    onClick={() => { if (playing(n)) room.pause(); else void room.play(n); }}>{playing(n) ? "Pause" : playback.id === n.id && playback.state === "tap" ? "Tap again" : "Play"}</Button>;
  const row = (n: CoachNote, body: ReactNode) => <li key={n.id} className="flex flex-col gap-2 py-3">{body}
    {playback.id === n.id && playback.state === "failed" && <AlertLine text={playback.message ?? ""} />}</li>;
  const yours = <section key="yours" aria-label="Your coaches"><h3 ref={top} tabIndex={-1} className={H3_CLS}>Your coaches</h3>
    {coaches.length > 0 ? <ul className={LIST_CLS}>{coaches.map((c) => <li key={c.id} className="py-3">
      <Ask id={c.id} title={c.name} meta="Sees only whether you listened" action="End" question={`End coaching with ${c.name}? You will no longer hear their notes.`}
        run={() => endCoaching(h, c.id)} onGone={gone} room={room} h={h} /></li>)}</ul> : <Aside>Nobody coaches you by voice yet. Ask your coach for their invite link.</Aside>}
    <PasteInvite room={room} /></section>;
  const forYou = got.length > 0 && <section key="forYou" aria-label="Notes for you"><h3 className={H3_CLS}>Notes for you</h3>
    <ul className={LIST_CLS}>{got.map((n) => row(n, <div className="flex flex-wrap items-center gap-2">
      <RowText title={n.title} meta={`${n.from} · ${dayText(n.day)} · ${clockText(n.seconds)}${n.heard > 0 ? "" : " · New"}`} />{listen(n)}</div>))}</ul></section>;
  const coached = <section key="coached" aria-label="People you coach"><h3 tabIndex={-1} className={H3_CLS}>People you coach</h3>
    {people.length > 0 && <ul className={LIST_CLS}>{people.map((p) => <li key={p.id} className="py-3">
      <Ask id={p.id} title={p.label} meta={p.active ? "Hears your notes" : "Invited, not joined yet"} action={p.active ? "End" : "Cancel invite"}
        question={p.active ? `End coaching ${p.label}? They can no longer play your notes.` : `Cancel the invite for ${p.label}? The link stops working.`}
        run={() => endCoaching(h, p.id)} onGone={gone} room={room} h={h} /></li>)}</ul>}
    <Invite h={h} room={room} first={people.length === 0} /></section>;
  const record = people.some((p) => p.active) && <Button key="record" variant="primary" size="lg" block onClick={() => room.show({ kind: "record" })}>Record a note</Button>;
  const sentNotes = sent.length > 0 && <section key="sent" aria-label="Notes you sent"><h3 tabIndex={-1} className={H3_CLS}>Notes you sent</h3>
    <ul className={LIST_CLS}>{sent.map((n) => row(n, <Ask id={n.id} title={n.title} meta={`${n.to ?? "Everyone"} · ${dayText(n.day)}${n.listeners > 0 ? ` · heard by ${n.heard} of ${n.listeners}` : ""}`}
      lead={n.playable ? listen(n) : undefined} action="Delete" label={`Delete ${n.title}, ${dayText(n.day)}`} question={`Delete "${n.title}" for everyone? This can't be undone.`}
      run={() => deleteNote(h, n.id)} onGone={gone} room={room} h={h} />))}</ul></section>;
  return <SheetDialog title="Voice coaching" titleId="coaching-title" onClose={onClose}><Stack gap={4}>
    {feed === null && (reached === false ? <Stack gap={2}><AlertLine text="Your coaching could not be loaded. Check your connection." />
      <Button variant="secondary" onClick={() => { void room.refresh(true); }}>Try again</Button></Stack> : <StatusLine text="Loading" />)}
    {feed !== null && <>
      {people.length > 0 && coaches.length === 0 ? [record, coached, sentNotes, yours] : [yours, forYou, coached, record, sentNotes]}
      <Aside>Notes stay for 14 days.</Aside></>}
  </Stack></SheetDialog>;
}
/** A row with one action that asks first, in place: this sheet is a modal dialog, so a second sheet could not be reached. */
function Ask({ h, room, id, title, meta, lead, action, label, question, run, onGone }: {
  h: AccountHandle; room: CoachRoom; id: string; title: string; meta: string; lead?: ReactNode; action: string; label?: string; question: string; run: () => Promise<CoachAnswer<true>>;
  onGone: (pressed: Element, list: Element | null) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const yes = useRef<HTMLButtonElement>(null); const open = useRef<HTMLButtonElement>(null);
  const { begin } = useAbortSlot(h);
  useFocusSwap(asking, yes, open);
  const go = async (pressed: Element) => {
    if (busy) return; const job = begin(), list = pressed.closest("section"); setBusy(true); setError(null);
    try {
      const got = await run(); if (got.ok || got.code === "not_found") { flushSync(() => room.forget(id)); if (isCurrent(h)) onGone(pressed, list); void room.refresh(true); }
      if (!job.alive()) return; job.done(); setBusy(false);
      if (got.ok || got.code === "not_found") setAsking(false); else setError(got.message);
    } catch { /* another account is signed in now */ }
  };
  if (!asking) return <div className="flex flex-wrap items-center gap-2"><RowText title={title} meta={meta} /><div className="flex items-center gap-2">{lead}
    <Button ref={open} variant="ghost" size="sm" aria-label={label ?? `${action} ${title}`} onClick={() => setAsking(true)}>{action}</Button></div></div>;
  return <Stack gap={2}><p className="m-0 text-body text-charcoal">{question}</p>{error && <AlertLine text={error} />}
    <BtnRow><Button ref={yes} variant="danger" status={busy ? "pending" : "idle"} onClick={(e) => { void go(e.currentTarget); }}>{action}</Button>
      <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>Keep</Button></BtnRow></Stack>;
}
/** A link opens in the browser, not in the app on the Home Screen, so the invite can also be pasted here. */
function PasteInvite({ room }: { room: CoachRoom }) {
  const [typed, setTyped] = useState(""); const [wrong, setWrong] = useState(false);
  const submit = (e: FormEvent) => { e.preventDefault(); const token = inviteToken(typed);
    if (token) room.show({ kind: "invite", token }); else setWrong(true); };
  return <form className="mt-2 flex flex-col gap-2" onSubmit={submit}>
    <Field id="coach-link" label="Paste an invite link" placeholder="https://…" autoComplete="off" autoCapitalize="none" spellCheck={false} inputMode="url" value={typed}
      error={wrong ? "That is not a complete invite link." : null} onChange={(e) => { setTyped(e.target.value); setWrong(false); }} />
    {typed.trim() !== "" && <Button type="submit" variant="secondary">Open the invite</Button>}</form>;
}
function Invite({ h, room, first }: { h: AccountHandle; room: CoachRoom; first: boolean }) {
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState(""); const [theirs, setTheirs] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const form = useRef<HTMLFormElement>(null); const opener = useRef<HTMLButtonElement>(null); const share = useRef<HTMLButtonElement>(null);
  const { begin } = useAbortSlot(h);
  useFocusSwap(open, form, opener); useFocusSwap(link !== null, share);
  const make = async (e: FormEvent) => {
    e.preventDefault(); if (busy || !mine.trim() || !theirs.trim()) return;
    const job = begin(); setBusy(true); setError(null);
    try {
      const got = await inviteClient(h, mine.trim(), theirs.trim()); if (!job.alive()) return; job.done(); setBusy(false);
      if (got.ok) { setLink(inviteLink(got.value)); setSaid(""); void room.refresh(true); } else setError(got.message);
    } catch { /* another account is signed in now */ }
  };
  const copy = () => navigator.clipboard.writeText(link ?? "").then(() => setSaid("Copied."), () => setSaid("Hold the link to copy it."));
  const hand = () => { if (!link) return;
    if (typeof navigator.share !== "function") { void copy(); return; }
    navigator.share({ title: "Voice coaching", url: link }).catch((e: unknown) => { if ((e as { name?: unknown } | null)?.name !== "AbortError") void copy(); }); };
  if (link) return <Stack gap={2}><p className="m-0 text-body text-charcoal">{`Send this link to ${theirs.trim()}. It works once, for 7 days, and is shown only now.`}</p>
    <p className="well m-0 select-all break-all px-3 py-2 text-caption text-charcoal">{link}</p><StatusLine text={said} />
    <BtnRow><Button ref={share} variant="primary" onClick={hand}>Share the link</Button><Button variant="secondary" onClick={() => { void copy(); }}>Copy</Button>
      <Button variant="ghost" onClick={() => { setLink(null); setTheirs(""); setOpen(false); }}>Done</Button></BtnRow></Stack>;
  if (!open) return <Stack gap={2}>{first && <Aside>Record a note each morning: today&apos;s lifts, why you chose them and what to watch for.</Aside>}
    <BtnRow><Button ref={opener} variant="secondary" onClick={() => setOpen(true)}>Invite someone</Button></BtnRow></Stack>;
  return <form ref={form} tabIndex={-1} aria-label="Invite someone" className="flex flex-col gap-3 outline-none" onSubmit={(e) => { void make(e); }}>
    <Field id="coach-name" label="Your name, as they will see it" maxLength={60} autoComplete="name" value={mine} onChange={(e) => setMine(e.target.value)} />
    <Field id="client-name" label="Their name, for your list" maxLength={60} autoComplete="off" value={theirs} onChange={(e) => setTheirs(e.target.value)} />
    {error && <AlertLine text={error} />}
    <BtnRow><Button type="submit" variant="primary" status={busy ? "pending" : "idle"} disabled={!mine.trim() || !theirs.trim()}>Make the link</Button>
      <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></BtnRow></form>;
}
