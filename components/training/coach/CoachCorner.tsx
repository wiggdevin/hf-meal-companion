"use client";
import { useEffect, useRef } from "react";
import { Icon } from "@/components/jados/Kit";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import ListRow from "@/components/ui/ListRow";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import type { CoachFeed } from "@/lib/training/coach-notes";
import { toHear } from "@/lib/training/coach-room";
import { heldInvite } from "@/lib/training/held-invite";
import { INVITE_TOKEN } from "@/lib/training/limits";
import type { TrainingStore } from "../store";
import AcceptInvite from "./AcceptInvite";
import Coaching from "./Coaching";
import NoteHero from "./NoteHero";
import RecordNote from "./RecordNote";
import { useCoachRoom } from "./useRoom";

const sentToday = (feed: CoachFeed) => feed.notes.some((n) => n.mine && n.day === todayIso());
/** The top of Train: today's note from a coach, or for a coach the prompt to record one. Nothing for anyone else. */
export default function CoachCorner({ h, store, tz }: { h: AccountHandle; store: TrainingStore; tz: string }) {
  const { room, view: { feed, playback, take } } = useCoachRoom(h);
  const notes = toHear(feed);
  const note = notes.find((n) => n.id === playback.id) ?? notes[0];
  const active = feed?.clients.filter((c) => c.active) ?? [];
  const kept = take?.clip != null;
  return <>
    {note && <NoteHero key={note.id} note={note} more={notes.length - 1} room={room} playback={playback} store={store} tz={tz} />}
    {(kept || (feed && active.length > 0 && !sentToday(feed))) && <CardFrame as="section" size="sm" title={kept ? "Your voice note is not sent yet" : "This morning's voice note"}>
      <p className="m-0 text-body text-graphite">{kept ? "The recording is still here. Listen to it, then send it."
        : `Tell ${active.length === 1 ? active[0].label : "your people"} why you chose today's lifts and what to watch for.`}</p>
      <Button variant="primary" size="lg" block onClick={() => room.show({ kind: "record" })}>{kept ? "Open the recording" : "Record it"}</Button></CardFrame>}
  </>;
}
/** The coaching sheets, and the way in from an invite link, also from one that was opened before the account was set up. */
export function CoachSheets({ h }: { h: AccountHandle }) {
  const { room, view } = useCoachRoom(h); const { sheet } = view;
  const came = useRef(false);
  useEffect(() => {
    if (came.current) return; came.current = true; // Once a visit: what was closed stays closed, and nothing takes the place of an open sheet.
    const url = new URL(window.location.href); const token = url.searchParams.get("coach");
    if (token === null) { const held = sheet ? null : heldInvite(h); if (held) room.show({ kind: "invite", token: held }); return; }
    // The code works once and only for the person invited, so it does not stay in the address or the history.
    url.searchParams.delete("coach"); window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    if (INVITE_TOKEN.test(token)) room.show({ kind: "invite", token });
  }, [h, room, sheet]);
  const close = () => room.show(null);
  if (sheet === null) return null;
  if (sheet.kind === "invite") return <AcceptInvite key={sheet.token} h={h} room={room} token={sheet.token} onClose={close} />;
  return sheet.kind === "record" ? <RecordNote h={h} room={room} view={view} onClose={close} />
    : <Coaching h={h} room={room} view={view} onClose={close} />;
}
/** The way to the people who coach by voice, and to coaching them. */
export function CoachingRow({ h }: { h: AccountHandle }) {
  const { room, view: { feed } } = useCoachRoom(h);
  const people = feed?.clients.filter((c) => c.active).length ?? 0; const coaches = feed?.coaches.map((c) => c.name) ?? [];
  const meta = [coaches.length > 0 ? `Coached by ${coaches.join(", ")}` : "", people > 0 ? `Coaching ${people}` : ""].filter(Boolean).join(" · ")
    || "Hear your coach every morning, or be one";
  return <ListRow className="!px-0" title="Voice coaching" meta={meta} trailing={<Icon name="next" size={16} />} onClick={() => room.show({ kind: "coaching" })} />;
}
