import { describe, expect, it } from "vitest";
import { entryMinutes, mergeTimeline, slotMinutes } from "@/lib/today-timeline";
import type { ResolvedSlot } from "@/lib/types";
import { makeExtra, ZERO_MACROS } from "@/tests/helpers/coloc/lib/_domain-helpers";

const slot = (id: string, time: string): ResolvedSlot => ({
  slot: id as ResolvedSlot["slot"], time, label: id, components: [], macros: ZERO_MACROS, eaten: false,
  meal: { id, name: id, components: [] } as unknown as ResolvedSlot["meal"],
});
const ex = (id: string, h: number, min = 0) => makeExtra(id, { at: new Date(2026, 8, 15, h, min).toISOString() });

describe("slotMinutes, entryMinutes, and mergeTimeline", () => {
  it.each<[string, () => void]>([
    ["reads a 24h slot time", () => expect([slotMinutes("08:30"), slotMinutes("00:00")]).toEqual([510, 0])],
    ["falls back to midnight for unreadable time", () => expect([slotMinutes(""), slotMinutes("nonsense")]).toEqual([0, 0])],
    ["reads ISO timestamp in local time", () => expect(entryMinutes(new Date(2026, 8, 15, 15, 10).toISOString())).toBe(910)],
    ["returns null for unparseable timestamp", () => expect(entryMinutes("not a date")).toBeNull()],
    ["carries every slot and extra through once", () => {
      const m = mergeTimeline([slot("coffee", "08:00"), slot("meal-1", "12:30")], [ex("a", 9), ex("b", 20)]);
      expect([m.length, m.filter((i) => i.kind === "extra").length]).toEqual([4, 2]);
    }],
  ])("%s", (_l, run) => run());

  it.each<[string, ResolvedSlot[], ReturnType<typeof ex>[], string[]]>([
    ["slots snack between meals", [slot("meal-1", "12:30"), slot("meal-2", "18:00")], [ex("snack", 15, 10)],
      ["slot-meal-1", "extra-snack", "slot-meal-2"]],
    ["keeps plan order with no logs", [slot("coffee", "08:00"), slot("meal-1", "12:30")], [], ["slot-coffee", "slot-meal-1"]],
    ["puts plan slot first on tie", [slot("meal-1", "12:30")], [ex("bite", 12, 30)], ["slot-meal-1", "extra-bite"]],
    ["sends unreadable timestamp last", [slot("coffee", "08:00")], [{ ...ex("broken", 9), at: "not a date" }],
      ["slot-coffee", "extra-broken"]],
    ["holds logged order for ties", [], [ex("first", 15), ex("second", 15)], ["extra-first", "extra-second"]],
  ])("%s", (_l, slots, extras, keys) => expect(mergeTimeline(slots, extras).map((i) => i.key)).toEqual(keys));
});
