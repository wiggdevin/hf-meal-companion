"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Button, { buttonClasses } from "@/components/ui/Button";
import type { AccountHandle } from "@/lib/device/account";
import { acceptInvite, lookAtInvite, type CoachRefusal } from "@/lib/training/coach-notes-client";
import type { CoachRoom } from "@/lib/training/coach-room";
import { dropInvite, heldInvite } from "@/lib/training/held-invite";
import { focusAfter } from "../place";
import { AlertLine, Aside, SheetDialog, Stack, StatusLine, useAbortSlot } from "../ui";

/** Answers that stay the same however often it is tried. */
const FINAL = new Set(["invite_unusable", "own_invite", "conflict"]);

/** Who is asking, what they will and will not see, and one button. Nothing is joined by opening the link. */
export default function AcceptInvite({ h, room, token, onClose }: { h: AccountHandle; room: CoachRoom; token: string; onClose: () => void }) {
  const [coach, setCoach] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CoachRefusal | null>(null);
  /** It was opened before this account was set up, so it is still kept here. Without a birth date it waits for one. */
  const [held] = useState(() => heldInvite(h) === token);
  const waits = held && error?.code === "adult_required";
  const [tries, setTries] = useState(0);
  const { begin, cancel } = useAbortSlot(h); const close = useRef<HTMLButtonElement>(null);
  // The accept has a slot of its own: Train drawing again restarts the look, which must not give up on the answer.
  const sending = useAbortSlot(h);
  useEffect(() => {
    const job = begin();
    lookAtInvite(h, token, job.signal).then((got) => {
      if (got.ok ? got.value.accepted : FINAL.has(got.code)) dropInvite(h, token);
      if (!job.alive()) return; job.done();
      if (got.ok) { setCoach(got.value.coachName); setJoined((was) => was || got.value.accepted); } else setError(got);
    }, () => undefined);
    return cancel;
  }, [h, token, tries, begin, cancel]);
  const accept = async (pressed: Element) => {
    if (busy) return; const job = sending.begin(); setBusy(true); setError(null);
    try {
      const got = await acceptInvite(h, token); if (got.ok || FINAL.has(got.code)) dropInvite(h, token);
      if (!job.alive()) return; job.done(); setBusy(false);
      if (got.ok) { setJoined(true); focusAfter(pressed, close.current); void room.refresh(true); } else setError(got);
    } catch { /* another account is signed in now */ }
  };
  return <SheetDialog title={joined ? "You're connected" : "Voice coaching"} titleId="coach-invite-title" onClose={onClose}><Stack gap={4}>
    <StatusLine quiet={coach !== null || error !== null} text={joined ? `Connected with ${coach}.` : coach === null && !error ? "Checking the invite" : ""} />
    {coach !== null && (joined
      ? <p className="m-0 text-body-md text-charcoal">{`When ${coach} records a note, it waits for you at the top of Train.`}</p>
      : <><p className="m-0 text-title font-semibold text-charcoal">{`${coach} wants to coach you by voice`}</p>
        <p className="m-0 text-body text-graphite">You get their voice notes: what you are doing today, why they chose it and what to watch for.</p>
        <p className="m-0 text-body text-graphite">They see only whether you listened. Not your meals, weight, health data or workouts. You can end it at any time.</p></>)}
    {error && <AlertLine text={error.message} />}
    {waits && <><Aside>Your invite waits here on Train until tomorrow.</Aside>
      <Link href="/community" className={buttonClasses({ variant: "primary", size: "lg", block: true })} onClick={onClose}>Open Community</Link></>}
    <Stack gap={2}>{coach === null && error && <Button variant="secondary" onClick={() => { setError(null); setTries((n) => n + 1); }}>Try again</Button>}
      {coach !== null && !joined && <Button variant="primary" size="lg" block status={busy ? "pending" : "idle"} onClick={(e) => { void accept(e.currentTarget); }}>{`Let ${coach} coach me`}</Button>}
      <Button ref={close} variant={joined ? "primary" : "ghost"} size="lg" block onClick={() => { dropInvite(h, token); onClose(); }}>{joined ? "Done" : waits ? "No, thanks" : "Not now"}</Button></Stack>
  </Stack></SheetDialog>;
}
