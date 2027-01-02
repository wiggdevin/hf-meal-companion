// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { emptySnapshot } from "@/lib/health-week/schema";
import { workoutCreateSchema, type WorkoutCreate } from "@/lib/health/workouts";
import { todayIso } from "@/lib/settings/date";
import { weekdayIndex } from "@/lib/today/calendar";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { h, openTrain, sees, setUp, tap, type } from "./_harness";

setUp({ quiet: true });

function prepare(mode: "short" | "rest", program: boolean, loseReply = false) {
  const today = todayIso(), weekday = weekdayIndex(today);
  if (program) {
    const doc = buildProgramFromTemplate("strength-foundation", { today, days: 2, weekdays: [0, 4] });
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
  }
  const snapshot = emptySnapshot(today);
  snapshot.days = [{ weekday, name: "Park walk", kind: "cardio", minutes: 40, note: "Easy", exercises: [] }];
  snapshot.adjustment = { date: today, mode };
  const device = globalThis.fetch, saved: WorkoutCreate[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input) === "/api/health/routine?training=1") return Response.json({ snapshot });
    if (String(input) === "/api/health/workouts" && init?.method === "POST") {
      const workout = workoutCreateSchema.parse(JSON.parse(String(init.body)));
      saved.push(workout);
      if (loseReply && saved.length === 1) throw new Error("lost response");
      return Response.json({ workout: { ...workout, id: "new", source: "manual", rev: 1 } });
    }
    return device(input, init);
  };
  return saved;
}

it.each([true, false])("offers the scaled walk, cancels and saves actual minutes once (program %s)", async program => {
  const saved = prepare("short", program);
  await openTrain(false);
  await tap("Log cardio");
  expect((screen.getByLabelText("Minutes completed") as HTMLInputElement).value).toBe("20");
  await tap("Cancel");
  expect(saved).toEqual([]);
  await tap("Log cardio");
  type("Minutes completed", "18");
  await tap("Save cardio");
  await sees("Park walk logged today.");
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ title: "Park walk", modality: "endurance" });
  expect(Date.parse(saved[0].end) - Date.parse(saved[0].start)).toBe(18 * 60000);
  expect(screen.queryByRole("button", { name: "Log cardio" })).toBeNull();
});
it("keeps the workout action off on rest days", async () => {
  prepare("rest", true);
  await openTrain(false);
  await sees(/Rest today. Your other days/);
  expect(screen.queryByRole("button", { name: "Log cardio" })).toBeNull();
});

it("retries the same request after a lost response and a closed form", async () => {
  const saved = prepare("short", true, true);
  await openTrain(false);
  await tap("Log cardio");
  type("Minutes completed", "16");
  await tap("Save cardio");
  await sees(/Couldn’t confirm/);
  await tap("Cancel");
  await tap("Log cardio");
  expect((screen.getByLabelText("Minutes completed") as HTMLInputElement).value).toBe("16");
  await tap("Save cardio");
  await sees("Park walk logged today.");
  expect(saved).toHaveLength(2);
  expect(saved[1]).toEqual(saved[0]);
  expect(document.activeElement?.textContent).toBe("Park walk logged today.");
});
