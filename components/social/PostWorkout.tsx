"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import WorkoutList from "@/components/social/WorkoutList";
import Button from "@/components/ui/Button";
import Notice, { type NoticeTone } from "@/components/ui/Notice";
import { currentAccountOrNull } from "@/lib/device/account";
import { uuidV5 } from "@/lib/foods/uuid5";
import type { SharedWorkout } from "@/lib/social/workout";
import { handToTrain } from "@/lib/training/from-post";
import { saveRoutine } from "@/lib/training/routines-client";

type Said = { tone: NoticeTone; text: string };
/** One routine for each post, so saving it twice does not make a second one. */
const ROUTINE_NS = "6d0f4c1e-52a7-4f0a-9a53-0b6c6f0f7a11";
const SAID: Record<Awaited<ReturnType<typeof saveRoutine>>["state"], Said> = {
  saved: { tone: "success", text: "Saved to your routines. You find it in Train." },
  conflict: { tone: "info", text: "You saved this before and changed it since. Your own version stays." },
  offline: { tone: "error", text: "Saving a routine needs a connection." },
  failed: { tone: "error", text: "We could not confirm that this was saved. Try again: it is not saved twice." },
};

const FAILED: Said = { tone: "error", text: "That did not work. Check your connection and try again." };

/** The workout or program under a post. Someone else can open it in Train and start it there, or keep a workout with their own routines. */
export default function PostWorkout({ postId, workout, own }: { postId: string; workout: SharedWorkout; own: boolean }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false), [said, setSaid] = useState<Said | null>(null);
  const working = useRef(false);

  function openInTrain() {
    const h = currentAccountOrNull();
    if (h && handToTrain(h, workout)) router.push("/train");
    else setSaid({ tone: "error", text: "This phone could not keep it. Free some storage, or leave private browsing, and try again." });
  }
  async function save() {
    const h = currentAccountOrNull();
    if (!h || working.current) return;
    working.current = true; setSaving(true); setSaid(null);
    try {
      const { state } = await saveRoutine(h, { id: await uuidV5(ROUTINE_NS, postId), baseRev: 0, name: workout.name, exercises: workout.days[0].exercises });
      setSaid(SAID[state]);
    } catch { setSaid(FAILED); }
    finally { working.current = false; setSaving(false); }
  }

  return (
    <section aria-label={`Workout ${workout.name}`} className="flex flex-col gap-2">
      <WorkoutList workout={workout} />
      {!own && (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="md" onClick={openInTrain}>Open in Train</Button>
          {!workout.program && (
            <Button variant="secondary" size="md" aria-disabled={saving || undefined} onClick={() => { void save(); }}>{saving ? "Saving…" : "Save to my routines"}</Button>
          )}
        </div>
      )}
      {said && <Notice tone={said.tone} title={said.text} />}
    </section>
  );
}
