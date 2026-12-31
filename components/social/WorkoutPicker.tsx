"use client";

import { useEffect, useRef, useState } from "react";
import WorkoutList from "@/components/social/WorkoutList";
import GlassSelect from "@/components/ui/GlassSelect";
import Notice from "@/components/ui/Notice";
import type { AccountHandle } from "@/lib/device/account";
import { workoutOfProgram, workoutOfRoutine, type SharedWorkout } from "@/lib/social/workout";
import { readActiveProgram } from "@/lib/training/active-program";
import { readRoutines, type RoutinesRead } from "@/lib/training/routines-client";

const same = (a: SharedWorkout, b: SharedWorkout) => JSON.stringify(a) === JSON.stringify(b);

/** Chooses the program or the saved routine that a post holds, and shows all of what the others will see. */
export default function WorkoutPicker({ h, value, onChange }: { h: AccountHandle; value: SharedWorkout | null; onChange: (next: SharedWorkout | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [program] = useState(() => { const doc = readActiveProgram(h); return doc && workoutOfProgram(doc); });
  const [read, setRead] = useState<RoutinesRead | null>(null), [tries, setTries] = useState(0);
  useEffect(() => {
    let here = true;
    readRoutines(h).catch((): RoutinesRead => ({ state: "failed" })).then((r) => { if (here) setRead(r); });
    return () => { here = false; };
  }, [h, tries]);

  const found = [...(program ? [program] : []), ...(read?.state === "read" ? read.routines.map(workoutOfRoutine) : [])];
  // What was chosen before can be changed or gone in Train by now. It stays what it was until someone picks again.
  const all = value && !found.some((w) => same(w, value)) ? [value, ...found] : found;
  const chosen = value ? all.findIndex((w) => same(w, value)) : -1;
  return (
    <div ref={box} role="group" aria-label="Workout" tabIndex={-1} className="outline-none flex flex-col gap-2 rounded-[16px] border border-hairline bg-fog p-3">
      {all.length > 0 && (
        <>
          <span aria-hidden="true" className="text-caption text-muted">Workout to share (optional)</span>
          <GlassSelect aria-label="Workout to share (optional)" className="field-input" value={String(chosen)} onChange={(v) => onChange(all[Number(v)] ?? null)}
            options={[{ value: "-1", label: "None" }, ...all.map((w, i) => ({ value: String(i), label: w.program ? `Your program: ${w.name}` : w.name }))]} />
        </>
      )}
      {!read ? <p className="m-0 text-tiny text-muted">Reading your routines…</p>
        : read.state !== "read" ? (
          <Notice tone="attention" title={read.state === "offline" ? "Your routines need a connection" : "Your routines could not be read"}
            action={{ label: "Try again", onClick: () => { box.current?.focus(); setRead(null); setTries((n) => n + 1); } }} />
        ) : !all.length && <p className="m-0 text-caption text-graphite">Save a routine or start a program in Train, and you can share it here for others to start.</p>}
      {value && <>
        <WorkoutList workout={value} />
        <p className="m-0 text-tiny text-muted">Others see these names and exercises. They never see your weights, dates or notes.</p>
      </>}
    </div>
  );
}
