/** The coach_tools lane's scorer (2026-12-09): which tools and card parts a coach step picks. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isCorrect, type Expect } from "@/scripts/eval/lane-bench/score";

const card = (parts: unknown[]) => ({ kind: "tool", calls: [{ name: "show_card", args: { parts } }] });

describe("coach_tools scoring", () => {
  it("needs the named tool, and every expected card part in args that parse", () => {
    const expect_: Expect = { coach: { tools: ["show_card"], parts: ["progress"] } };
    expect(isCorrect(expect_, card([{ part: "progress" }, { part: "note", text: "Lunch next." }]))).toBe(true);
    expect(isCorrect(expect_, card([{ part: "note", text: "Lunch next." }]))).toBe(false);
    expect(isCorrect(expect_, card([{ part: "progres" }]))).toBe(false);
    expect(isCorrect(expect_, { kind: "final", text: "You have 1570 kcal left." })).toBe(false);
  });

  it("rejects a forbidden tool and accepts a final action only when allowed", () => {
    const ideas: Expect = { coach: { tools: ["compose_meal"], noTools: ["show_card"] } };
    expect(isCorrect(ideas, { kind: "tool", calls: [{ name: "compose_meal", args: {} }] })).toBe(true);
    expect(isCorrect(ideas, { kind: "tool", calls: [{ name: "compose_meal", args: {} },
      { name: "show_card", args: { parts: [{ part: "progress" }] } }] })).toBe(false);
    const log: Expect = { coach: { tools: ["search_foods"], finalAction: true } };
    expect(isCorrect(log, { kind: "final", text: "Logged.", actions: [{ kind: "log" }] })).toBe(true);
    expect(isCorrect(log, { kind: "final", text: "Logged." })).toBe(false);
  });

  it("has a fixture for every case id it names, each with a coach expectation", () => {
    const fixtures = JSON.parse(readFileSync(path.resolve(__dirname, "../../scripts/eval/lane-bench/fixtures.json"),
      "utf8")) as { coach_tools: { cases: { id: string; text: string; expect: Expect }[] } };
    expect(fixtures.coach_tools.cases.length).toBeGreaterThanOrEqual(8);
    for (const item of fixtures.coach_tools.cases) expect("coach" in item.expect).toBe(true);
  });
});
