import { afterEach, describe, expect, it } from "vitest";
import type { Store } from "@/lib/types";
import {
  __resetPageOpenTrackingForTests, ANDROID_DECLINE_COOLDOWN_DAYS, androidPromptOnCooldown, hasLoggedAnyMeal,
  loggedMealCount, meaningfulMomentReached, noteVisibilityHidden, noteVisibilityVisible, OPEN_COUNT_KEY,
  readOpenCount, recordAndroidPromptDeclined, recordAppOpen, recordPageOpenOnce,
} from "./readiness";

const fakeStorage = (entries: Record<string, string> = {}): Storage => {
  const data = { ...entries };
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } } as Storage;
};
const throwing = { getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("blocked"); } } as unknown as Storage;
const store = (days: Store["days"]): Pick<Store, "days"> => ({ days });
const [DAY_MS, NOON, D, M] = [24 * 60 * 60 * 1000, new Date("2026-10-08T12:00:00Z").getTime(), "2026-10-08", 60_000];
describe("install readiness", () => {
  afterEach(() => __resetPageOpenTrackingForTests());
  it.each([
    ["no touched days", {}, false],
    ["eaten slot", { [D]: { date: D, eaten: { "meal-1": "2026-10-08T12:00:00Z" } } }, true],
    ["logged extra", { [D]: { date: D, extras: [{ id: "x1", name: "Apple", qty: 1, portionLabel: "1", grams: 100 } as never] } }, true],
    ["override only", { [D]: { date: D, dayTypeOverride: "training" as never } }, false],
  ])("hasLoggedAnyMeal: %s", (_n, days, want) => expect(hasLoggedAnyMeal(store(days))).toBe(want));
  it.each([
    ["counts eaten slots and extras", () => expect(loggedMealCount(store({
      [D]: { date: D, eaten: { "meal-1": "2026-10-08T12:00:00Z", "meal-2": "2026-10-08T18:00:00Z" }, extras: [{ id: "x1" } as never] },
      "2026-10-07": { date: "2026-10-07", eaten: { "meal-1": "2026-10-07T12:00:00Z" } },
    }))).toBe(4)],
    ["zero with nothing logged", () => expect(loggedMealCount(store({}))).toBe(0)],
    ["recordAppOpen zero on storage error", () => expect(recordAppOpen(throwing, NOON)).toBe(0)],
    ["not on cooldown before decline", () => expect(androidPromptOnCooldown(fakeStorage(), 1, NOON)).toBe(false)],
    ["on cooldown after decline", () => {
      const s = fakeStorage(); recordAndroidPromptDeclined(s, 1, NOON);
      expect(androidPromptOnCooldown(s, 1, NOON + M)).toBe(true);
    }],
    ["cooldown clears after window", () => {
      const s = fakeStorage(); recordAndroidPromptDeclined(s, 1, NOON);
      const edge = NOON + ANDROID_DECLINE_COOLDOWN_DAYS * DAY_MS;
      expect([androidPromptOnCooldown(s, 1, edge - 1), androidPromptOnCooldown(s, 1, edge + 1)]).toEqual([true, false]);
    }],
    ["cooldown clears on new meal", () => {
      const s = fakeStorage(); recordAndroidPromptDeclined(s, 1, NOON);
      expect([androidPromptOnCooldown(s, 1, NOON + M), androidPromptOnCooldown(s, 2, NOON + M)]).toEqual([true, false]);
    }],
    ["cooldown swallows storage error", () => {
      expect(androidPromptOnCooldown(throwing, 0, NOON)).toBe(false);
      expect(() => recordAndroidPromptDeclined(throwing, 0, NOON)).not.toThrow();
    }],
    ["recordPageOpenOnce records first only", () => {
      const s = fakeStorage(); expect([recordPageOpenOnce(s, NOON), readOpenCount(s)]).toEqual([1, 1]);
    }],
    ["recordPageOpenOnce ignores later calls", () => {
      const s = fakeStorage();
      expect([NOON, NOON + 60 * M, NOON + 120 * M].map((t) => recordPageOpenOnce(s, t))).toEqual([1, null, null]);
      expect(readOpenCount(s)).toBe(1);
    }],
    ["visibility ignores call without hidden", () => {
      const s = fakeStorage(); expect([noteVisibilityVisible(s, NOON), readOpenCount(s)]).toEqual([null, 0]);
    }],
    ["visibility never counts twice", () => {
      const s = fakeStorage({ [OPEN_COUNT_KEY]: "1" }); noteVisibilityHidden(NOON);
      expect([noteVisibilityVisible(s, NOON + 30 * M), noteVisibilityVisible(s, NOON + 31 * M), readOpenCount(s)]).toEqual([2, null, 2]);
    }],
  ])("%s", (_n, fn) => fn());
  it.each([
    ["first open", {}, [NOON], [1]],
    ["reload moments later", {}, [NOON, NOON + M], [1, 1]],
    ["same-day reopen after 30m", {}, [NOON, NOON + 29 * M, NOON + 30 * M], [1, 1, 2]],
    ["next local calendar day", {}, [new Date(2026, 9, 8, 23, 59).getTime(), new Date(2026, 9, 9, 0, 2).getTime()], [1, 2]],
    ["carries stored count", { [OPEN_COUNT_KEY]: "1" }, [NOON], [2]],
    ["malformed count as zero", { [OPEN_COUNT_KEY]: "not-a-number" }, [NOON], [1]],
  ])("recordAppOpen: %s", (_n, seed, times, want) => {
    const s = fakeStorage(seed); expect(times.map((t) => recordAppOpen(s, t))).toEqual(want);
  });
  it.each([
    ["meal logged on open 1", true, [1], [true]],
    ["fallback to open 2", false, [1, 2], [false, true]],
  ])("meaningfulMomentReached: %s", (_n, logged, opens, want) => {
    expect(opens.map((o) => meaningfulMomentReached(logged, o))).toEqual(want);
  });
  it.each([["under 30m hidden", 5 * M, null, 1], ["30m hidden", 30 * M, 2, 2]])("visibility: %s", (_n, d, w, c) => {
    const s = fakeStorage({ [OPEN_COUNT_KEY]: "1" }); noteVisibilityHidden(NOON);
    expect([noteVisibilityVisible(s, NOON + d), readOpenCount(s)]).toEqual([w, c]);
  });
});
