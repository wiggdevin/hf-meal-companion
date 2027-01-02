// Curated static program library for /train; all movements come from strength-program.ts pools.
import type { ScheduleCount } from "@/lib/training/schedule";
import type { Equipment } from "@/lib/training/strength-program";

export type ProgramTemplateId = "strength-foundation" | "hypertrophy-split" | "hybrid-run-lift" | "mobility-recovery" | "express-25";
export type ProgramGoal = "strength" | "muscle" | "hybrid" | "mobility" | "express";
export type ProgramLevel = "new" | "some" | "regular";
export type ExerciseTarget = { name: string; sets: number; low: number; high: number; unit: "reps" | "seconds" | "per side" };
export type DayGuide =
  | { mode: "lift"; sets: number; reps: string; restSeconds: number; rpe: string; targets?: ExerciseTarget[]; targetUnit?: ExerciseTarget["unit"] }
  | { mode: "interval"; rounds: number; workSeconds: number; restSeconds: number; holdOnly?: boolean }
  /** A run of a race plan. Null on the day of the week, because each date has its own. */ | { mode: "distance"; metres: number | null };
export type ProgramDayTemplate = { name: string; kind: "lift" | "run"; focus: string; exercisesByEquipment: Record<Equipment, readonly string[]>; guide: DayGuide; minutes: number };
export type ProgramTemplate = {
  id: ProgramTemplateId; goal: ProgramGoal; name: string; tagline: string; overview: string; weeks: 4;
  defaultDays: ScheduleCount; allowedDays: readonly ScheduleCount[]; level: string; equipment: readonly Equipment[];
  defaultEquipment: Equipment; minutesRange: string; coverExercise: string; progressionNote: string;
  days: readonly ProgramDayTemplate[];
};

const lift = (sets: number, reps: string, restSeconds: number, rpe: string): DayGuide => ({ mode: "lift", sets, reps, restSeconds, rpe });
const iv = (rounds: number, workSeconds: number, restSeconds: number, holdOnly?: boolean): DayGuide =>
  holdOnly ? { mode: "interval", rounds, workSeconds, restSeconds, holdOnly } : { mode: "interval", rounds, workSeconds, restSeconds };
const day = (name: string, kind: "lift" | "run", focus: string, dumbbells: readonly string[], bodyweight: readonly string[], guide: DayGuide, minutes: number, gym = dumbbells): ProgramDayTemplate =>
  ({ name, kind, focus, exercisesByEquipment: { dumbbells, bodyweight, gym }, guide, minutes });
const same = (name: string, kind: "lift" | "run", focus: string, list: readonly string[], guide: DayGuide, minutes: number): ProgramDayTemplate =>
  day(name, kind, focus, list, list, guide, minutes);

export const PROGRAM_LIBRARY: readonly ProgramTemplate[] = [
  {
    id: "strength-foundation", goal: "strength", name: "Strength Foundation",
    tagline: "Full-body squat, push, hinge and pull.",
    overview: "Balanced full-body strength sessions built around four foundational patterns each day. Steady rest lets you keep crisp form.",
    weeks: 4, defaultDays: 3, allowedDays: [2, 3, 4], level: "All levels", equipment: ["gym", "dumbbells", "bodyweight"], defaultEquipment: "dumbbells",
    minutesRange: "30–45 MIN", coverExercise: "Goblet squat", progressionNote: "Easy first, heavier from week 3.",
    days: [
      day("Full Body A", "lift", "Full body", ["Goblet squat", "Dumbbell floor press", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"], ["Bodyweight squat", "Push-up", "Glute bridge", "Superman pull"], lift(3, "6–10", 90, "RPE 6–7"), 35, ["Back squat", "Bench press", "Barbell Romanian deadlift", "Lat pulldown"]),
      day("Full Body B", "lift", "Full body", ["Dumbbell split squat", "Dumbbell overhead press", "Dumbbell glute bridge", "Dumbbell gorilla row"], ["Reverse lunge", "Pike push-up", "Single-leg glute bridge", "Reverse snow angel"], lift(3, "6–10", 90, "RPE 6–7"), 35, ["Leg press", "Barbell overhead press", "Conventional deadlift", "Seated cable row"]),
      day("Full Body C", "lift", "Full body", ["Dumbbell reverse lunge", "Dumbbell Arnold press", "Dumbbell sumo deadlift", "Dumbbell renegade row"], ["Split squat", "Wide push-up", "Bodyweight good morning", "Prone W raise"], lift(3, "6–10", 90, "RPE 7"), 35, ["Barbell front squat", "Incline bench press", "Barbell hip thrust", "Barbell row"]),
      day("Full Body D", "lift", "Full body", ["Dumbbell front squat", "Dumbbell floor fly", "Dumbbell single-leg deadlift", "Dumbbell reverse fly"], ["Sumo squat", "Diamond push-up", "Single-leg hip hinge", "Prone T raise"], lift(3, "6–10", 90, "RPE 7"), 35, ["Hack squat", "Machine chest press", "Seated leg curl", "Cable face pull"]),
    ],
  },
  {
    id: "hypertrophy-split", goal: "muscle", name: "Hypertrophy Split",
    tagline: "Upper / Lower × 2 for steady volume.",
    overview: "Alternating upper and lower sessions with controlled reps and shorter rest so each muscle group works twice a week.",
    weeks: 4, defaultDays: 4, allowedDays: [2, 3, 4], level: "Intermediate", equipment: ["gym", "dumbbells", "bodyweight"], defaultEquipment: "dumbbells",
    minutesRange: "35–45 MIN", coverExercise: "Dumbbell overhead press", progressionNote: "Add 1–2 reps before moving up in load.",
    days: [
      day("Upper A", "lift", "Upper body", ["Dumbbell floor press", "Dumbbell bent-over row", "Dumbbell overhead press", "Dumbbell reverse fly", "Dumbbell suitcase carry"], ["Push-up", "Superman pull", "Pike push-up", "Prone T raise", "Forearm plank"], lift(3, "8–12", 75, "RPE 7"), 40, ["Bench press", "Seated cable row", "Barbell overhead press", "Cable face pull", "Cable crunch"]),
      day("Lower A", "lift", "Lower body", ["Goblet squat", "Dumbbell Romanian deadlift", "Dumbbell split squat", "Dumbbell glute bridge", "Weighted dead bug"], ["Bodyweight squat", "Glute bridge", "Split squat", "Bodyweight good morning", "Dead bug"], lift(3, "8–12", 75, "RPE 7"), 40, ["Back squat", "Barbell Romanian deadlift", "Leg press", "Seated leg curl", "Cable Pallof press"]),
      day("Upper B", "lift", "Upper body", ["Dumbbell Arnold press", "Dumbbell gorilla row", "Dumbbell floor fly", "Dumbbell renegade row", "Dumbbell side bend"], ["Wide push-up", "Reverse snow angel", "Diamond push-up", "Prone W raise", "Hollow body hold"], lift(4, "8–12", 75, "RPE 7–8"), 45, ["Incline bench press", "Lat pulldown", "Cable triceps pushdown", "Cable biceps curl", "Cable woodchop"]),
      day("Lower B", "lift", "Lower body", ["Dumbbell front squat", "Dumbbell sumo deadlift", "Dumbbell reverse lunge", "Dumbbell single-leg deadlift", "Dumbbell Russian twist"], ["Sumo squat", "Single-leg glute bridge", "Reverse lunge", "Single-leg hip hinge", "Mountain climber"], lift(4, "8–12", 75, "RPE 7–8"), 45, ["Hack squat", "Barbell hip thrust", "Leg extension", "Seated leg curl", "Machine crunch"]),
    ],
  },
  {
    id: "hybrid-run-lift", goal: "hybrid", name: "Hybrid Run + Lift",
    tagline: "Two full-body lifts paired with two runs.",
    overview: "Keeps your legs fresh for running while building strength twice a week. Runs pair with your Endurance plan pace.",
    weeks: 4, defaultDays: 4, allowedDays: [2, 3, 4], level: "All levels", equipment: ["gym", "dumbbells", "bodyweight"], defaultEquipment: "dumbbells",
    minutesRange: "30–45 MIN", coverExercise: "Dumbbell reverse lunge", progressionNote: "Keep easy runs conversational, lifts crisp.",
    days: [
      day("Strength A", "lift", "Full body lift", ["Goblet squat", "Dumbbell floor press", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"], ["Bodyweight squat", "Push-up", "Glute bridge", "Superman pull"], lift(3, "6–10", 90, "RPE 6–7"), 35, ["Back squat", "Bench press", "Barbell Romanian deadlift", "Lat pulldown"]),
      same("Easy Run", "run", "Aerobic run", ["World's greatest stretch", "90/90 hip switch", "Downward dog pedal"], iv(1, 1800, 0), 30),
      day("Strength B", "lift", "Single-leg & upper", ["Dumbbell split squat", "Dumbbell overhead press", "Dumbbell single-leg deadlift", "Dumbbell gorilla row"], ["Reverse lunge", "Pike push-up", "Single-leg hip hinge", "Reverse snow angel"], lift(3, "8–10", 90, "RPE 7"), 35, ["Dumbbell split squat", "Barbell overhead press", "Dumbbell single-leg deadlift", "Seated cable row"]),
      same("Steady Run", "run", "Steady aerobic run", ["Cat-cow flow", "Deep squat hold", "Thoracic open book"], iv(1, 2100, 0), 35),
    ],
  },
  {
    id: "mobility-recovery", goal: "mobility", name: "Mobility & Recovery",
    tagline: "Hips, spine and shoulders in 20–25 min.",
    overview: "Calm, floor-only mobility flows using timed holds and smooth breathing. No equipment needed.",
    weeks: 4, defaultDays: 3, allowedDays: [2, 3, 4], level: "All levels", equipment: ["bodyweight"], defaultEquipment: "bodyweight",
    minutesRange: "20–25 MIN", coverExercise: "World's greatest stretch", progressionNote: "Move into comfortable range, never force.",
    days: [
      same("Hips & Spine Flow", "lift", "Mobility flow", ["World's greatest stretch", "Cat-cow flow", "90/90 hip switch", "Deep squat hold"], iv(2, 40, 15, true), 20),
      same("Upper & Back Reset", "lift", "Thoracic & shoulders", ["Thoracic open book", "Cat-cow flow", "Downward dog pedal", "Prone W raise"], iv(2, 40, 15, true), 20),
      same("Full-Body Unwind", "lift", "Full-body mobility", ["World's greatest stretch", "90/90 hip switch", "Thoracic open book", "Downward dog pedal"], iv(2, 45, 15, true), 25),
      same("Core & Posture Flow", "lift", "Gentle stability", ["Cat-cow flow", "Dead bug", "Deep squat hold", "Prone T raise"], iv(2, 35, 15, true), 20),
    ],
  },
  {
    id: "express-25", goal: "express", name: "Express 25-Min",
    tagline: "4-movement timed circuit, 40 s on / 20 s off.",
    overview: "Fast, focused full-body circuits using a built-in work/rest timer so you finish in 25 minutes flat.",
    weeks: 4, defaultDays: 3, allowedDays: [2, 3, 4], level: "All levels", equipment: ["bodyweight", "dumbbells"], defaultEquipment: "bodyweight",
    minutesRange: "25 MIN", coverExercise: "Mountain climber", progressionNote: "Steady pace first, add a 4th round in week 3.",
    days: [
      day("Express Circuit A", "lift", "Timed circuit", ["Goblet squat", "Dumbbell floor press", "Dumbbell bent-over row", "Weighted dead bug"], ["Bodyweight squat", "Push-up", "Glute bridge", "Mountain climber"], iv(3, 40, 20), 25),
      day("Express Circuit B", "lift", "Timed circuit", ["Dumbbell reverse lunge", "Dumbbell overhead press", "Dumbbell Romanian deadlift", "Dumbbell Russian twist"], ["Reverse lunge", "Pike push-up", "Single-leg glute bridge", "Forearm plank"], iv(3, 40, 20), 25),
      day("Express Circuit C", "lift", "Timed circuit", ["Dumbbell sumo deadlift", "Dumbbell Arnold press", "Dumbbell gorilla row", "Dumbbell suitcase carry"], ["Sumo squat", "Wide push-up", "Superman pull", "Hollow body hold"], iv(3, 40, 20), 25),
      day("Express Circuit D", "lift", "Timed circuit", ["Dumbbell split squat", "Dumbbell floor fly", "Dumbbell renegade row", "Dumbbell side bend"], ["Split squat", "Diamond push-up", "Reverse snow angel", "Dead bug"], iv(3, 40, 20), 25),
    ],
  },
];

export const programTemplateById = (id: ProgramTemplateId): ProgramTemplate =>
  PROGRAM_LIBRARY.find((p) => p.id === id) ?? PROGRAM_LIBRARY[0];
export const programTemplateForGoal = (goal: ProgramGoal): ProgramTemplate =>
  PROGRAM_LIBRARY.find((p) => p.goal === goal) ?? PROGRAM_LIBRARY[0];
/** What a program is done with. One without movements for a gym is done with the dumbbells that are there. */
export const equipmentFor = (t: ProgramTemplate, wanted: Equipment | undefined): Equipment => {
  const has = wanted === "gym" && !t.equipment.includes("gym") ? "dumbbells" : wanted; return has && t.equipment.includes(has) ? has : t.defaultEquipment;
};
export { guideSummary } from "@/lib/training/guide-text";
