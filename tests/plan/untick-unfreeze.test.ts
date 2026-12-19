import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { saveEatenSlot, saveMealEdit } from "@/lib/plan-day-client";
import { tickMutationId, unfreezeOnUntick } from "@/lib/plan/tick-freeze";
import { getDay } from "@/lib/store";
import { itemOverridesSchema } from "@/lib/sync/plan-days-schema";
import { makeComp, resetLocalPlanState } from "./_store";

const DATE = "2026-10-06", TICK = `${DATE}T12:40:00.000Z`, UNTICK = `${DATE}T12:41:00.000Z`;
const generated = { baseMealId: `suggested:${DATE}:meal-2`, title: "Chicken with rice",
  components: [makeComp("Chicken", 300), makeComp("Rice", 250)] };
beforeEach(resetLocalPlanState);
describe("untick undoes the tick's freeze (W030)", () => {
  it("clears untouched freeze, keeps moved-time shell and post-tick edits, and validates freeze UUID", async () => {
    await saveEatenSlot(DATE, "meal-2", TICK, TICK, generated);
    expect(getDay(DATE)?.itemOverrides?.["meal-2"]).toMatchObject({
      baseMealId: generated.baseMealId, components: generated.components });
    expect(getDay(DATE)?.itemOverrides?.["meal-2"]?.followPlan).toBeUndefined();
    await saveEatenSlot(DATE, "meal-2", null, UNTICK);
    expect([getDay(DATE)?.eaten?.["meal-2"], getDay(DATE)?.itemOverrides?.["meal-2"]]).toEqual([undefined, undefined]);
    await saveMealEdit(DATE, "meal-2", null, { time: "13:15", planned: [] });
    await saveEatenSlot(DATE, "meal-2", TICK, TICK, generated); await saveEatenSlot(DATE, "meal-2", null, UNTICK);
    expect(getDay(DATE)?.itemOverrides?.["meal-2"]).toEqual({ baseMealId: null, components: [], followPlan: true, time: "13:15" });
    await saveMealEdit(DATE, "meal-2", null, { time: null, planned: [] });
    await saveEatenSlot(DATE, "meal-2", TICK, TICK, generated);
    const edited = [makeComp("Chicken", 300)];
    await saveMealEdit(DATE, "meal-2", generated.baseMealId, { components: edited, planned: [] });
    await saveEatenSlot(DATE, "meal-2", null, UNTICK);
    expect(getDay(DATE)?.itemOverrides?.["meal-2"]?.components).toEqual(edited);
    const id = tickMutationId(DATE, "meal-2", TICK);
    expect([id === tickMutationId(DATE, "meal-2", TICK), id !== tickMutationId(DATE, "meal-3", TICK),
      z.uuid().safeParse(id).success, itemOverridesSchema.safeParse({ "meal-2": { ...generated, mutationId: id } }).success])
      .toEqual([true, true, true, true]);
    for (const ov of [{ baseMealId: "recipe:abc", components: [], mutationId: id },
      { baseMealId: generated.baseMealId, components: [], cleared: true, mutationId: id },
      { baseMealId: generated.baseMealId, components: generated.components, mutationId: crypto.randomUUID() }]) {
      expect(unfreezeOnUntick(ov, DATE, "meal-2", [TICK])).toBe(ov);
    }
  });
});
