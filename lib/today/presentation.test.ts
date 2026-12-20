import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meal, ResolvedSlot, SlotId, SlotOverride, StoredDay } from "@/lib/types";
import { todayPageTitle as pageTitle } from "./page-title";
import {
  calendarDragDecision as drag, createTapDisambiguator as tapOf, quarterHours, swipeDismissDecision as swipe,
  todayDismissalKey as dKey,
} from "./presentation";
import { proteinShortfall, slotNote, type GeneratedNotes } from "./slot-notes";

const ZERO = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const empty: ResolvedSlot = { slot: "meal-1", time: "07:30", label: "Meal 1", meal: null, components: [], macros: ZERO, eaten: false };
const meal: Meal = { id: "plate", name: "Plate", slot: "meal-2", prepMinutes: 0, tags: [], components: [], macros: ZERO };
const planned: ResolvedSlot = { ...empty, slot: "meal-2", meal };
const notes: GeneratedNotes = {
  proteins: { available: 2, required: 3 },
  shortages: { "meal-1": { missing: ["starch"], reason: "No breakfast starch or fruit fits yet — try another food" } },
  misses: { "meal-2": "These foods can’t reach this meal’s protein in usual portions" },
};
const dayWith = (override: SlotOverride, slot: SlotId = "meal-2"): StoredDay =>
  ({ date: "2026-10-05", itemOverrides: { [slot]: override } });
const none = { emptyReason: null, planMiss: null };

describe("Today presentation, title & slot notes", () => {
  it.each<[string, () => void]>([
    ["calendar drag requires long hold and threshold", () => expect([drag(80, 0.2, 450), drag(80, 0.2, 900), drag(80, 0.2, 449),
      drag(200, 1.5, 120), drag(12, 0.05, 600), drag(0, 0, 600)]).toEqual(["expand", "expand", null, null, null, null])],
    ["upward velocity collapses", () => expect([drag(-60, -0.8, 0), drag(-60, -0.8, 700), drag(-20, -0.1, 0), drag(40, -0.8, 0)])
      .toEqual(["collapse", "collapse", null, null])],
    ["swipe dismiss rules", () => expect([swipe(-20, 0), swipe(120, 0), swipe(-120, -110), swipe(-200, 180),
      swipe(-80, 6), swipe(-220, 10)]).toEqual([null, null, null, null, "reveal", "dismiss"])],
    ["dismissal key includes account, date and card", () => {
      const base = dKey("user-a", "2026-09-28", "nutrients");
      expect(base).toBe("smc:u:user-a:today-dismissed:2026-09-28:nutrients");
      for (const o of [dKey("user-b", "2026-09-28", "nutrients"), dKey("user-a", "2026-09-29", "nutrients"),
        dKey("user-a", "2026-09-28", "other")]) expect(o).not.toBe(base);
    }],
    ["quarterHours covers 00:00..23:45 in 15m steps", () => {
      const h = quarterHours();
      expect([h.length, new Set(h).size, h[0], h[1], h[48], h[95]]).toEqual([96, 96, "00:00", "00:15", "12:00", "23:45"]);
      for (const v of h) expect(v).toMatch(/^([01]\d|2[0-3]):(00|15|30|45)$/);
    }],
    ["todayPageTitle says Today with short date eyebrow", () => {
      const { title, eyebrow } = pageTitle("2026-10-19", "2026-10-19");
      expect([title, /^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}/.test(eyebrow)]).toEqual(["Today", true]);
    }],
    ["todayPageTitle names other days with Yesterday/Tomorrow eyebrow", () => {
      const y = pageTitle("2026-10-18", "2026-10-19");
      expect(y.title).toBe(new Date("2026-10-18T12:00:00").toLocaleDateString(undefined, { weekday: "long" }));
      expect([/^Yesterday · /.test(y.eyebrow), /^Tomorrow · /.test(pageTitle("2026-10-20", "2026-10-19").eyebrow),
        /·/.test(pageTitle("2026-10-01", "2026-10-19").eyebrow)]).toEqual([true, true, false]);
    }],
    ["slotNote gives shortage & miss", () => expect([slotNote(empty, undefined, notes), slotNote(planned, undefined, notes)]).toEqual([
      { emptyReason: "No breakfast starch or fruit fits yet — try another food", planMiss: null },
      { emptyReason: null, planMiss: "These foods can’t reach this meal’s protein in usual portions" }])],
    ["slotNote keeps time-only edit on generated plate", () => expect(slotNote(
      planned, dayWith({ baseMealId: null, components: [], followPlan: true, time: "13:00" }), notes).planMiss).not.toBeNull()],
    ["slotNote silent for edited, cleared, eaten or missing run", () => expect([
      slotNote(planned, dayWith({ baseMealId: null, components: [] }), notes),
      slotNote(empty, dayWith({ baseMealId: null, components: [], cleared: true }, "meal-1"), notes),
      slotNote({ ...planned, eaten: true }, undefined, notes), slotNote(empty, undefined, null),
    ]).toEqual([none, none, none, none])],
    ["proteinShortfall shows only when a slot has no protein", () => expect([proteinShortfall(notes),
      proteinShortfall({ ...notes, proteins: { available: 2, required: 2 } }), proteinShortfall(null)])
      .toEqual([{ available: 2, required: 3 }, null, null])],
  ])("%s", (_n, fn) => fn());
});
describe("createTapDisambiguator", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it.each<[string, () => void]>([
    ["keyboard click detail 0 edits immediately", () => {
      const [s, d] = [vi.fn(), vi.fn()]; tapOf(s, d).click(0);
      expect([s.mock.calls.length, d.mock.calls.length]).toEqual([1, 0]);
    }],
    ["pointer single waits 220 ms", () => {
      const s = vi.fn(); tapOf(s, vi.fn()).click(1);
      vi.advanceTimersByTime(219); expect(s).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1); expect(s).toHaveBeenCalledOnce();
    }],
    ["double tap cancels single and ignores burst third click", () => {
      const [s, d] = [vi.fn(), vi.fn()]; const tap = tapOf(s, d);
      tap.click(1); vi.advanceTimersByTime(120); tap.click(2); tap.click(3); vi.advanceTimersByTime(1000);
      expect([s.mock.calls.length, d.mock.calls.length]).toEqual([0, 1]);
    }],
    ["cancel clears pending timer", () => {
      const s = vi.fn(); const tap = tapOf(s, vi.fn()); tap.click(1); tap.cancel(); vi.advanceTimersByTime(1000);
      expect([s.mock.calls.length, vi.getTimerCount()]).toEqual([0, 0]);
    }],
  ])("%s", (_n, fn) => fn());
});
