"use client";
import { useState } from "react";
import type { AccountHandle } from "@/lib/device/account";
import type { CoachRoom, RoomView, Take } from "@/lib/training/coach-room";
import { Aside, SheetDialog, Stack } from "../ui";
import Button from "@/components/ui/Button";
import PlanNote from "./PlanNote";
import ReviewNote from "./ReviewNote";
import SpeakNote from "./SpeakNote";

const blank = (linkId: string | null): Take => ({ id: crypto.randomUUID(), linkId, title: "", words: "", items: [], clip: null, seconds: 0 });
/** Three steps: what is on today, say it, listen and send. */
export default function RecordNote({ h, room, view, onClose }: { h: AccountHandle; room: CoachRoom; view: RoomView; onClose: () => void }) {
  const people = view.feed?.clients.filter((c) => c.active) ?? [];
  const [first] = useState(() => blank(people.length === 1 ? people[0].id : null));
  const [speaking, setSpeaking] = useState(false);
  const [sent, setSent] = useState(false);
  const take = view.take ?? first;
  const edit = (patch: Partial<Take>) => room.keep({ ...(room.snapshot().take ?? take), ...patch });
  // A new recording is a new note: the old one may have arrived without this phone hearing back.
  const speak = () => { edit({ ...(take.clip && { id: crypto.randomUUID() }), clip: null, seconds: 0, items: take.items.map((i) => ({ ...i, at: null })) }); setSpeaking(true); };
  const step = sent ? "sent" : take.clip ? "review" : speaking ? "speak" : "plan";
  const title = { plan: "Today's voice note", speak: "Recording", review: "Listen, then send", sent: "Sent" }[step];
  return <SheetDialog title={title} titleId="coach-record-title" onClose={onClose}>
    {step === "sent" && <Stack gap={4}><p role="status" className="m-0 text-body-md text-charcoal">Your note is waiting at the top of their Train page.</p>
      <Aside>You can see how many people listened under Voice coaching.</Aside><Button variant="primary" size="lg" block onClick={onClose}>Done</Button></Stack>}
    {step === "plan" && <PlanNote h={h} take={take} people={people} notes={view.feed?.notes ?? []} onEdit={edit} onSpeak={speak} />}
    {step === "speak" && <SpeakNote take={take} room={room} onEdit={edit} onStop={() => setSpeaking(false)} />}
    {step === "review" && <ReviewNote h={h} take={take} people={people} room={room} onEdit={edit}
      onAgain={speak} onSent={() => setSent(true)} />}
  </SheetDialog>;
}
