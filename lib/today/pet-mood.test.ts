import { describe, expect, it } from "vitest";
import { expectedShare, petState as ps } from "@/lib/today/pet-mood";

const targets = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
const d = (kcal: number, protein: number, cups?: number, extra: { partial?: boolean } = {}) => ({
  targets, consumed: { kcal, protein, carbs: 0, fat: 0 }, water: cups === undefined ? undefined : { cups, goal: 8 }, ...extra,
});

describe("Sprout's mood", () => {
  it.each<[string, () => void]>([
    ["expects nothing in morning and whole day by evening", () => expect([expectedShare(9), expectedShare(20)]).toEqual([0, 1])],
    ["starts morning joyful", () => expect(ps(d(0, 0, 0), 8).mood).toBe("joyful")],
    ["thrives keeping pace", () => expect(ps(d(1100, 80, 4), 14.5).mood).toBe("joyful")],
    ["never sad on shortfall (OD19)", () => {
      for (const h of [12, 14, 17, 20]) expect(ps(d(200, 10, 1), h)).toMatchObject({ mood: "content", line: "Sprout is doing fine." });
      expect(ps(d(0, 0, 0), 18)).toMatchObject({ mood: "content", vitality: 0 });
      expect(ps(d(300, 20, 1), 23, "past")).toMatchObject({ mood: "content", line: "A steady day." });
    }],
    ["never calls partial day low", () => expect(ps(d(200, 10, 1, { partial: true }), 18).mood).toBe("content")],
    ["excludes partial short totals from meter", () => expect([ps(d(200, 10, 1, { partial: true }), 18).vitality,
      ps(d(200, 10, undefined, { partial: true }), 18).vitality, ps(d(2000, 150, undefined, { partial: true }), 20).vitality])
      .toEqual([0.15, null, 1])],
    ["never low once kcal reached", () => expect(ps(d(2100, 10, 1), 19).mood).toBe("content")],
    ["content when well over kcal", () => expect(ps(d(2600, 20, 0), 19).mood).toBe("content")],
    ["leaves unknown inputs out", () => {
      const none = ps({ targets: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, consumed: targets }, 15);
      expect([ps(d(2000, 150), 20).vitality, none.vitality, none.mood]).toEqual([1, null, "content"]);
    }],
    ["sleeps at night whatever the day", () => expect([ps(d(2000, 150, 8), 22).mood, ps(d(0, 0, 0), 3).mood])
      .toEqual(["sleepy", "sleepy"])],
    ["judges past whole and future not at all", () => {
      expect(ps(d(2000, 150, 8), 23, "past")).toMatchObject({ mood: "joyful", line: "A well cared-for day." });
      expect(ps(d(0, 0, 0), 10, "future")).toMatchObject({ mood: "content", vitality: null });
    }],
    ["keeps vitality in [0, 1]", () => {
      for (const h of [6, 9, 12, 15, 18, 21]) {
        const { vitality } = ps(d(5000, 400, 20), h);
        expect(vitality).toBeGreaterThanOrEqual(0);
        expect(vitality).toBeLessThanOrEqual(1);
      }
    }],
  ])("%s", (_n, fn) => fn());
});
