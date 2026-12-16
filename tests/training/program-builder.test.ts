import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/public/training-art/manifest.json";
import { movementArtSrc, movementGuideFor } from "@/lib/training/movement-guide";
import {
  buildProgram, buildProgramFromTemplate, contextChecklist, prefillAnswers,
  routineNameForDay, setProgramDayCount, toggleProgramWeekday,
  type SessionLengthMinutes,
} from "@/lib/training/program-builder";
import {
  guideSummary, PROGRAM_LIBRARY,
  type ProgramGoal, type ProgramLevel,
} from "@/lib/training/program-library";
import { MAX_EXERCISES, MAX_ROUTINE_NAME } from "@/lib/training/routines-client";
import type { ScheduleCount } from "@/lib/training/schedule";
import { exerciseKey } from "@/lib/training/shared";
import { allCatalogMovements, generateProgram, type Equipment } from "@/lib/training/strength-program";

const TODAY = "2027-03-10";
const GOALS: readonly ProgramGoal[] = ["strength", "muscle", "hybrid", "mobility", "express"];
const LEVELS: readonly ProgramLevel[] = ["new", "some", "regular"];
const DAYS: readonly ScheduleCount[] = [2, 3, 4];
const EQUIPMENTS: readonly Equipment[] = ["dumbbells", "bodyweight"];
const LENGTHS: readonly SessionLengthMinutes[] = [25, 35, 45];

describe("buildProgram deterministic generation and invariants", () => {
  it("produces identical deterministic ProgramDocs with unique exercises and <= 12 per day across every combination", () => {
    for (const goal of GOALS) {
      for (const level of LEVELS) {
        for (const days of DAYS) {
          for (const equipment of EQUIPMENTS) {
            for (const lengthMinutes of LENGTHS) {
              const a = buildProgram({ goal, level, days, equipment, lengthMinutes }, { today: TODAY });
              const b = buildProgram({ goal, level, days, equipment, lengthMinutes }, { today: TODAY });
              expect(a).toEqual(b);
              expect(a.weeks).toBe(4);
              expect(a.days).toHaveLength(days);
              expect(a.schedule.count).toBe(days);
              expect(a.schedule.weekdays).toHaveLength(days);

              for (const day of a.days) {
                expect(day.exercises.length).toBeGreaterThan(0);
                expect(day.exercises.length).toBeLessThanOrEqual(MAX_EXERCISES);
                const keys = day.exercises.map(exerciseKey);
                expect(new Set(keys).size).toBe(keys.length);
                expect(routineNameForDay(a.name, day.name).length).toBeLessThanOrEqual(MAX_ROUTINE_NAME);
                expect(guideSummary(day.guide).length).toBeGreaterThan(0);
                if (day.kind === "lift") {
                  expect(day.routineId).toMatch(/^[0-9a-f-]{36}$/);
                }
              }
            }
          }
        }
      }
    }
  });

  it("scales guide ranges cleanly by experience level and session length", () => {
    const shortNew = buildProgram(
      { goal: "strength", level: "new", days: 3, equipment: "dumbbells", lengthMinutes: 25 },
      { today: TODAY },
    );
    const longReg = buildProgram(
      { goal: "strength", level: "regular", days: 3, equipment: "dumbbells", lengthMinutes: 45 },
      { today: TODAY },
    );
    expect(shortNew.days[0].guide.mode).toBe("lift");
    expect(longReg.days[0].guide.mode).toBe("lift");
    if (shortNew.days[0].guide.mode === "lift" && longReg.days[0].guide.mode === "lift") {
      expect(shortNew.days[0].guide.sets).toBeLessThan(longReg.days[0].guide.sets);
      expect(shortNew.days[0].guide.restSeconds).toBeLessThanOrEqual(longReg.days[0].guide.restSeconds);
      expect(shortNew.days[0].guide.rpe).toBe("RPE 6");
      expect(longReg.days[0].guide.rpe).toBe("RPE 7–8");
    }
  });

  it("updates day counts and toggles weekday pills without losing day count", () => {
    const base = buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 });
    expect(base.schedule.weekdays).toEqual([0, 2, 4]);

    const fourDays = setProgramDayCount(base, 4);
    expect(fourDays.days).toHaveLength(4);
    expect(fourDays.schedule.count).toBe(4);

    const moved = toggleProgramWeekday(base, 1);
    expect(moved.schedule.weekdays).toHaveLength(3);
    expect(moved.schedule.weekdays).toContain(1);
    expect(moved.days.map((d) => d.weekday)).toEqual(moved.schedule.weekdays);
  });

  it("prefills answers from 28-day session counts, schedule, and legacy strength program", () => {
    const legacy = generateProgram(4, "bodyweight");
    const prefilled = prefillAnswers({
      today: TODAY,
      sessionsLast28Days: 9,
      activeProgram: null,
      legacyStrength: legacy,
      schedule: { start: TODAY, count: 4, name: "Strength" },
      healthConnected: true,
    }, "Hill day · week 4");

    expect(prefilled.goal).toBe("hybrid");
    expect(prefilled.level).toBe("regular");
    expect(prefilled.days).toBe(4);
    expect(prefilled.equipment).toBe("bodyweight");

    const checklist = contextChecklist({
      today: TODAY,
      sessionsLast28Days: 3,
      activeProgram: null,
      legacyStrength: null,
      schedule: { start: TODAY, count: 3, name: "Strength" },
      healthConnected: true,
    });
    expect(checklist).toEqual([
      "3 sessions in the last 4 weeks",
      "3-day schedule on this device",
      "Apple Health connected",
    ]);
  });
});

describe("movement art library and curated guidance", () => {
  const publicDir = path.resolve(__dirname, "../../public");

  it("provides dedicated local SVG art and 3 curated cues for 100% of catalog and curated library movements", () => {
    const catalog = allCatalogMovements();
    expect(catalog.length).toBeGreaterThanOrEqual(40);

    const libraryMovements = PROGRAM_LIBRARY.flatMap((t) =>
      t.days.flatMap((d) => [...d.exercisesByEquipment.dumbbells, ...d.exercisesByEquipment.bodyweight]),
    );
    const all = [...new Set([...catalog, ...libraryMovements])];

    for (const movement of all) {
      const key = exerciseKey(movement);
      expect((manifest as Record<string, string>)[key], `manifest missing ${movement}`).toBeTruthy();
      const src = movementArtSrc(movement);
      expect(src.startsWith("/training-art/")).toBe(true);
      expect(existsSync(path.join(publicDir, src.slice(1))), `missing SVG file ${src}`).toBe(true);
      const guide = movementGuideFor(movement);
      expect(guide.cues).toHaveLength(3);
      for (const cue of guide.cues) expect(cue.trim().length).toBeGreaterThan(8);
    }
  });

  it("maps free-typed exercises to a valid local category fallback SVG", () => {
    const cases: [string, string][] = [
      ["Barbell back squat", "/training-art/_fallback-squat.svg"],
      ["Incline bench press", "/training-art/_fallback-push.svg"],
      ["Trap bar deadlift", "/training-art/_fallback-hinge.svg"],
      ["Weighted chin-up", "/training-art/_fallback-pull.svg"],
      ["Hanging ab crunch", "/training-art/_fallback-core.svg"],
      ["Couch hip stretch", "/training-art/_fallback-mobility.svg"],
      ["Mystery jump rope", "/training-art/_fallback-cardio.svg"],
    ];
    for (const [exercise, expected] of cases) {
      const src = movementArtSrc(exercise);
      expect(src).toBe(expected);
      expect(existsSync(path.join(publicDir, src.slice(1)))).toBe(true);
    }
  });
});
