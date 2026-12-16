/**
 * Curated static program library for `/train` (Blueprint §2.3).
 * Every movement comes from the existing `strength-program.ts` catalog & extra pools so every
 * exercise has local SVG art, curated form cues, and safe equipment hygiene.
 */
import type { ScheduleCount } from "@/lib/training/schedule";
import type { Equipment } from "@/lib/training/strength-program";

export type ProgramTemplateId =
  | "strength-foundation"
  | "hypertrophy-split"
  | "hybrid-run-lift"
  | "mobility-recovery"
  | "express-25";

export type ProgramGoal = "strength" | "muscle" | "hybrid" | "mobility" | "express";
export type ProgramLevel = "new" | "some" | "regular";

export type DayGuide =
  | {
      mode: "lift";
      sets: number;
      reps: string;
      restSeconds: number;
      rpe: string;
    }
  | {
      mode: "interval";
      rounds: number;
      workSeconds: number;
      restSeconds: number;
      holdOnly?: boolean;
    };

export type ProgramDayTemplate = {
  name: string;
  kind: "lift" | "run";
  focus: string;
  exercisesByEquipment: Record<Equipment, readonly string[]>;
  guide: DayGuide;
  minutes: number;
};

export type ProgramTemplate = {
  id: ProgramTemplateId;
  goal: ProgramGoal;
  name: string;
  tagline: string;
  overview: string;
  weeks: 4;
  defaultDays: ScheduleCount;
  allowedDays: readonly ScheduleCount[];
  level: string;
  equipment: readonly Equipment[];
  defaultEquipment: Equipment;
  minutesRange: string;
  coverExercise: string;
  badge: string;
  progressionNote: string;
  days: readonly ProgramDayTemplate[];
};

export const PROGRAM_LIBRARY: readonly ProgramTemplate[] = [
  {
    id: "strength-foundation",
    goal: "strength",
    name: "Strength Foundation",
    tagline: "Full-body squat, push, hinge and pull.",
    overview: "Balanced full-body strength sessions built around four foundational patterns each day. Steady rest lets you keep crisp form.",
    weeks: 4,
    defaultDays: 3,
    allowedDays: [2, 3, 4],
    level: "All levels",
    equipment: ["dumbbells", "bodyweight"],
    defaultEquipment: "dumbbells",
    minutesRange: "30–45 MIN",
    coverExercise: "Goblet squat",
    badge: "Strength",
    progressionNote: "4 weeks · Easy first, heavier from week 3.",
    days: [
      {
        name: "Full Body A",
        kind: "lift",
        focus: "Full body",
        exercisesByEquipment: {
          dumbbells: ["Goblet squat", "Dumbbell floor press", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"],
          bodyweight: ["Bodyweight squat", "Push-up", "Glute bridge", "Superman pull"],
        },
        guide: { mode: "lift", sets: 3, reps: "6–10", restSeconds: 90, rpe: "RPE 6–7" },
        minutes: 35,
      },
      {
        name: "Full Body B",
        kind: "lift",
        focus: "Full body",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell split squat", "Dumbbell overhead press", "Dumbbell glute bridge", "Dumbbell gorilla row"],
          bodyweight: ["Reverse lunge", "Pike push-up", "Single-leg glute bridge", "Reverse snow angel"],
        },
        guide: { mode: "lift", sets: 3, reps: "6–10", restSeconds: 90, rpe: "RPE 6–7" },
        minutes: 35,
      },
      {
        name: "Full Body C",
        kind: "lift",
        focus: "Full body",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell reverse lunge", "Dumbbell Arnold press", "Dumbbell sumo deadlift", "Dumbbell renegade row"],
          bodyweight: ["Split squat", "Wide push-up", "Bodyweight good morning", "Prone W raise"],
        },
        guide: { mode: "lift", sets: 3, reps: "6–10", restSeconds: 90, rpe: "RPE 7" },
        minutes: 35,
      },
      {
        name: "Full Body D",
        kind: "lift",
        focus: "Full body",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell front squat", "Dumbbell floor fly", "Dumbbell single-leg deadlift", "Dumbbell reverse fly"],
          bodyweight: ["Sumo squat", "Diamond push-up", "Single-leg hip hinge", "Prone T raise"],
        },
        guide: { mode: "lift", sets: 3, reps: "6–10", restSeconds: 90, rpe: "RPE 7" },
        minutes: 35,
      },
    ],
  },
  {
    id: "hypertrophy-split",
    goal: "muscle",
    name: "Hypertrophy Split",
    tagline: "Upper / Lower × 2 for steady volume.",
    overview: "Alternating upper and lower sessions with controlled reps and shorter rest so each muscle group works twice a week.",
    weeks: 4,
    defaultDays: 4,
    allowedDays: [2, 3, 4],
    level: "Intermediate",
    equipment: ["dumbbells", "bodyweight"],
    defaultEquipment: "dumbbells",
    minutesRange: "35–45 MIN",
    coverExercise: "Dumbbell overhead press",
    badge: "Muscle",
    progressionNote: "4 weeks · Add 1–2 reps before moving up in load.",
    days: [
      {
        name: "Upper A",
        kind: "lift",
        focus: "Upper body",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell floor press", "Dumbbell bent-over row", "Dumbbell overhead press", "Dumbbell reverse fly", "Dumbbell suitcase carry"],
          bodyweight: ["Push-up", "Superman pull", "Pike push-up", "Prone T raise", "Forearm plank"],
        },
        guide: { mode: "lift", sets: 3, reps: "8–12", restSeconds: 75, rpe: "RPE 7" },
        minutes: 40,
      },
      {
        name: "Lower A",
        kind: "lift",
        focus: "Lower body",
        exercisesByEquipment: {
          dumbbells: ["Goblet squat", "Dumbbell Romanian deadlift", "Dumbbell split squat", "Dumbbell glute bridge", "Weighted dead bug"],
          bodyweight: ["Bodyweight squat", "Glute bridge", "Split squat", "Bodyweight good morning", "Dead bug"],
        },
        guide: { mode: "lift", sets: 3, reps: "8–12", restSeconds: 75, rpe: "RPE 7" },
        minutes: 40,
      },
      {
        name: "Upper B",
        kind: "lift",
        focus: "Upper body",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell Arnold press", "Dumbbell gorilla row", "Dumbbell floor fly", "Dumbbell renegade row", "Dumbbell side bend"],
          bodyweight: ["Wide push-up", "Reverse snow angel", "Diamond push-up", "Prone W raise", "Hollow body hold"],
        },
        guide: { mode: "lift", sets: 4, reps: "8–12", restSeconds: 75, rpe: "RPE 7–8" },
        minutes: 45,
      },
      {
        name: "Lower B",
        kind: "lift",
        focus: "Lower body",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell front squat", "Dumbbell sumo deadlift", "Dumbbell reverse lunge", "Dumbbell single-leg deadlift", "Dumbbell Russian twist"],
          bodyweight: ["Sumo squat", "Single-leg glute bridge", "Reverse lunge", "Single-leg hip hinge", "Mountain climber"],
        },
        guide: { mode: "lift", sets: 4, reps: "8–12", restSeconds: 75, rpe: "RPE 7–8" },
        minutes: 45,
      },
    ],
  },
  {
    id: "hybrid-run-lift",
    goal: "hybrid",
    name: "Hybrid Run + Lift",
    tagline: "Two full-body lifts paired with two runs.",
    overview: "Keeps your legs fresh for running while building strength twice a week. Runs pair with your Endurance plan pace.",
    weeks: 4,
    defaultDays: 4,
    allowedDays: [2, 3, 4],
    level: "All levels",
    equipment: ["dumbbells", "bodyweight"],
    defaultEquipment: "dumbbells",
    minutesRange: "30–45 MIN",
    coverExercise: "Dumbbell reverse lunge",
    badge: "Hybrid",
    progressionNote: "4 weeks · Keep easy runs conversational, lifts crisp.",
    days: [
      {
        name: "Strength A",
        kind: "lift",
        focus: "Full body lift",
        exercisesByEquipment: {
          dumbbells: ["Goblet squat", "Dumbbell floor press", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"],
          bodyweight: ["Bodyweight squat", "Push-up", "Glute bridge", "Superman pull"],
        },
        guide: { mode: "lift", sets: 3, reps: "6–10", restSeconds: 90, rpe: "RPE 6–7" },
        minutes: 35,
      },
      {
        name: "Easy Run",
        kind: "run",
        focus: "Aerobic run",
        exercisesByEquipment: {
          dumbbells: ["World's greatest stretch", "90/90 hip switch", "Downward dog pedal"],
          bodyweight: ["World's greatest stretch", "90/90 hip switch", "Downward dog pedal"],
        },
        guide: { mode: "interval", rounds: 1, workSeconds: 1800, restSeconds: 0 },
        minutes: 30,
      },
      {
        name: "Strength B",
        kind: "lift",
        focus: "Single-leg & upper",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell split squat", "Dumbbell overhead press", "Dumbbell single-leg deadlift", "Dumbbell gorilla row"],
          bodyweight: ["Reverse lunge", "Pike push-up", "Single-leg hip hinge", "Reverse snow angel"],
        },
        guide: { mode: "lift", sets: 3, reps: "8–10", restSeconds: 90, rpe: "RPE 7" },
        minutes: 35,
      },
      {
        name: "Steady Run",
        kind: "run",
        focus: "Steady aerobic run",
        exercisesByEquipment: {
          dumbbells: ["Cat-cow flow", "Deep squat hold", "Thoracic open book"],
          bodyweight: ["Cat-cow flow", "Deep squat hold", "Thoracic open book"],
        },
        guide: { mode: "interval", rounds: 1, workSeconds: 2100, restSeconds: 0 },
        minutes: 35,
      },
    ],
  },
  {
    id: "mobility-recovery",
    goal: "mobility",
    name: "Mobility & Recovery",
    tagline: "Hips, spine and shoulders in 20–25 min.",
    overview: "Calm, floor-only mobility flows using timed holds and smooth breathing. No equipment needed.",
    weeks: 4,
    defaultDays: 3,
    allowedDays: [2, 3, 4],
    level: "All levels",
    equipment: ["bodyweight"],
    defaultEquipment: "bodyweight",
    minutesRange: "20–25 MIN",
    coverExercise: "World's greatest stretch",
    badge: "Mobility",
    progressionNote: "4 weeks · Move into comfortable range, never force.",
    days: [
      {
        name: "Hips & Spine Flow",
        kind: "lift",
        focus: "Mobility flow",
        exercisesByEquipment: {
          dumbbells: ["World's greatest stretch", "Cat-cow flow", "90/90 hip switch", "Deep squat hold"],
          bodyweight: ["World's greatest stretch", "Cat-cow flow", "90/90 hip switch", "Deep squat hold"],
        },
        guide: { mode: "interval", rounds: 2, workSeconds: 40, restSeconds: 15, holdOnly: true },
        minutes: 20,
      },
      {
        name: "Upper & Back Reset",
        kind: "lift",
        focus: "Thoracic & shoulders",
        exercisesByEquipment: {
          dumbbells: ["Thoracic open book", "Cat-cow flow", "Downward dog pedal", "Prone W raise"],
          bodyweight: ["Thoracic open book", "Cat-cow flow", "Downward dog pedal", "Prone W raise"],
        },
        guide: { mode: "interval", rounds: 2, workSeconds: 40, restSeconds: 15, holdOnly: true },
        minutes: 20,
      },
      {
        name: "Full-Body Unwind",
        kind: "lift",
        focus: "Full-body mobility",
        exercisesByEquipment: {
          dumbbells: ["World's greatest stretch", "90/90 hip switch", "Thoracic open book", "Downward dog pedal"],
          bodyweight: ["World's greatest stretch", "90/90 hip switch", "Thoracic open book", "Downward dog pedal"],
        },
        guide: { mode: "interval", rounds: 2, workSeconds: 45, restSeconds: 15, holdOnly: true },
        minutes: 25,
      },
      {
        name: "Core & Posture Flow",
        kind: "lift",
        focus: "Gentle stability",
        exercisesByEquipment: {
          dumbbells: ["Cat-cow flow", "Dead bug", "Deep squat hold", "Prone T raise"],
          bodyweight: ["Cat-cow flow", "Dead bug", "Deep squat hold", "Prone T raise"],
        },
        guide: { mode: "interval", rounds: 2, workSeconds: 35, restSeconds: 15, holdOnly: true },
        minutes: 20,
      },
    ],
  },
  {
    id: "express-25",
    goal: "express",
    name: "Express 25-Min",
    tagline: "4-movement timed circuit, 40 s on / 20 s off.",
    overview: "Fast, focused full-body circuits using a built-in work/rest timer so you finish in 25 minutes flat.",
    weeks: 4,
    defaultDays: 3,
    allowedDays: [2, 3, 4],
    level: "All levels",
    equipment: ["bodyweight", "dumbbells"],
    defaultEquipment: "bodyweight",
    minutesRange: "25 MIN",
    coverExercise: "Mountain climber",
    badge: "Express",
    progressionNote: "4 weeks · Steady pace first, add a 4th round in week 3.",
    days: [
      {
        name: "Express Circuit A",
        kind: "lift",
        focus: "Timed circuit",
        exercisesByEquipment: {
          dumbbells: ["Goblet squat", "Dumbbell floor press", "Dumbbell bent-over row", "Weighted dead bug"],
          bodyweight: ["Bodyweight squat", "Push-up", "Glute bridge", "Mountain climber"],
        },
        guide: { mode: "interval", rounds: 3, workSeconds: 40, restSeconds: 20 },
        minutes: 25,
      },
      {
        name: "Express Circuit B",
        kind: "lift",
        focus: "Timed circuit",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell reverse lunge", "Dumbbell overhead press", "Dumbbell Romanian deadlift", "Dumbbell Russian twist"],
          bodyweight: ["Reverse lunge", "Pike push-up", "Single-leg glute bridge", "Forearm plank"],
        },
        guide: { mode: "interval", rounds: 3, workSeconds: 40, restSeconds: 20 },
        minutes: 25,
      },
      {
        name: "Express Circuit C",
        kind: "lift",
        focus: "Timed circuit",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell sumo deadlift", "Dumbbell Arnold press", "Dumbbell gorilla row", "Dumbbell suitcase carry"],
          bodyweight: ["Sumo squat", "Wide push-up", "Superman pull", "Hollow body hold"],
        },
        guide: { mode: "interval", rounds: 3, workSeconds: 40, restSeconds: 20 },
        minutes: 25,
      },
      {
        name: "Express Circuit D",
        kind: "lift",
        focus: "Timed circuit",
        exercisesByEquipment: {
          dumbbells: ["Dumbbell split squat", "Dumbbell floor fly", "Dumbbell renegade row", "Dumbbell side bend"],
          bodyweight: ["Split squat", "Diamond push-up", "Reverse snow angel", "Dead bug"],
        },
        guide: { mode: "interval", rounds: 3, workSeconds: 40, restSeconds: 20 },
        minutes: 25,
      },
    ],
  },
];

export function programTemplateById(id: ProgramTemplateId): ProgramTemplate {
  return PROGRAM_LIBRARY.find((p) => p.id === id) ?? PROGRAM_LIBRARY[0];
}

export function programTemplateForGoal(goal: ProgramGoal): ProgramTemplate {
  return PROGRAM_LIBRARY.find((p) => p.goal === goal) ?? PROGRAM_LIBRARY[0];
}

export function guideSummary(guide: DayGuide): string {
  if (guide.mode === "lift") {
    return `${guide.sets} × ${guide.reps} · rest ${guide.restSeconds} s`;
  }
  if (guide.holdOnly) {
    return `${guide.rounds} × ${guide.workSeconds} s holds`;
  }
  if (guide.workSeconds >= 600) {
    return `${Math.round(guide.workSeconds / 60)} min steady`;
  }
  return `${guide.rounds} rounds · ${guide.workSeconds} s work / ${guide.restSeconds} s rest`;
}
