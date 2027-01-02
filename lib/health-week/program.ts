import type { ProgramDoc } from "@/lib/training/program-builder";
import { mondayFor } from "@/lib/today/calendar";
import type { Snapshot } from "./schema";
export function strengthBlock(s: Snapshot, id: string, createdAt: string): ProgramDoc | null {
  const lifts = s.days.filter(d=>d.kind==="lift").sort((a,b)=>a.weekday-b.weekday);
  const count = lifts.length;
  if (count!==2 && count!==3 && count!==4) return null;
  return { id, createdAt, origin:"health-routine", sourceTitle:"Imported routine", name:s.name, weeks:4, templateId:"hypertrophy-split",
    goal:"muscle",level:"some",equipment:"dumbbells",minutesPerSession:Math.max(...lifts.map(d=>d.minutes)),
    progressionNote:"Use your private routine for each set and recovery check.",
    schedule:{ start:mondayFor(s.start),count,weekdays:lifts.map(d=>d.weekday) },
    days:lifts.map(d=>({
      name:d.name,kind:"lift",focus:d.name,weekday:d.weekday,minutes:d.minutes,routineId:crypto.randomUUID(),
      exercises:d.exercises.map(e=>e.name),
      guide:{mode:"lift",sets:2,reps:"See routine",restSeconds:120,rpe:"Two reps in reserve",targets:d.exercises},
    })),
  };
}
