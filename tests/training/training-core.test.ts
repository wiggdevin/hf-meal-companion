/** Training pure invariants: late-pause finish, one-copy import guard, program builder + art manifest, and shared time/zone rules. */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import manifest from "@/public/training-art/manifest.json";
import { routineNameForDay } from "@/lib/training/active-program";
import { ianaTimeZoneSchema, MAX_WORKOUT_KCAL } from "@/lib/health/contract";
import { MAX_WORKOUT_MINUTES } from "@/lib/health/workouts";
import { movementArtSrc, movementGuideFor } from "@/lib/training/movement-guide";
import { pastInstantAt } from "@/lib/training/past-instant";
import { buildProgram, buildProgramFromTemplate, contextChecklist, prefillAnswers, setProgramDayCount, toggleProgramWeekday } from "@/lib/training/program-builder";
import { guideSummary, PROGRAM_LIBRARY } from "@/lib/training/program-library";
import { MAX_EXERCISES, MAX_ROUTINE_NAME } from "@/lib/training/routines-client";
import { trainingOpSchema, trainingStartSchema } from "@/lib/training/schema";
import { activeMs, applyOp, applyOps, startSession } from "@/lib/training/session";
import { exerciseKey, MAX_SESSION_KCAL, MAX_SESSION_MINUTES, restRemainingMs } from "@/lib/training/shared";
import { allCatalogMovements, generateProgram, movementCategory, movementsFor } from "@/lib/training/strength-program";
import { at, ZONE } from "@/tests/fixtures/jados-health/training";

const HOUR = 60, TODAY = "2027-03-10", NY = "America/New_York";
const op = (m: number, type: string, extra: Record<string, unknown> = {}) =>
  trainingOpSchema.parse({ opId: randomUUID(), at: at(m).toISOString(), type, ...extra });
const startLift = () => startSession({ id: randomUUID(), kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString() }, at(0));
const pausedInHour25 = () => applyOps(startLift(), [op(25 * HOUR, "pause")], at(25 * HOUR)).session;

describe("late-pause finish and one-copy import guard", () => {
  it("handles endGiven before/past limit, spanning pauses, unseen server pauses, and missing endGiven", () => {
    const res = applyOp(pausedInHour25(), op(HOUR, "finish", { endGiven: true }), at(26 * HOUR));
    expect(res.rejection).toBeNull();
    expect(res.session).toMatchObject({ status: "finished", endedAt: at(HOUR).toISOString(), pauses: [] });
    expect(activeMs(res.session!, at(26 * HOUR))).toBe(HOUR * 60_000);
    expect(applyOp(pausedInHour25(), op(25 * HOUR, "finish", { endGiven: true }), at(26 * HOUR)).rejection?.code).toBe("too_long");
    expect(applyOp(pausedInHour25(), op(HOUR, "finish"), at(26 * HOUR)).rejection?.code).toBe("too_long");

    const open = applyOps(startLift(), [op(30, "pause"), op(90, "resume"), op(25 * HOUR + 30, "pause")], at(25 * HOUR + 30)).session;
    const clipped = applyOp(open, op(HOUR, "finish", { endGiven: true }), at(26 * HOUR));
    expect(clipped.rejection).toBeNull();
    expect(clipped.session!.pauses).toEqual([expect.objectContaining({ endedAt: at(HOUR).toISOString() })]);
    expect(activeMs(clipped.session!, at(26 * HOUR))).toBe(30 * 60_000);
    const server = applyOps(startLift(), [op(2 * HOUR, "pause"), op(4 * HOUR, "resume")], at(4 * HOUR)).session;
    const synced = applyOps(server, [op(25 * HOUR, "pause"), op(HOUR, "finish", { endGiven: true })], at(26 * HOUR));
    expect(synced.rejection).toBeNull();
    expect(synced.session).toMatchObject({ status: "finished", endedAt: at(HOUR).toISOString(), pauses: [] });
  });

  it("keeps on-demand training modules out of static graphs and verifies dynamic import parents", () => {
    const ON_DEMAND = ["lib/training/sessions-client.ts", "lib/training/session.ts", "lib/training/schema.ts",
      "lib/training/local-entries.ts"];
    const onlyTypes = (names?: ts.NamedImportBindings | ts.NamedExportBindings, def?: ts.Identifier) =>
      !def && names !== undefined && (ts.isNamedImports(names) || ts.isNamedExports(names))
      && names.elements.length > 0 && names.elements.every((e) => e.isTypeOnly);
    const loadedWith = (file: string) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest).statements
      .flatMap((n): string[] => {
        const typesOnly = ts.isImportDeclaration(n)
          ? n.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword || onlyTypes(n.importClause?.namedBindings, n.importClause?.name)
          : ts.isExportDeclaration(n) && (n.isTypeOnly || onlyTypes(n.exportClause));
        const from = (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier;
        if (typesOnly || !from || !ts.isStringLiteral(from) || !/^(@\/|\.)/.test(from.text)) return [];
        const base = from.text.startsWith("@/") ? from.text.slice(2) : path.join(path.dirname(file), from.text);
        return [".ts", ".tsx", "/index.ts"].map((ext) => base + ext).filter(existsSync).slice(0, 1);
      });
    const graphOf = (entry: string) => {
      const found = new Map([[entry, [entry]]]);
      for (const [f, way] of found) for (const next of loadedWith(f)) if (!found.has(next)) found.set(next, [...way, next]);
      return found;
    };
    for (const entry of ["app/train/TrainView.tsx", "components/training/AccountTraining.tsx", "lib/sync/post-sync.ts"]) {
      const g = graphOf(entry);
      expect(ON_DEMAND.flatMap((f) => (g.has(f) ? [g.get(f)!.join(" > ")] : []))).toEqual([]);
    }
    const row = graphOf("components/jados/TrainRow.tsx"); // The home page loads this one, so it needs no part of the Train page either.
    expect([...ON_DEMAND, "components/training/ui.tsx", "lib/training/week-calendar.ts", "lib/training/program-builder.ts", "lib/training/routines-client.ts"].filter((f) => row.has(f))).toEqual([]);
    expect(ON_DEMAND.filter((f) => !graphOf("lib/training/sessions-client.ts").has(f))).toEqual([]);
    expect(graphOf("components/training/AccountTraining.tsx").has("components/training/store.ts")).toBe(true);
    const train = graphOf("app/train/TrainView.tsx");
    expect([train.has("components/training/TrainingArea.tsx"), train.has("components/training/AccountTraining.tsx")]).toEqual([true, false]);
    for (const f of ["lib/sync/post-sync.ts", "components/training/TrainingArea.tsx"]) {
      expect(readFileSync(f, "utf8")).toContain('import("@/lib/training/sessions-client")');
    }
  });
});

describe("buildProgram, movement art library, and shared rules", () => {
  it("generates deterministic valid programs, scales guides, updates days, and prefills context", () => {
    for (const goal of ["strength", "muscle", "hybrid", "mobility", "express"] as const) {
      for (const level of ["new", "some", "regular"] as const) {
        for (const days of [2, 3, 4] as const) {
          for (const equipment of ["dumbbells", "bodyweight", "gym"] as const) {
            for (const lengthMinutes of [25, 35, 45] as const) {
              const a = buildProgram({ goal, level, days, equipment, lengthMinutes }, { today: TODAY });
              expect(a).toEqual(buildProgram({ goal, level, days, equipment, lengthMinutes }, { today: TODAY }));
              expect([a.weeks, a.days.length, a.schedule.count, a.schedule.weekdays.length]).toEqual([4, days, days, days]);
              for (const d of a.days) {
                expect(d.exercises.length).toBeGreaterThan(0);
                expect(d.exercises.length).toBeLessThanOrEqual(MAX_EXERCISES);
                expect(new Set(d.exercises.map(exerciseKey)).size).toBe(d.exercises.length);
                expect(routineNameForDay(a.name, d.name).length).toBeLessThanOrEqual(MAX_ROUTINE_NAME);
                expect(guideSummary(d.guide).length).toBeGreaterThan(0);
                if (d.kind === "lift") expect(d.routineId).toMatch(/^[0-9a-f-]{36}$/);
              }
            }
          }
        }
      }
    }
    const shortNew = buildProgram({ goal: "strength", level: "new", days: 3, equipment: "dumbbells", lengthMinutes: 25 }, { today: TODAY });
    const longReg = buildProgram({ goal: "strength", level: "regular", days: 3, equipment: "dumbbells", lengthMinutes: 45 }, { today: TODAY });
    if (shortNew.days[0].guide.mode === "lift" && longReg.days[0].guide.mode === "lift") {
      expect(shortNew.days[0].guide.sets).toBeLessThan(longReg.days[0].guide.sets);
      expect(shortNew.days[0].guide.restSeconds).toBeLessThanOrEqual(longReg.days[0].guide.restSeconds);
      expect([shortNew.days[0].guide.rpe, longReg.days[0].guide.rpe]).toEqual(["RPE 6", "RPE 7–8"]);
    } else throw new Error("expected lift guides");

    // A gym has its big lifts at every level, and what is not made for a gym is done with its dumbbells, or with none.
    for (const level of ["new", "some", "regular"] as const) expect(buildProgram({ goal: "strength", level, days: 4, equipment: "gym", lengthMinutes: 35 }, { today: TODAY }).days.map((d) => d.exercises)).toEqual(generateProgram(4, "gym").days.map((d) => d.exercises));
    expect((["muscle", "hybrid", "express", "mobility"] as const).map((goal) => buildProgram({ goal, level: "some", days: 3, equipment: "gym", lengthMinutes: 25 }, { today: TODAY }).equipment)).toEqual(["gym", "gym", "dumbbells", "bodyweight"]);

    const base = buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 });
    expect(base.schedule.weekdays).toEqual([0, 2, 4]);
    expect([setProgramDayCount(base, 4).schedule.count, setProgramDayCount(base, 4).days.length]).toEqual([4, 4]);
    const moved = toggleProgramWeekday(base, 1);
    expect(moved.schedule.weekdays).toHaveLength(3); expect(moved.schedule.weekdays).toContain(1);
    // It starts on a Wednesday, and the first training day from there on is its first workout, also after a day was moved.
    expect(base.days.map((d) => [d.name, d.weekday])).toEqual([["Full Body A", 2], ["Full Body B", 4], ["Full Body C", 0]]);
    expect(moved.days.map((d) => [d.name, d.weekday])).toEqual([["Full Body A", 2], ["Full Body B", 0], ["Full Body C", 1]]);
    const ctx = { today: TODAY, sessionsLast28Days: 9, activeProgram: null, legacyStrength: generateProgram(4, "bodyweight"),
      schedule: { start: TODAY, count: 4 as const, name: "Strength" }, healthConnected: true };
    expect(prefillAnswers(ctx, "Hill day · week 4")).toMatchObject({ goal: "hybrid", level: "regular", days: 4, equipment: "bodyweight" });
    expect(contextChecklist({ ...ctx, sessionsLast28Days: 3, legacyStrength: null, schedule: { start: TODAY, count: 3 as const, name: "Strength" } }))
      .toEqual(["3 sessions in the last 4 weeks", "3-day schedule on this device", "Apple Health connected"]);
  });

  it("ships local SVG art and 3 cues for all catalog/library/fallback movements", () => {
    const publicDir = path.resolve(__dirname, "../../public");
    const catalog = allCatalogMovements(); expect(catalog.length).toBeGreaterThanOrEqual(40);
    const lib = PROGRAM_LIBRARY.flatMap((t) => t.days.flatMap((d) => [...d.exercisesByEquipment.dumbbells, ...d.exercisesByEquipment.bodyweight]));
    for (const m of new Set([...catalog, ...lib])) {
      // The movements for a gym have no picture yet. They get the sign of a lift, and never the drawing of another movement.
      const own = (manifest as Record<string, string>)[exerciseKey(m)], src = movementArtSrc(m), gym = movementGuideFor(m).equipment === "gym";
      if (gym) expect([own, src.startsWith("data:image/svg+xml,"), /["\s]/.test(src)], m).toEqual([undefined, true, false]); else expect(own, `manifest missing ${m}`).toBeTruthy();
      expect(gym || (src.startsWith("/training-art/") && existsSync(path.join(publicDir, src.slice(1)))), `missing ${src}`).toBe(true);
      const cues = movementGuideFor(m).cues; expect(cues).toHaveLength(3);
      for (const c of cues) expect(c.trim().length).toBeGreaterThan(8);
    }
    for (const [ex, fb] of [["Barbell back squat", "_fallback-squat"], ["Decline bench press", "_fallback-push"],
      ["Trap bar deadlift", "_fallback-hinge"], ["Weighted chin-up", "_fallback-pull"], ["Hanging ab crunch", "_fallback-core"],
      ["Couch hip stretch", "_fallback-mobility"], ["Mystery jump rope", "_fallback-cardio"]] as const) {
      const src = movementArtSrc(ex);
      expect([src, existsSync(path.join(publicDir, src.slice(1)))]).toEqual([`/training-art/${fb}.svg`, true]);
    }
  });

  it("tells how each movement for a gym is done, on what, and on which side", () => {
    const inGym = movementsFor("gym"), gym = Object.entries(inGym).flatMap(([kind, names]) => names.map((m) => ({ m, kind, guide: movementGuideFor(m) }))).filter((x) => x.guide.equipment === "gym");
    expect([gym.length, new Set(gym.flatMap((x) => x.guide.cues)).size]).toEqual([23, 69]); // Three each, and none of the general ones.
    for (const { m, kind, guide } of gym) expect([movementCategory(m), guide.category, /^(Barbell|Machine|Cable)/.test(guide.equipmentLabel)], m).toEqual([kind, kind, true]);
    expect(gym.filter((x) => x.guide.side === "each").map((x) => x.m)).toEqual(["Cable Pallof press", "Cable woodchop"]);
    const lifts = PROGRAM_LIBRARY.filter((t) => t.equipment.includes("gym")).flatMap((t) => t.days.flatMap((d) => d.exercisesByEquipment.gym)); expect(lifts.filter((m) => !Object.values(inGym).flat().includes(m))).toEqual([]);
    expect(movementGuideFor("Smith machine squat")).toMatchObject({ equipment: "gym", equipmentLabel: "Gym", category: "squat" });
  });

  it("matches restRemainingMs, DST pastInstantAt, workout limits, and time-zone parity", () => {
    const rest = { setId: null, startedAt: "2027-03-10T18:10:00.000Z", endsAt: "2027-03-10T18:11:30.000Z", seconds: 90 };
    for (const [now, s] of [["2027-03-10T18:10:00.000Z", 90], ["2027-03-10T18:10:45.000Z", 45],
      ["2027-03-10T18:30:00.000Z", 0], ["2027-03-10T18:05:00.000Z", 90]] as const) {
      expect(restRemainingMs({ rest }, new Date(now))).toBe(s * 1000);
    }
    for (const [d, t, tz, now, expected] of [
      ["2027-11-07", "01:30", NY, "2027-11-07T15:00:00Z", "2027-11-07T06:30:00.000Z"],
      ["2027-11-07", "01:30", NY, "2027-11-07T06:30:00Z", "2027-11-07T06:30:00.000Z"],
      ["2027-11-07", "01:30", NY, "2027-11-07T06:29:59Z", "2027-11-07T05:30:00.000Z"],
      ["2027-11-07", "04:30", NY, "2027-11-07T15:00:00Z", "2027-11-07T09:30:00.000Z"],
      ["2027-04-04", "01:45", "Australia/Lord_Howe", "2027-04-05T00:00:00Z", "2027-04-03T15:15:00.000Z"],
      ["2027-11-08", "04:30", NY, "2027-11-07T15:00:00Z", "2027-11-08T09:30:00.000Z"],
    ] as const) expect(pastInstantAt(d, t, tz, new Date(now))?.toISOString()).toBe(expected);
    for (const [t, near, expected] of [["01:25", "05:20", "05:25"], ["01:25", "06:20", "06:25"], ["01:05", "05:10", "05:05"], ["04:30", "05:20", "09:30"]]) {
      expect(pastInstantAt("2027-11-07", t, NY, new Date("2027-11-07T15:00:00Z"), new Date(`2027-11-07T${near}:00Z`))?.toISOString()).toBe(`2027-11-07T${expected}:00.000Z`);
    }
    expect(pastInstantAt("2027-11-07", "", NY, new Date("2027-11-07T15:00:00Z"))).toBeNull();
    expect([MAX_SESSION_MINUTES, MAX_SESSION_KCAL]).toEqual([MAX_WORKOUT_MINUTES, MAX_WORKOUT_KCAL]);
    const base = { id: "0b7c2f5e-6f0e-4c9b-9a55-0d5b1c7f6a11", kind: "lift", origin: "web", startedAt: "2027-03-10T18:00:00.000Z" };
    for (const tz of ["America/New_York", "UTC", "Australia/Lord_Howe", "+05:30", "", " ", "New York", "Mars/Base", "x".repeat(65), null]) {
      expect(trainingStartSchema.safeParse({ ...base, tz }).success).toBe(ianaTimeZoneSchema.safeParse(tz).success);
    }
  });
});
