// Dated edits are replayed on the active program. A new program or a changed day invalidates the old edit.
import type { z } from "zod";
import { shiftCalendarDay, weekdayIndex } from "@/lib/today/calendar";
import { plannedDay, programDayOn, programOver } from "@/lib/training/active-program";
import { withMove } from "@/lib/training/moves";
import { harderThan, isBodyweightMove, isOneSided, movementGuideFor } from "@/lib/training/movement-guide";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { repRange } from "@/lib/training/progression";
import type { WorkoutDay, WorkoutTarget } from "@/lib/training/set-plan";
import { exerciseKey } from "@/lib/training/shared";
import { allCatalogMovements } from "@/lib/training/strength-program";
import { programDayInWeek } from "@/lib/training/week-plan";
import { workoutEdit, type Snapshot } from "./schema";
import type { TravelEquipment } from "./travel-context";

export { workoutEdit };
export type WorkoutEdit = z.infer<typeof workoutEdit>;
type DatedEdit = Exclude<WorkoutEdit, {kind:"mode"}>;
type Source = Pick<Snapshot,"start"|"days"|"temporary"|"workoutEdits">;
type Program = ProgramDoc | null | undefined;
export const activeBlock = (p: Program, today: string) =>
  p && p.schedule.start <= today && !programOver(p, today) ? p : null;

const unitOf = (name: string) => isOneSided(name) ? "per side" : "reps";
const rest = (date: string): WorkoutDay => ({weekday:weekdayIndex(date),name:"Rest",kind:"rest",minutes:0,note:"Rest day.",exercises:[]});
const same = (a:string,b:string) => exerciseKey(a) === exerciseKey(b);
const dateIn = (date:string,start:string) => date >= start && date < shiftCalendarDay(start,28);

function baseDay(s:Source, date:string, p: Program): WorkoutDay | undefined {
  const weekday=weekdayIndex(date);
  const saved=dateIn(date,s.start) ? s.days.find(x=>x.weekday===weekday) : undefined;
  if (!p) return saved;
  if (!dateIn(date,p.schedule.start)) return;
  const slot=programDayInWeek(p,date);
  // Match Today even for an edited program. A moved workout leaves a rest day behind.
  if (!slot) return saved?.kind === "cardio" && !p.days.some(d => d.weekday === weekday) ? saved : rest(date);
  const { guide, name, minutes } = slot, mins = minutes ?? p.minutesPerSession;
  if (slot.kind === "run") return { weekday, name, minutes: mins, kind: "cardio", note: slot.focus, exercises: [] };
  const progressionHigh = repRange(programDayOn(p, date)?.guide)?.high;
  const exercises = slot.exercises.flatMap((name, i): WorkoutTarget[] => {
    if (guide.mode === "distance") return [];
    if (guide.mode === "interval") return [{ name, weekly: true, sets: guide.rounds, low: guide.workSeconds, high: guide.workSeconds, unit: "seconds" }];
    const match = guide.targets?.find((t) => same(t.name, name));
    if (match) return [{ ...match, name, weekly: true, bodyweightOnly: p.equipment === "bodyweight" }];
    // A native substitution has no weight history attached to the previous movement.
    const range = repRange(guide), previous = guide.targets?.[i];
    if (range) return [{ name, weekly: true, bodyweightOnly: p.equipment === "bodyweight", progressionHigh, sets: guide.sets, ...range, unit: unitOf(name) }];
    if (!previous) return [];
    return [{ name, weekly: true, holdLoad: true, sets: previous.sets, low: previous.low, high: previous.low, unit: previous.unit === "seconds" ? "seconds" : unitOf(name) }];
  });
  return { weekday, name, minutes: mins, kind: "lift", note: slot.focus, exercises };
}

function signature(s:Source, p:Program, day:WorkoutDay) {
  return JSON.stringify([p?.id,p?.createdAt,p?.schedule.start??s.start,day.kind,day.minutes,
    day.exercises.map(x=>[exerciseKey(x.name),x.sets,x.low,x.high,x.unit])]);
}

function change(day:WorkoutDay, edit:Exclude<DatedEdit,{kind:"move"}>, available:string[]) {
  if (edit.kind==="duration") {
    if (edit.minutes>=day.minutes) throw new Error("Choose a shorter duration than the planned session.");
    return {...day,minutes:edit.minutes};
  }
  const index=day.exercises.findIndex(x=>same(x.name,edit.exercise)), goal=day.exercises[index];
  if (!goal || day.kind!=="lift") throw new Error("Choose an exercise on that day.");
  const exercises=day.exercises.slice();
  if (edit.kind==="swap") {
    const name=available.find(x=>same(x,edit.replacement));
    if (!name || day.exercises.some(x=>same(x.name,name))) throw new Error("Choose a different movement from Train or your routine.");
    const knownHold=/\b(plank|hold|hang|wall sit)\b/i.test(name);
    if (knownHold !== (goal.unit==="seconds")) throw new Error("Choose a replacement measured in the same way.");
    // Never turn bilateral work into two sides, add equipment or choose a known progression.
    const harder = harderThan(goal.name);
    if ((harder && same(harder,name)) || (goal.unit !== "per side" && isOneSided(name)) ||
      ((goal.bodyweightOnly || isBodyweightMove(goal.name)) && !isBodyweightMove(name)) ||
      (movementGuideFor(goal.name).equipment === "bodyweight" && movementGuideFor(name).equipment !== "bodyweight"))
      throw new Error("Choose a simpler variation without extra weight or added sides.");
    exercises[index]={...goal,holdLoad:true,name,high:goal.low,unit:goal.unit==="seconds"?"seconds":unitOf(name)};
  } else {
    if (edit.reps!==undefined && goal.unit==="seconds") throw new Error("This movement is timed. Adjust sets instead.");
    if ((edit.sets??goal.sets)>goal.sets || (edit.reps??goal.high)>goal.high)
      throw new Error("Keep the new target within the scheduled sets and reps.");
    const low=edit.reps??goal.low;
    exercises[index]={...goal,holdLoad:true,sets:edit.sets??goal.sets,low,high:edit.reps??goal.high};
    if (exercises[index].sets===goal.sets && exercises[index].low===goal.low && exercises[index].high===goal.high) throw new Error("That target is already in your plan.");
  }
  return {...day,exercises};
}

export function workoutCalendar(s:Source, program?:Program, travelEquipment: TravelEquipment = "bodyweight") {
  const changes=new Map<string,WorkoutDay>();
  const start=program?.schedule.start??s.start;
  const on=(date:string)=>changes.get(date)??baseDay(s,date,program);
  let moved=program;
  function apply(edit:DatedEdit, expected?:string) {
    const day=on(edit.date);
    if (!day || day.kind==="rest") throw new Error("There is no workout scheduled for that date.");
    const base=signature(s,program,day);
    if (expected && expected!==base) return;
    if (edit.kind==="move") {
      if (!dateIn(edit.to,start) || edit.to===edit.date) throw new Error("Choose another date in this block.");
      if (on(edit.to) && on(edit.to)?.kind!=="rest") throw new Error("Choose a free day so neither workout is replaced.");
      if (moved && programDayInWeek(moved,edit.date)) {
        const prior=moved;
        moved={...prior,moves:withMove(prior.moves??[],{from:edit.date,to:edit.to},d=>!!plannedDay(prior,d))};
      }
      changes.set(edit.date,rest(edit.date));
      changes.set(edit.to,{...day,weekday:weekdayIndex(edit.to)});
    } else {
      const available=edit.kind==="swap"?[...allCatalogMovements(),...s.days.flatMap(d=>d.exercises.map(x=>x.name)),
        ...program?.days.flatMap(d=>d.exercises)??[]]:[];
      changes.set(edit.date,change(day,edit,available));
    }
    return {base,edit};
  }
  for(const event of s.workoutEdits??[]) {
    try { apply(event.edit,event.base); } catch { /* The source day was removed or changed. Never apply a stale edit to its replacement. */ }
  }
  // Project an equipment-aware travel alternative on each screen. Never rewrite saved exercises or increase load.
  if (s.temporary?.kind==="away") {
    const {from,through}=s.temporary;
    for (let i=0;i<28;i++) {
      const date=shiftCalendarDay(from,i);
      if(date>through)break;
      const day=on(date);
      if(day?.kind!=="lift") continue;
      if (travelEquipment === "hotel_gym" || travelEquipment === "dumbbells") {
        const label = travelEquipment === "hotel_gym" ? "Travel · hotel gym (hold load)" : "Travel · dumbbells (hold load)";
        const exercises = day.exercises.map((ex): WorkoutTarget => ({ ...ex, holdLoad: true }));
        changes.set(date, { ...day, minutes: Math.min(day.minutes, 30), note: label, exercises });
        continue;
      }
      if(day.exercises.every(x=>x.bodyweightOnly || x.unit==="seconds")) continue;
      const exercises=["Bodyweight squat","Glute bridge","Push-up"].map((name):WorkoutTarget=>({
        name,sets:1,low:6,high:6,unit:"reps",bodyweightOnly:true,holdLoad:true,
      }));
      changes.set(date,{...day,minutes:Math.min(day.minutes,15),note:"Travel · bodyweight only",exercises});
    }
  }
  return {on,apply,changes,program:moved??null,start};
}

export const workoutOnDate=(s:Source,date:string,program?:Program,travelEquipment:TravelEquipment="bodyweight") =>
  workoutCalendar(s,program,travelEquipment).on(date);

/** An explicit, reversible reduction or calendar change. No writes and no changes to the underlying Train program. */
export function editWorkout(s:Snapshot, input:WorkoutEdit, today:string, program?:Program):Snapshot {
  const checked=workoutEdit.safeParse(input);
  if(!checked.success) throw new Error("Check the date, exercise and whole-number targets.");
  const edit=checked.data;
  if(edit.kind==="mode") {
    const next={...s};
    if(edit.mode==="usual") delete next.adjustment;
    else next.adjustment={date:today,mode:edit.mode};
    return next;
  }
  if(edit.date<today || (edit.kind==="move" && edit.to<today)) throw new Error("Past workouts cannot be changed.");
  const calendar=workoutCalendar(s,program);
  const event=calendar.apply(edit);
  if(!event) throw new Error("Reload your workout before editing.");
  const previous=(s.workoutEdits??[]).filter(({edit:e})=>e.date>=calendar.start);
  if(previous.length>=64) throw new Error("This block has reached its limit of saved changes.");
  return {...s,workoutEdits:[...previous,event]};
}
