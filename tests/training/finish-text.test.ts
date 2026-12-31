import { expect, it } from "vitest";
import { finishText } from "@/components/training/studio/session-controls";
import type { TrainingSession } from "@/lib/training/schema";

const lift = (...sets: [string, boolean][]) => ({ kind: "lift", sets: sets.map(([exercise, done], i) => ({ id: `s${i}`, exercise, done, removedAt: null })) }) as unknown as TrainingSession;

it("counts an exercise nobody began as an exercise, and a set left open as a set", () => {
  expect(finishText(lift(["Squat", true], ["Row", false], ["Press", false]))).toMatch(/^1 set is done, 2 exercises not started\. /);
  expect(finishText(lift(["Squat", true], ["squat", false]))).toMatch(/^1 set is done, 1 not done\. /);
  expect(finishText(lift(["Squat", true], ["Squat", true]))).toMatch(/^2 sets are done\. /);
});
it("counts a set for each side as one, done or still open", () => {
  const sided = lift(["Split squat", true], ["Split squat", true], ["Split squat", true], ["Split squat", true], ["Split squat", false], ["Split squat", false], ["Row", true]);
  sided.sets.slice(0, 6).forEach((set, i) => { set.side = i % 2 ? "right" : "left"; });
  expect(finishText(sided)).toMatch(/^3 sets are done, 1 not done\. /);
});
