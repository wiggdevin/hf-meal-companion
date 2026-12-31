"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ComponentType } from "react";
import type { SharedProgram } from "@/components/social/workout-actions";
import WorkoutList from "@/components/social/WorkoutList";
import type { ProgramSheetProps } from "@/components/training/ProgramSheet";
import Button from "@/components/ui/Button";
import Notice, { type NoticeTone } from "@/components/ui/Notice";
import { accountHandle, type AccountHandle } from "@/lib/device/account";
import type { SharedWorkout } from "@/lib/social/workout";

type Said = { tone: NoticeTone; text: string };
type Doing = "start" | "save" | "open";
type Actions = typeof import("@/components/social/workout-actions");

/** The workout or program under a post. Someone else can start it, or keep a workout with their own routines. */
export default function PostWorkout({ postId, workout, own }: { postId: string; workout: SharedWorkout; own: boolean }) {
  const router = useRouter();
  const [doing, setDoing] = useState<Doing | null>(null), [said, setSaid] = useState<Said | null>(null);
  const [program, setProgram] = useState<(SharedProgram & { Setup: ComponentType<ProgramSheetProps> }) | null>(null);
  const working = useRef(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  /** What this does is loaded when it is asked for, because most people only read. */
  async function run(what: Doing, act: (actions: Actions, h: AccountHandle) => Promise<Said | "train" | null>) {
    if (working.current) return;
    working.current = true; setDoing(what); setSaid(null);
    try {
      // Taken now: someone else can be signed in by the time that the code is there.
      const h = accountHandle(), next = await act(await import("@/components/social/workout-actions"), h);
      if (next !== "train") setSaid(next);
      else if (here.current) router.push("/train");
    } catch { setSaid({ tone: "error", text: "That did not work. Check your connection and try again." }); }
    finally { working.current = false; setDoing(null); }
  }
  const setUp = async (actions: Actions, h: AccountHandle) => {
    const { default: Setup } = await import("@/components/training/ProgramSheet"), found = actions.programOf(h, workout);
    if (found) setProgram({ ...found, Setup });
    return found ? null : actions.UNKNOWN_PROGRAM;
  };
  const action = (what: Doing, variant: "primary" | "secondary", label: string, busy: string, act: Parameters<typeof run>[1]) =>
    <Button variant={variant} size="md" aria-disabled={doing !== null || undefined} onClick={() => { void run(what, act); }}>{doing === what ? busy : label}</Button>;

  return (
    <section aria-label={`Workout ${workout.name}`} className="flex flex-col gap-2">
      <WorkoutList workout={workout} />
      {!own && (
        <div className="flex flex-wrap gap-2">
          {workout.program ? action("open", "primary", "Set up this program", "Opening…", setUp) : <>
            {action("start", "primary", "Start this workout", "Starting…", (a, h) => a.startWorkout(h, workout))}
            {action("save", "secondary", "Save to my routines", "Saving…", (a, h) => a.saveWorkout(h, postId, workout))}
          </>}
        </div>
      )}
      {said && <Notice tone={said.tone} title={said.text} />}
      {program && <program.Setup h={program.h} template={program.template} start={program.start} onClose={() => setProgram(null)}
        onStartDay={(day, equipment) => { void run("start", (a, h) => a.startProgramDay(h, day, equipment)); }} />}
    </section>
  );
}
