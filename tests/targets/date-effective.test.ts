// Calculation audit #16 and #23: date-effective target resolution, meal layout, and strict parsing.
import { describe, expect, it } from "vitest";
import type { TargetProfile } from "@/lib/api-types";
import { mealCountFor, resolveSlotTimes } from "@/lib/plan";
import { plannedSlotIds, ratiosFor } from "@/lib/plan/slot-share";
import { resolveDay } from "@/lib/resolve";
import { defaultSettings, defaultStore } from "@/lib/store";
import { resolveTargets as rt, targetDayType as tdt } from "@/lib/targets";
import { mergeTargetHistory, settingsFromTargetMirror as mirror, settingsWithoutTargetRevision as dropRev,
  settingsWithTargetRevision, settingsWithTargetRevisions as withRevs, targetRevisionFromProfile as parse,
  targetRevisionOn as trOn, TARGET_HISTORY_LIMIT as LIMIT } from "@/lib/targets/revision";
import { waterGoalWeightKg as wgw } from "@/lib/today/water-and-weight";
import type { Settings, Store, TargetRevision } from "@/lib/types";
import { baseProfile, REV_1, REV_2 } from "./_harness";

const mkRev = (over: Partial<TargetProfile>) => parse(baseProfile(over))!;
const OCT_1 = mkRev({ effective_from: "2026-10-01", rev: 4 });
const OCT_5 = mkRev({ id: REV_2, effective_from: "2026-10-05", rev: 5, input_training_weekdays: [0],
  training_macros: { kcal: 2200, protein: 130, carbs: 250, fat: 76 },
  rest_macros: { kcal: 2000, protein: 130, carbs: 200, fat: 76 } });
const TODAY = "2026-10-06";
const sOn = (today: string, ...revs: TargetRevision[]): Settings =>
  revs.reduce((s, r) => settingsWithTargetRevision(s, r, today), { ...defaultSettings(), trainingWeekdays: [1] } as Settings);
const sWith = (...revs: TargetRevision[]) => sOn(TODAY, ...revs);
const mkStore = (settings: Settings): Store => ({ version: 1, firstOpenedAt: "2026-09-01T00:00:00.000Z", settings,
  days: {}, foods: {} });
const dayStr = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
const pin5 = () => ({ ...OCT_5, pins: { trainingKcal: 2200, restKcal: null, proteinG: 130 } });
const zeroed = (extra = {}) => ({ ...OCT_5, training: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, ...extra });
const revsOf = (s: Settings) => s.targetHistory?.map((r) => r.revision);

describe("the revision in force on a date (audit #16)", () => {
  it("applies effective dates, weekdays, overrides and arrival ordering", () => {
    const s = sWith(OCT_1, OCT_5);
    expect(s.activeTargetProfile?.revision).toBe(5);
    for (const [d, dayType, kcal] of [["2026-10-04", "rest", 1700], ["2026-10-05", "rest", 2000],
      ["2026-10-11", "training-10", 2200]] as const) {
      expect(ratiosFor(mkStore(s), d)).toMatchObject({ dayType, targets: { kcal } });
    }
    expect([tdt("2026-09-28", undefined, s), rt("training-10", s, "2026-09-28")]).toEqual(["training-10", null]);
    expect([tdt("2026-10-04", undefined, s), tdt("2026-10-11", undefined, s), tdt("2026-10-04", "training-10", s)])
      .toEqual(["rest", "training-10", "training-10"]);
    const rev = sWith(OCT_5, OCT_1);
    expect([rev.activeTargetProfile?.revision, trOn(rev, "2026-10-04")?.revision, trOn(rev, TODAY)?.revision]).toEqual([5, 4, 5]);
    const [hi, later] = [{ ...OCT_1, id: "high", revision: 7 }, { ...OCT_5, id: "later", revision: 6 }];
    for (const ord of [[hi, later], [later, hi]]) {
      expect([sOn("2026-10-05", ...ord).activeTargetProfile?.id, sOn("2026-10-04", ...ord).activeTargetProfile?.id])
        .toEqual(["later", "high"]);
    }
  });
  it("holds future revisions and their pins out of current until their effective date", () => {
    const bef = sOn("2026-10-04", OCT_1, OCT_5);
    expect([bef.activeTargetProfile?.revision, revsOf(bef), rt("training-10", bef)?.macros.kcal]).toEqual([4, [4, 5], 1900]);
    const aft = mirror(bef, [OCT_1, OCT_5], "2026-10-05");
    expect([aft.activeTargetProfile?.revision, rt("training-10", aft)?.macros.kcal]).toEqual([5, 2200]);
    const p = pin5();
    const bPin = sOn("2026-10-04", OCT_1, p);
    expect([bPin.trainingKcal, bPin.restKcal, bPin.proteinG]).toEqual([null, null, null]);
    const aPin = mirror(bPin, [OCT_1, p], "2026-10-05");
    expect([aPin.trainingKcal, aPin.restKcal, aPin.proteinG]).toEqual([2200, null, 130]);
    expect(mirror(aPin, [OCT_1, p], "2026-10-05")).toBe(aPin);
    const w = sOn("2026-10-04", OCT_5);
    expect([w.activeTargetProfile ?? null, w.trainingKcal, w.restKcal, w.proteinG, revsOf(w)]).toEqual([null, null, null, null, [5]]);
    expect([rt("training-10", w), rt("rest", w, "2026-10-04"), rt("rest", w, "2026-10-05")?.macros.kcal]).toEqual([null, null, 2000]);
    expect([mirror(w, [OCT_5], "2026-10-05").activeTargetProfile?.revision, sOn("2026-10-04", p).trainingKcal]).toEqual([5, null]);
  });
  it("rebuilds coerced caches from mirror and drops unparseable rows while keeping unpulled saves", () => {
    const fix = mirror(sWith(OCT_1, zeroed()), [OCT_5], TODAY, [REV_1]);
    expect([fix.activeTargetProfile?.training.kcal, revsOf(fix)]).toEqual([2200, [5]]);
    const bad = sWith(zeroed({ pins: { trainingKcal: 2200, restKcal: null, proteinG: 130 } }));
    const emp = mirror(bad, [], TODAY, [REV_2]);
    expect([emp.activeTargetProfile, emp.targetHistory, emp.trainingKcal, emp.restKcal, emp.proteinG, rt("training-10", emp, TODAY)])
      .toEqual([null, [], null, null, null, null]);
    expect([mirror(bad, [], TODAY).activeTargetProfile, mirror(emp, [], TODAY, [REV_2])]).toEqual([null, emp]);
    const drp = mirror(sWith(OCT_1, OCT_5), [OCT_1], TODAY, [REV_1, REV_2]);
    const kep = mirror(sWith(OCT_1, OCT_5), [OCT_1], TODAY, [REV_1]);
    expect([drp.activeTargetProfile?.id, revsOf(drp), kep.activeTargetProfile?.id, revsOf(kep)]).toEqual([REV_1, [4], REV_2, [4, 5]]);
    const cf = sOn("2026-10-04", OCT_1, OCT_5);
    expect([mirror(cf, [OCT_1], "2026-10-04", [REV_1]), trOn(cf, "2026-10-05")?.revision]).toEqual([cf, 5]);
  });
  it("never resurrects deletes, preserves unsaved previews, and heals drifted pins", () => {
    const del = dropRev(sWith(OCT_1, OCT_5), REV_2, TODAY);
    expect([del.activeTargetProfile?.id, revsOf(del), mirror(del, [OCT_1], TODAY, [REV_1])]).toEqual([REV_1, [4], del]);
    const none = dropRev(del, REV_1, TODAY);
    expect([none.activeTargetProfile, mirror(none, [], TODAY)]).toEqual([null, none]);
    const pre = { ...sWith(OCT_1), activeTargetProfile: { training: OCT_5.training, rest: OCT_5.rest } };
    const aft = dropRev(pre, REV_1, TODAY);
    expect([aft.activeTargetProfile, aft.targetHistory]).toEqual([pre.activeTargetProfile, []]);
    const p = pin5();
    const drifted = { ...sWith(OCT_1, p), trainingKcal: 1800, proteinG: null };
    const re = withRevs(drifted, [p], TODAY);
    expect([re.trainingKcal, re.proteinG, re.activeTargetProfile]).toEqual([2200, 130, drifted.activeTargetProfile]);
    const healed = mirror(drifted, [OCT_1, p], TODAY);
    expect([healed.trainingKcal, healed.restKcal, healed.proteinG, mirror(healed, [OCT_1, p], TODAY)])
      .toEqual([2200, null, 130, healed]);
  });
  it("handles local onboarding day, water weight, legacy current, shared dates and needs_profile", () => {
    const first = { ...OCT_1, id: "first", effectiveFrom: "2026-10-04", inputs: { ...OCT_1.inputs, effectiveDate: "2026-10-04" } };
    const utc = { ...first, id: "utc", effectiveFrom: "2026-10-05" };
    expect([sOn("2026-10-04", first).activeTargetProfile?.id, sOn("2026-10-04", utc).activeTargetProfile ?? null,
      sOn("2026-10-05", utc).activeTargetProfile?.id]).toEqual(["first", null, "utc"]);
    const heavy = { ...OCT_5, inputs: { ...OCT_5.inputs, weightKg: 70 } };
    for (const today of [TODAY, "2026-10-04"]) {
      const s = { ...sOn(today, OCT_1, heavy), weightKg: null };
      if (today === "2026-10-04") expect(s.activeTargetProfile?.revision).toBe(4);
      expect([wgw("2026-10-04", s), wgw(TODAY, s)]).toEqual([60, 70]);
    }
    const leg = { ...sWith(OCT_1, OCT_5), activeTargetProfile: { revision: 5, training: OCT_5.training, rest: OCT_5.rest } };
    const same = mkRev({ effective_from: "2026-10-01", rev: 6, training_macros: { kcal: 2050, protein: 120, carbs: 230, fat: 70 } });
    const sh = sWith(OCT_1, OCT_5, same);
    expect([trOn(leg, "2026-10-04")?.revision, trOn(sh, "2026-10-02")?.training.kcal, revsOf(sh)]).toEqual([4, 2050, [6, 5]]);
    expect([rt("rest", defaultSettings(), "2026-10-04"),
      rt("rest", { ...sWith(OCT_1), activeTargetProfile: { training: OCT_1.training, rest: OCT_1.rest } }, "2026-10-04")])
      .toEqual([null, null]);
  });
  it("bounds history and resolves dates dropped past the cap to the boundary revision", () => {
    const daily = Array.from({ length: LIMIT + 5 }, (_, i) => ({ ...OCT_1, id: `daily-${i}`, revision: i + 1,
      effectiveFrom: dayStr(i), inputs: { ...OCT_1.inputs, effectiveDate: dayStr(i) } }));
    const today = daily.at(-1)!.effectiveFrom;
    const base = { ...defaultSettings(), trainingWeekdays: [1] } as Settings;
    for (const s of [withRevs(base, daily, today), mirror(base, daily, today)]) {
      expect([s.targetHistory?.length, s.targetHistory?.[0].effectiveFrom, s.targetHistorySince])
        .toEqual([LIMIT, "2026-01-06", "2026-01-01"]);
      expect([trOn(s, "2026-01-03")?.id, rt("rest", s, "2026-01-03") !== null, trOn(s, "2025-12-31"),
        withRevs(s, [daily.at(-1)!], today).targetHistorySince]).toEqual(["daily-5", true, null, "2026-01-01"]);
    }
    const h = mergeTargetHistory(null, daily);
    expect([h.length, h[0].revision, h.at(-1)?.revision]).toEqual([LIMIT, 6, LIMIT + 5]);
  });
});

describe("a malformed revision is rejected, never coerced (audit #23)", () => {
  it.each([
    ["null training kcal", { training_macros: { kcal: null, protein: 120, carbs: 200, fat: 70 } }],
    ["missing rest protein", { rest_macros: { kcal: 1700, carbs: 160, fat: 66 } }],
    ["blank string kcal", { training_macros: { kcal: "", protein: 120, carbs: 200, fat: 70 } }],
    ["zero kcal", { rest_macros: { kcal: 0, protein: 120, carbs: 160, fat: 66 } }],
    ["negative fat", { rest_macros: { kcal: 1700, protein: 120, carbs: 160, fat: -1 } }],
    ["null input weight", { input_weight_kg: null }], ["weekday outside 0-6", { input_training_weekdays: [1, 7] }],
    ["null weekday", { input_training_weekdays: [1, null] }], ["zero pin", { pin_training_kcal: 0 }],
    ["non-numeric rate", { goal_rate_bp_week: "fast" }],
  ])("rejects %s", (_label, over) => {
    expect(parse(baseProfile(over as unknown as Partial<TargetProfile>))).toBeNull();
  });
  it("keeps numeric strings/zeros, drops malformed floors, and rejects blank seeds", () => {
    const v = mkRev({ rest_macros: { kcal: 1700, protein: 120, carbs: 0, fat: 66 },
      kcal_min: "1200" as unknown as number, goal_rate_bp_week: null as unknown as number });
    expect([v.rest.carbs, v.floors?.kcalMin, v.inputs.goalRateBpWeek]).toEqual([0, 1200, 0]);
    for (const over of [{ protein_g_min: null }, { kcal_min: "" }, { fat_g_min: -1 }]) {
      const r = parse(baseProfile(over as unknown as Partial<TargetProfile>));
      expect([r?.training.kcal, r?.floors]).toEqual([1900, undefined]);
    }
    expect([mkRev({ kcal_min: 0 }).floors?.kcalMin, mkRev({ initial_tdee_kcal: "" as unknown as number,
      bmr_kcal: 1300, bmr_method: "mifflin", activity_model_version: "a", derivation_version: "d" }).seed]).toEqual([0, null]);
  });
});

describe("the viewed date's meal layout", () => {
  it("gives each date its own revision's meal count and slot clocks", () => {
    const SEP_1 = mkRev({ id: "00000000-0000-4000-8000-000000000003", effective_from: "2026-09-01", rev: 3,
      training_macros: { kcal: 1700, protein: 120, carbs: 180, fat: 60 } });
    const st: Store = { ...defaultStore(), settings: sWith(SEP_1, OCT_1) };
    const meals = (d: string) => resolveDay(st, d).slots.filter((s) => s.slot.startsWith("meal-")).map((s) => `${s.slot}@${s.time}`);
    expect([st.settings.activeTargetProfile?.id, mealCountFor(st.settings, "2026-09-15"), mealCountFor(st.settings, TODAY),
      mealCountFor(st.settings)]).toEqual([REV_1, 3, 4, 4]);
    expect([meals("2026-09-15"), meals(TODAY), plannedSlotIds(st, "2026-09-15", "rest"),
      resolveSlotTimes("rest", st.settings, "2026-09-15").map((r) => r.time)])
      .toEqual([["meal-1@08:00", "meal-2@12:30", "meal-3@18:30"], ["meal-1@08:00", "meal-2@11:30", "meal-3@15:00", "meal-4@18:30"],
        ["meal-1", "meal-2", "meal-3"], ["08:00", "12:30", "18:30"]]);
  });
});
