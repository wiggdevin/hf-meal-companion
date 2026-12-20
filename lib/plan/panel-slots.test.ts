import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EATEN_ESTIMATE_NAME, EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { eatenEnergyBasisOf, projectPanelSlots } from "@/lib/plan/panel-slots";
import { getMealOptions } from "@/lib/meals";
import { resolveDay } from "@/lib/resolve";
import { clearMeal } from "@/lib/today/meal-actions";
import { account, build, DATE, eatenAt, entry, item, line, saved, slotOf } from "@/lib/rebalance/__fixtures__/days";

import type { SlotId } from "@/lib/types";
type DayFields = Omit<ReturnType<typeof account>["days"][string], "date">;
const ds = (f: DayFields, s = account()) => ((s.days[DATE] = { date: DATE, ...f }), s);
const b = (f: DayFields, s = account()) => build(ds(f, s));
const sf = (f: DayFields, id: SlotId, s = account()) => slotOf(b(f, s).slots, id);
const eb = (f: DayFields, id: SlotId, s = account()) => sf(f, id, s).eatenEnergyBasis;
const ex = (n: string, r: number, id: SlotId | "snack") => [entry(n, [item({ reported: r })], id)];
const coffee = { coffee: `${DATE}T07:00:00Z` };

describe("panel-slots", () => {
  it.each<[string, () => void]>([
    ["never reads saved title as estimate or log", () => {
      for (const t of [EATEN_ESTIMATE_NAME, EATEN_LOGGED_NAME]) {
        const s = ds({ eaten: eatenAt("meal-2"), itemOverrides: { "meal-2": saved(0, t) } });
        const slot = slotOf(build(s).slots, "meal-2");
        s.days[DATE].itemOverrides = { "meal-2": saved(450, t) };
        expect([slot.meal?.name, slot.eatenEnergyBasis, slotOf(build(s).slots, "meal-2").eatenEnergyBasis])
          .toEqual([t, "unknown", "components"]);
      }
    }],
    ["projects estimate / log / no-target unknown", () => {
      const s = ds({ eaten: eatenAt("meal-3") });
      const est = slotOf(build(s).slots, "meal-3");
      s.days[DATE].extras = ex("dinner", 640, "meal-3");
      expect([est.macros.kcal > 0, est.eatenEnergyBasis, slotOf(build(s).slots, "meal-3").eatenEnergyBasis,
        eb({ eaten: eatenAt("meal-3") }, "meal-3", account(null))]).toEqual([true, "estimate", "log", "unknown"]);
    }],
    ["follows logged shell only while log is filed", () => {
      const ov = { "meal-2": { baseMealId: null, title: EATEN_LOGGED_NAME, components: [] } };
      expect([eb({ eaten: eatenAt("meal-2"), extras: ex("lunch", 700, "meal-2"), itemOverrides: ov }, "meal-2"),
        eb({ eaten: eatenAt("meal-2"), extras: [], itemOverrides: ov }, "meal-2")]).toEqual(["log", "unknown"]);
    }],
    ["counts time-edit snapshot until log replaces it", () => {
      const ov = { "meal-1": { baseMealId: null, followPlan: true, time: "08:30", components: [line("Oats", 380)] } };
      const logged = sf({ eaten: eatenAt("meal-1"), itemOverrides: ov, extras: ex("breakfast", 300, "meal-1") }, "meal-1");
      expect([eb({ eaten: eatenAt("meal-1"), itemOverrides: ov }, "meal-1"), logged.eaten, logged.eatenEnergyBasis])
        .toEqual(["components", true, "log"]);
    }],
    ["reads eaten recipe snapshot as components and uneaten as none", () => {
      const { slots } = b({ eaten: eatenAt("meal-3"), itemOverrides: { "meal-2": saved(500, "Lunch") },
        consumedSlots: { "meal-3": { baseMealId: "recipe:r", title: "Stew", components: [line("Stew", 520)] } } });
      expect((["meal-3", "meal-2", "meal-1"] as SlotId[]).map((id) => slotOf(slots, id).eatenEnergyBasis))
        .toEqual(["components", "none", "none"]);
    }],
    ["never counts timestamp-only ritual's library meal", () => {
      const l = sf({ eaten: coffee }, "coffee");
      expect([l.eaten, l.components.length > 0, l.eatenEnergyBasis,
        eb({ eaten: coffee, extras: ex("latte", 125, "coffee") }, "coffee")]).toEqual([true, true, "unknown", "log"]);
    }],
    ["counts ritual's stored meal as components", () =>
      expect(eb({ eaten: coffee, itemOverrides: { coffee: saved(90, "Espresso") } }, "coffee")).toBe("components")],
    ["saved swap id is planned choice until own log makes shell", () => {
      const latte = getMealOptions("rest", "coffee")[0];
      const shown = sf({ eaten: coffee, swaps: { coffee: latte.id } }, "coffee");
      const { day, slots } = b({ eaten: coffee, swaps: { coffee: latte.id }, extras: ex("latte", 100, "coffee") });
      const l = slotOf(slots, "coffee");
      expect([latte.id, shown.meal?.id, shown.macros.kcal > 0, shown.eatenEnergyBasis,
        l.meal?.name, l.components, l.macros.kcal, l.eaten, l.eatenEnergyBasis, day.consumed.kcal])
        .toEqual(["coffee--latte", latte.id, true, "unknown", EATEN_LOGGED_NAME, [], 0, true, "log", 100]);
    }],
    ["keeps Latte when log is under another slot", () => {
      const { day, slots } = b({ eaten: coffee, swaps: { coffee: "coffee--latte" }, extras: ex("oats", 100, "meal-1") });
      const c = slotOf(slots, "coffee");
      expect([c.meal?.id, c.macros.kcal > 0, c.eatenEnergyBasis, day.consumed.kcal])
        .toEqual(["coffee--latte", true, "unknown", Math.round(c.macros.kcal + 100)]);
    }],
    ["keeps ritual's saved override with log under it", () => {
      const { day, slots } = b({ eaten: coffee, itemOverrides: { coffee: saved(90, "Espresso") }, extras: ex("x", 100, "coffee") });
      const c = slotOf(slots, "coffee");
      expect([c.meal?.name, c.macros.kcal, c.eatenEnergyBasis, day.consumed.kcal]).toEqual(["Espresso", 90, "components", 190]);
    }],
    ["ignores cleared or followPlan-shell override", () => expect([
      eb({ eaten: eatenAt("meal-2"), itemOverrides: { "meal-2": { ...saved(400, "Lunch"), cleared: true } } }, "meal-2"),
      eb({ eaten: eatenAt("meal-2"), itemOverrides: { "meal-2": { baseMealId: null, followPlan: true, components: [] } } }, "meal-2"),
    ]).toEqual(["unknown", "estimate"])],
    ["never reads meal name in source", () =>
      expect(readFileSync(path.join(__dirname, "panel-slots.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""))
        .not.toMatch(/\.name\b|\btitle\b|EATEN_(ESTIMATE|LOGGED|UNKNOWN)_NAME/)],
    ["marks only explicit Clear leaving ResolvedSlot unchanged", () => {
      const s = ds({ itemOverrides: { "meal-1": clearMeal(undefined, null) } });
      const day = resolveDay(s, DATE);
      const [first, second] = day.slots;
      const slots = projectPanelSlots(day, s.days[DATE]);
      expect([first.meal, second.meal, "cleared" in first, "cleared" in second,
        slots.map((x) => x.slot), slots[0].cleared, slots[1].cleared])
        .toEqual([null, null, false, false, day.slots.map((x) => x.slot), true, false]);
      expect(slots[0]).toMatchObject(first);
    }],
    ["drops uneaten removed slot and projects untouched date", () => {
      const { slots } = build(account());
      expect([build(ds({ itemOverrides: { "meal-2": { ...saved(400), removed: true } } })).slots.map((x) => x.slot),
        slots.every((x) => !x.cleared && x.eatenEnergyBasis === "none"), eatenEnergyBasisOf(slots[0], undefined)])
        .toEqual([["meal-1", "meal-3"], true, "none"]);
    }],
  ])("%s", (_, check) => check());
});
