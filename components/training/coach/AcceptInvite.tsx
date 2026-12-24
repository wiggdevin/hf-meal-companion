"use client";
import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import type { AccountHandle } from "@/lib/device/account";
import { acceptInvite, lookAtInvite } from "@/lib/training/coach-notes-client";
import type { CoachRoom } from "@/lib/training/coach-room";
import { focusAfter } from "../place";
import { AlertLine, SheetDialog, Stack, StatusLine, useAbortSlot } from "../ui";

/** Who is asking, what they will and will not see, and one button. Nothing is joined by opening the link. */
export default function AcceptInvite({ h, room, token, onClose }: { h: AccountHandle; room: CoachRoom; token: string; onClose: () => void }) {
  const [coach, setCoach] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const { begin, cancel } = useAbortSlot(h); const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const job = begin();
    lookAtInvite(h, token, job.signal).then((got) => {
      if (!job.alive()) return; job.done();
      if (got.ok) { setCoach(got.value.coachName); setJoined(got.value.accepted); } else setError(got.message);
    }, () => undefined);
    return cancel;
  }, [h, token, tries, begin, cancel]);
  const accept = async (pressed: Element) => {
    if (busy) return; const job = begin(); setBusy(true); setError(null);
    try {
      const got = await acceptInvite(h, token); if (!job.alive()) return; job.done(); setBusy(false);
      if (got.ok) { setJoined(true); focusAfter(pressed, close.current); void room.refresh(true); } else setError(got.message);
    } catch { /* another account is signed in now */ }
  };
  return <SheetDialog title={joined ? "You're connected" : "Voice coaching"} titleId="coach-invite-title" onClose={onClose}><Stack gap={4}>
    <StatusLine quiet={coach !== null || error !== null} text={joined ? `Connected with ${coach}.` : coach === null && !error ? "Checking the invite" : ""} />
    {coach !== null && (joined
      ? <p className="m-0 text-body-md text-charcoal">{`When ${coach} records a note, it waits for you at the top of Train.`}</p>
      : <><p className="m-0 text-title font-semibold text-charcoal">{`${coach} wants to coach you by voice`}</p>
        <p className="m-0 text-body text-graphite">You get their voice notes: what you are doing today, why they chose it and what to watch for.</p>
        <p className="m-0 text-body text-graphite">They see only whether you listened. Not your meals, weight, health data or workouts. You can end it at any time.</p></>)}
    {error && <AlertLine text={error} />}
    <Stack gap={2}>{coach === null && error && <Button variant="secondary" onClick={() => { setError(null); setTries((n) => n + 1); }}>Try again</Button>}
      {coach !== null && !joined && <Button variant="primary" size="lg" block status={busy ? "pending" : "idle"} onClick={(e) => { void accept(e.currentTarget); }}>{`Let ${coach} coach me`}</Button>}
      <Button ref={close} variant={joined ? "primary" : "ghost"} size="lg" block onClick={onClose}>{joined ? "Done" : "Not now"}</Button></Stack>
  </Stack></SheetDialog>;
}
