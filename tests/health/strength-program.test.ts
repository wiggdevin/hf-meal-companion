// @vitest-environment jsdom
/**
 * Strength program generator, deterministic movement swaps, and per-account persistence
 * (docs/plans/2026-12-13-craft-spine.md line 91). Synthetic accounts only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, closeAccount, unbindAccount } from "@/lib/device/account";
import { listAccountKeys, readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { defaultStore, loadStore, resetStoreCache, saveStoreFor } from "@/lib/store";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import {
  generateProgram, readProgram, saveProgram, swapExercise,
  type Equipment, type StrengthProgram,
} from "@/lib/training/strength-program";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PROGRAM_KEY = "strength-program";

const EXTRA_EQUIPMENT = /\b(bench|barbell|cable|machine|rack|pull-?up|chin-?up|dip|box|step|chair|band|kettlebell|smith|wall|trx|ez-?bar|sled)\b/i;
const PRESCRIPTION = /\b(sets?|reps?|rpe|rir|rest|tempo|kg|lb|lbs|sec|min)\b|\d+\s*[x×]\s*\d+/i;

function collectAllSwaps(plan: StrengthProgram, dayIndex: number, exerciseIndex: number, steps = 4): string[] {
  const seen: string[] = [];
  let current = plan;
  for (let i = 0; i < steps; i += 1) {
    current = swapExercise(current, dayIndex, exerciseIndex);
    seen.push(current.days[dayIndex].exercises[exerciseIndex]);
  }
  return seen;
}

beforeEach(() => {
  localStorage.clear();
  unbindAccount();
  resetStoreCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("2-day dumbbell plan and equipment hygiene", () => {
  it("generates a 2-day dumbbell-only full-body plan with floor press and no extra equipment or prescriptions", () => {
    const plan = generateProgram(2, "dumbbells");
    expect(plan.count).toBe(2);
    expect(plan.equipment).toBe("dumbbells");
    expect(plan.days).toHaveLength(2);
    expect(new Set(plan.days.map((d) => d.name)).size).toBe(2);

    const allMovements = plan.days.flatMap((d) => d.exercises);
    expect(allMovements).toContain("Dumbbell floor press");
    for (const day of plan.days) {
      expect(day.name.trim().length).toBeGreaterThan(0);
      expect(day.name).not.toMatch(PRESCRIPTION);
      expect(day.exercises).toHaveLength(4);
      expect(new Set(day.exercises.map((e) => e.toLowerCase())).size).toBe(4);
      for (const exercise of day.exercises) {
        expect(exercise).not.toMatch(EXTRA_EQUIPMENT);
        expect(exercise).not.toMatch(PRESCRIPTION);
      }
    }
  });

  it("keeps every bodyweight movement and swap free of dumbbells, extra gear, and prescriptions", () => {
    const plan = generateProgram(4, "bodyweight");
    for (let dayIndex = 0; dayIndex < plan.days.length; dayIndex += 1) {
      for (let exerciseIndex = 0; exerciseIndex < 4; exerciseIndex += 1) {
        const cycled = collectAllSwaps(plan, dayIndex, exerciseIndex, 4);
        for (const exercise of cycled) {
          expect(exercise).not.toMatch(/\b(dumbbell|goblet)\b/i);
          expect(exercise).not.toMatch(EXTRA_EQUIPMENT);
          expect(exercise).not.toMatch(PRESCRIPTION);
        }
      }
    }
  });
});

describe("all day counts and equipment options", () => {
  it.each<[2 | 3 | 4, Equipment]>([
    [2, "dumbbells"], [3, "dumbbells"], [4, "dumbbells"],
    [2, "bodyweight"], [3, "bodyweight"], [4, "bodyweight"],
  ])("generates %i distinct full-body %s days with 4 unique movements each", (count, equipment) => {
    const first = generateProgram(count, equipment);
    const second = generateProgram(count, equipment);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.count).toBe(count);
    expect(first.equipment).toBe(equipment);
    expect(first.days).toHaveLength(count);
    expect(new Set(first.days.map((d) => d.name)).size).toBe(count);

    for (const day of first.days) {
      expect(day.exercises).toHaveLength(4);
      expect(new Set(day.exercises).size).toBe(4);
    }
  });

  it("rejects unsupported runtime counts and equipment in generateProgram", () => {
    expect(() => generateProgram(1 as never, "dumbbells")).toThrow(RangeError);
    expect(() => generateProgram(5 as never, "dumbbells")).toThrow(RangeError);
    expect(() => generateProgram(2, "barbell" as never)).toThrow(RangeError);
  });
});

describe("deterministic immutable movement swaps", () => {
  it("cycles deterministically through same-equipment, same-category alternatives without mutating the original", () => {
    const original = generateProgram(2, "dumbbells");
    const snapshot = structuredClone(original);

    for (let exerciseIndex = 0; exerciseIndex < 4; exerciseIndex += 1) {
      const start = original.days[0].exercises[exerciseIndex];
      const cycle = collectAllSwaps(original, 0, exerciseIndex, 4);
      expect(cycle).toHaveLength(4);
      expect(new Set(cycle).size).toBe(4);
      expect(cycle[0]).not.toBe(start);
      expect(cycle[3]).toBe(start);
      expect(cycle).toEqual(collectAllSwaps(original, 0, exerciseIndex, 4));
      for (const movement of cycle) {
        expect(movement).not.toMatch(EXTRA_EQUIPMENT);
        expect(movement).not.toMatch(PRESCRIPTION);
      }
    }

    const swapped = swapExercise(original, 0, 1);
    expect(swapped).not.toBe(original);
    expect(swapped.days).not.toBe(original.days);
    expect(swapped.days[0]).not.toBe(original.days[0]);
    expect(swapped.days[0].exercises).not.toBe(original.days[0].exercises);
    expect(swapped.days[1]).toEqual(original.days[1]);
    expect(original).toEqual(snapshot);
  });

  it("never introduces a duplicate exercise in a day when another exercise of that category is already present", () => {
    const plan: StrengthProgram = {
      count: 2,
      equipment: "dumbbells",
      days: [
        {
          name: "Full Body A",
          exercises: [
            "Goblet squat",
            "Dumbbell split squat",
            "Dumbbell floor press",
            "Dumbbell bent-over row",
          ],
        },
        generateProgram(2, "dumbbells").days[1],
      ],
    };

    const next = swapExercise(plan, 0, 0);
    expect(next.days[0].exercises[0]).toBe("Dumbbell reverse lunge");
    expect(new Set(next.days[0].exercises).size).toBe(4);

    // When all 4 exercises of the category already occupy the day, swap leaves the day duplicate-free.
    const fullCategoryDay: StrengthProgram = {
      count: 2,
      equipment: "dumbbells",
      days: [
        {
          name: "Full Body A",
          exercises: [
            "Goblet squat",
            "Dumbbell split squat",
            "Dumbbell reverse lunge",
            "Dumbbell front squat",
          ],
        },
        generateProgram(2, "dumbbells").days[1],
      ],
    };
    const unchanged = swapExercise(fullCategoryDay, 0, 0);
    expect(unchanged).toEqual(fullCategoryDay);
    expect(unchanged).not.toBe(fullCategoryDay);
  });

  it("returns an immutable copy unchanged for out-of-bounds indices or unrecognized data", () => {
    const plan = generateProgram(2, "bodyweight");
    const cases = [
      swapExercise(plan, -1, 0),
      swapExercise(plan, 2, 0),
      swapExercise(plan, 0, -1),
      swapExercise(plan, 0, 4),
      swapExercise(plan, 0.5, 0),
      swapExercise({ ...plan, equipment: "barbell" as never }, 0, 0),
      swapExercise({
        ...plan,
        days: [{ name: "Full Body A", exercises: ["Barbell bench press", "Push-up", "Glute bridge", "Superman pull"] }, plan.days[1]],
      }, 0, 0),
    ];
    for (const result of cases.slice(0, 5)) {
      expect(result).toEqual(plan);
      expect(result).not.toBe(plan);
    }
    expect(cases[5].days).toEqual(plan.days);
    expect(cases[6].days[0].exercises[0]).toBe("Barbell bench press");
  });
});

describe("validation of invalid saved or stored plans", () => {
  const valid = () => generateProgram(2, "dumbbells");

  const invalidPlans: [string, unknown][] = [
    ["null", null],
    ["unsupported equipment", { ...valid(), equipment: "barbell" }],
    ["extra equipment movement (bench)", {
      ...valid(),
      days: [
        { name: "Full Body A", exercises: ["Goblet squat", "Dumbbell bench press", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"] },
        valid().days[1],
      ],
    }],
    ["cross-equipment movement in dumbbell plan", {
      ...valid(),
      days: [
        { name: "Full Body A", exercises: ["Goblet squat", "Push-up", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"] },
        valid().days[1],
      ],
    }],
    ["cross-equipment movement in bodyweight plan", {
      ...generateProgram(2, "bodyweight"),
      days: [
        { name: "Full Body A", exercises: ["Goblet squat", "Push-up", "Glute bridge", "Superman pull"] },
        generateProgram(2, "bodyweight").days[1],
      ],
    }],
    ["unsupported day count", { ...valid(), count: 5 }],
    ["mismatched days length", { ...valid(), count: 3 }],
    ["wrong movement count in a day", {
      ...valid(),
      days: [
        { name: "Full Body A", exercises: ["Goblet squat", "Dumbbell floor press", "Dumbbell Romanian deadlift"] },
        valid().days[1],
      ],
    }],
    ["duplicate movement in a day (case/spacing variant)", {
      ...valid(),
      days: [
        { name: "Full Body A", exercises: ["Goblet squat", " goblet  squat ", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"] },
        valid().days[1],
      ],
    }],
    ["blank day name", {
      ...valid(),
      days: [{ ...valid().days[0], name: "   " }, valid().days[1]],
    }],
    ["duplicate day names", {
      ...valid(),
      days: [valid().days[0], { ...valid().days[1], name: "full body a" }],
    }],
    ["overlong day name", {
      ...valid(),
      days: [{ ...valid().days[0], name: "x".repeat(61) }, valid().days[1]],
    }],
  ];

  it.each(invalidPlans)("saveProgram refuses %s without overwriting an existing valid plan", (_label, bad) => {
    const a = bindAccount(A);
    const saved = valid();
    expect(saveProgram(a, saved)).toBe(true);
    expect(saveProgram(a, bad as StrengthProgram)).toBe(false);
    expect(readProgram(a)).toEqual(saved);
  });

  it.each(invalidPlans)("readProgram returns null when storage holds %s", (_label, bad) => {
    const a = bindAccount(A);
    writeAccountItem(a, PROGRAM_KEY, JSON.stringify(bad));
    expect(readProgram(a)).toBeNull();
  });

  it("readProgram returns null for malformed JSON", () => {
    const a = bindAccount(A);
    writeAccountItem(a, PROGRAM_KEY, "{not valid json");
    expect(readProgram(a)).toBeNull();
  });
});

describe("preview/decline no writes, reload, and isolation from targets/calendar", () => {
  it("previewing generated plans and swaps writes nothing to storage", () => {
    const a = bindAccount(A);
    const preview = generateProgram(2, "dumbbells");
    swapExercise(preview, 0, 0);
    swapExercise(preview, 1, 2);
    expect(localStorage.length).toBe(0);
    expect(readProgram(a)).toBeNull();
  });

  it("declining a change preserves the original program, nutrition targets, and training calendar across reload", () => {
    const a = bindAccount(A);
    const original = generateProgram(2, "dumbbells");
    expect(saveProgram(a, original)).toBe(true);

    // Seed nutrition targets in the account store and a separate training calendar entry.
    const storeWithTargets = {
      ...defaultStore(),
      settings: {
        ...defaultStore().settings,
        activeTargetProfile: {
          id: "rev-1",
          rev: 1,
          effectiveFrom: "2026-12-01",
          trainingDays: [1, 4],
          rest: { kcal: 2100, protein: 160, carbs: 210, fat: 65 },
          training: { kcal: 2400, protein: 160, carbs: 285, fat: 65 },
        },
      },
    };
    saveStoreFor(a, storeWithTargets as never);
    const scheduleJson = JSON.stringify({ start: "2026-12-14", count: 2, name: "Strength" });
    writeAccountItem(a, SCHEDULE_KEY, scheduleJson);
    const beforeStoreRaw = readAccountItem(a, "store");

    // User previews a swap and a completely different program, then declines (no saveProgram call).
    const proposedSwap = swapExercise(original, 0, 1);
    const proposedOther = generateProgram(4, "bodyweight");
    expect(proposedSwap.days[0].exercises[1]).not.toBe(original.days[0].exercises[1]);
    expect(proposedOther.equipment).toBe("bodyweight");

    // Simulate reload: unbind and rebind the same account.
    unbindAccount();
    resetStoreCache();
    const reloaded = bindAccount(A);

    expect(readProgram(reloaded)).toEqual(original);
    expect(readAccountItem(reloaded, "store")).toBe(beforeStoreRaw);
    expect(loadStore().settings.activeTargetProfile).toEqual(storeWithTargets.settings.activeTargetProfile);
    expect(readAccountItem(reloaded, SCHEDULE_KEY)).toBe(scheduleJson);
  });

  it("persists an accepted swapped program across reload without changing targets or schedule", () => {
    const a = bindAccount(A);
    const storeBefore = defaultStore();
    saveStoreFor(a, storeBefore);
    const scheduleJson = JSON.stringify({ start: "2026-12-14", count: 2, name: "Strength" });
    writeAccountItem(a, SCHEDULE_KEY, scheduleJson);
    const rawStoreBefore = readAccountItem(a, "store");

    const swapped = swapExercise(generateProgram(2, "dumbbells"), 0, 0);
    expect(saveProgram(a, swapped)).toBe(true);

    unbindAccount();
    const reloaded = bindAccount(A);
    expect(readProgram(reloaded)).toEqual(swapped);
    expect(readAccountItem(reloaded, "store")).toBe(rawStoreBefore);
    expect(readAccountItem(reloaded, SCHEDULE_KEY)).toBe(scheduleJson);
  });
});

describe("blocked storage", () => {
  it("returns false from saveProgram when localStorage.setItem throws", () => {
    const a = bindAccount(A);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });
    expect(saveProgram(a, generateProgram(2, "dumbbells"))).toBe(false);
    expect(readProgram(a)).toBeNull();
  });

  it("returns null from readProgram when localStorage.getItem throws", () => {
    const a = bindAccount(A);
    expect(saveProgram(a, generateProgram(2, "dumbbells"))).toBe(true);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("SecurityError", "SecurityError");
    });
    expect(readProgram(a)).toBeNull();
  });
});

describe("account boundaries and stale handles", () => {
  it("isolates programs by account and namespaces keys under each account", () => {
    const a = bindAccount(A);
    const planA = generateProgram(2, "dumbbells");
    expect(saveProgram(a, planA)).toBe(true);
    expect(listAccountKeys(A)).toEqual([`smc:u:${A}:${PROGRAM_KEY}`]);

    const b = bindAccount(B);
    expect(readProgram(b)).toBeNull();

    const planB = generateProgram(3, "bodyweight");
    expect(saveProgram(b, planB)).toBe(true);
    expect(listAccountKeys(B)).toEqual([`smc:u:${B}:${PROGRAM_KEY}`]);
    expect(readProgram(b)).toEqual(planB);

    const aAgain = bindAccount(A);
    expect(readProgram(aAgain)).toEqual(planA);
  });

  it("refuses writes and reads from a stale handle after switching accounts or signing out", () => {
    const a = bindAccount(A);
    const originalA = generateProgram(2, "dumbbells");
    expect(saveProgram(a, originalA)).toBe(true);

    const b = bindAccount(B);
    const otherPlan = generateProgram(4, "bodyweight");

    // Stale handle A cannot overwrite A or write into B.
    expect(saveProgram(a, otherPlan)).toBe(false);
    expect(readProgram(a)).toBeNull();
    expect(readProgram(b)).toBeNull();

    // Unbound handle B cannot write either.
    unbindAccount();
    expect(saveProgram(b, otherPlan)).toBe(false);
    expect(readProgram(b)).toBeNull();

    // A's original plan was untouched and B still has none.
    expect(readProgram(bindAccount(A))).toEqual(originalA);
    expect(readProgram(bindAccount(B))).toBeNull();
  });

  it("refuses writes and reads while an account is closing", () => {
    const a = bindAccount(A);
    const originalA = generateProgram(2, "dumbbells");
    expect(saveProgram(a, originalA)).toBe(true);

    closeAccount();
    expect(saveProgram(a, generateProgram(3, "bodyweight"))).toBe(false);
    expect(readProgram(a)).toBeNull();

    // Rebinding after departure shows the pre-close program was untouched.
    unbindAccount();
    expect(readProgram(bindAccount(A))).toEqual(originalA);
  });
});
