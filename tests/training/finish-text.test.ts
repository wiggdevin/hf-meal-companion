import { expect, it } from "vitest";
import { finishText } from "@/components/training/studio/session-controls";
import type { TrainingSession } from "@/lib/training/schema";

const lift = (...sets: [string, boolean][]) => ({ kind: "lift", sets: sets.map(([exercise, done], i) => ({ id: `s${i}`, exercise, done, removedAt: null })) }) as unknown as TrainingSession;

it("counts an exercise nobody began as an exercise, and a set left open as a set", () => {
  expect(finishText(lift(["Squat", true], ["Row", false], ["Press", false]))).toMatch(/^1 set is done, 2 exercises not started\. /);
  expect(finishText(lift(["Squat", true], ["squat", false]))).toMatch(/^1 set is done, 1 not done\. /);
  expect(finishText(lift(["Squat", true], ["Squat", true]))).toMatch(/^2 sets are done\. /);
});
