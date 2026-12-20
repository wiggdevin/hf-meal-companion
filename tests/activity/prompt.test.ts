import { readFileSync, readdirSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ActivityMismatchPrompt, { ActivityMismatchPromptView } from "@/components/ActivityMismatchPrompt";
import { activityLevelForSteps, activityPromptEligibility, type PromptDay } from "@/lib/activity/prompt";
import {
  DISMISSAL_DAYS, applyActivitySuggestion, dismissActivityPrompt, readActivityPromptDismissal,
  writeActivityPromptDismissal, type ActivityPromptClientDeps,
} from "@/lib/activity/prompt-client";
import * as s from "@/lib/activity/summary";
import type { DailyHealthRow } from "@/lib/health/contract";
import { defaultStore } from "@/lib/store";
import type { persistDerivedTargetRevision } from "@/lib/targets/client";
import type { latestWeighInKg } from "@/lib/today/water-and-weight";
import type { TargetRevision } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({ getRow: vi.fn(), mutateUserSettings: vi.fn() }));
vi.mock("@/lib/sync/idb", () => ({ getRow: mocks.getRow, closeAllAccountDbs: async () => {} }));
vi.mock("@/lib/sync/outbox", () => ({ USER_SETTINGS_KEY: "settings", mutateUserSettings: mocks.mutateUserSettings }));

const AS_OF = "2026-09-20", DAY_MS = 86_400_000, NOW = new Date(`${AS_OF}T12:00:00`);
const dayAt = (age: number) => new Date(Date.parse(`${AS_OF}T00:00:00Z`) - age * DAY_MS).toISOString().slice(0, 10);
const days = (n: number, steps: number | null, start = 1): PromptDay[] =>
  Array.from({ length: n }, (_, i) => ({ local_date: dayAt(start + i), steps }));
const hRow = (age: number, steps: number | null, active_kcal: number | null = null): DailyHealthRow => ({
  local_date: dayAt(age), steps, active_kcal, sleep_minutes: null, body_mass_kg: null,
  resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [], provenance: {},
});
const span = (n: number, start: number, steps: number) => Array.from({ length: n }, (_, i) => hRow(start + i, steps));
const win = (cur: number, base: number) => [...span(7, 1, cur), ...span(28, 8, base)];
const targetRev = (over: Partial<TargetRevision> = {}): TargetRevision => ({
  id: "target-2", revision: 2, source: "derived", effectiveFrom: AS_OF,
  training: { kcal: 2_100, protein: 130, carbs: 240, fat: 70 }, rest: { kcal: 1_900, protein: 130, carbs: 190, fat: 70 },
  pins: { trainingKcal: 2_100, restKcal: null, proteinG: 130 },
  inputs: { effectiveDate: over.effectiveFrom ?? AS_OF, weightKg: 59.5, weightSource: "weigh-in",
    trainingWeekdays: [1, 3, 5], activity: "active", goal: "maintain", goalRateBpWeek: 0, formulaName: "mifflin-st-jeor" }, ...over,
});
const deps = (): ActivityPromptClientDeps => {
  const store = defaultStore();
  Object.assign(store.settings, { sex: "female", birthYear: 1990, heightCm: 165, weightKg: 60, activityLevel: "light",
    goal: "maintain", trainingWeekdays: [1, 3, 5], trainingKcal: 2_100, restKcal: null, proteinG: 130 });
  return { loadStore: vi.fn(() => store), saveStore: vi.fn(), now: vi.fn(() => NOW), latestWeighInKg: vi.fn(() => 59.5),
    writeActivityLevel: vi.fn(async () => undefined), writeDismissal: vi.fn(async () => undefined),
    persistTargets: vi.fn(async () => targetRev()) };
};
beforeEach(async () => { await resetTestAccount(); });
describe("activity import boundary", () => {
  const bad = /(?:from|import\s*)\s*[('"`]@?\/?(?:[^'"`]*\/)?lib\/(?:activity(?:\/|['"`])|expenditure(?:['"`]|\.))/;
  it("keeps profile/targets independent from activity/expenditure and summary upstream of expenditure", () => {
    const targets = readdirSync("lib/targets", { recursive: true })
      .filter((f) => String(f).endsWith(".ts")).map((f) => `lib/targets/${String(f)}`);
    for (const file of ["lib/profile/energy.ts", "lib/profile/derive.ts", ...targets]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(bad);
    }
    expect(readFileSync("lib/activity/summary.ts", "utf8")).not.toMatch(/lib\/expenditure/);
  });
});
describe("activity summary", () => {
  it("pins every design-v2 section 1 constant", () => {
    expect([s.ACTIVITY_CONTEXT_VERSION, s.ACTIVITY_CURRENT_DAYS, s.ACTIVITY_BASELINE_DAYS, s.ACTIVITY_CURRENT_MIN_DAYS,
      s.ACTIVITY_BASELINE_MIN_DAYS, s.ACTIVITY_DEVIATION_THRESHOLD_PCT, s.ACTIVITY_MIN_ABSOLUTE_DELTA_STEPS,
      s.ACTIVE_ENERGY_MIN_DAYS, s.APPLE_SYNC_STALE_HOURS, s.ACTIVITY_TARGET_KCAL_COEFFICIENT, s.ACTIVITY_TARGET_KCAL_CAP,
    ]).toEqual(["activity-1.0.0", 7, 28, 5, 14, 0.25, 1_500, 3, 36, 0, 0]);
  });
  it("applies exact 7d/28d windows, min day counts, zero baseline, ratio/delta thresholds, and active kcal", () => {
    expect(s.summarizeActivity([...win(6_000, 8_000), hRow(0, 99_999), hRow(36, 99_999)], AS_OF, "America/Denver"))
      .toMatchObject({ version: "activity-1.0.0", asOf: AS_OF, timeZone: "America/Denver", currentStepsAvg: 6_000, currentDays: 7,
        baselineStepsAvg: 8_000, baselineDays: 28, deviationPct: -0.25, band: "usual",
        residualKcal: null, smoothing: "base", targetAdjustmentKcal: 0 });
    const four = [...span(4, 1, 4_000), ...span(14, 8, 8_000)];
    expect([s.summarizeActivity(four, AS_OF, "UTC").band, s.summarizeActivity([...four, hRow(5, 4_000)], AS_OF, "UTC").band,
      s.summarizeActivity([...span(5, 1, 4_000), ...span(13, 8, 8_000)], AS_OF, "UTC").band])
      .toEqual(["insufficient", "lower", "insufficient"]);
    expect(s.summarizeActivity(win(4_000, 0), AS_OF, "UTC"))
      .toMatchObject({ baselineStepsAvg: 0, baselineDays: 28, band: "insufficient", deviationPct: null });
    for (const [c, b, band] of [[6_000, 8_000, "usual"], [10_000, 8_000, "usual"], [3_501, 5_000, "usual"],
      [3_500, 5_000, "lower"], [6_499, 5_000, "usual"], [6_500, 5_000, "higher"]] as const) {
      expect(s.summarizeActivity(win(c, b), AS_OF, "UTC").band, `${c}/${b}`).toBe(band);
    }
    const zRows = [hRow(1, 0), ...span(4, 2, 5_000), hRow(6, null), ...span(14, 8, 5_000)];
    expect(s.summarizeActivity(zRows, AS_OF, "UTC")).toMatchObject({ currentStepsAvg: 4_000, currentDays: 5, baselineDays: 14 });
    const base = win(8_000, 8_000);
    const two = base.map((r) => r.local_date === dayAt(1) ? { ...r, active_kcal: 300 }
      : r.local_date === dayAt(2) ? { ...r, active_kcal: 500 } : r);
    const three = two.map((r) => r.local_date === dayAt(3) ? { ...r, active_kcal: 400 } : r);
    expect([s.summarizeActivity(two, AS_OF, "UTC"), s.summarizeActivity(three, AS_OF, "UTC")]).toEqual([
      expect.objectContaining({ activeKcal7dAvg: null, activeKcalDays: 2, band: "usual" }),
      expect.objectContaining({ activeKcal7dAvg: 400, activeKcalDays: 3, band: "usual" }),
    ]);
  });
});

describe("activity prompt rules, writes, midnight race, and view", () => {
  let savedTz: string | undefined;
  beforeEach(() => { savedTz = process.env.TZ; process.env.TZ = "UTC"; });
  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    delete process.env.NEXT_PUBLIC_ACTIVITY_PROMPT_UI;
    if (savedTz === undefined) delete process.env.TZ;
    else process.env.TZ = savedTz;
  });

  it("maps step bands and enforces eligibility criteria", () => {
    for (const [n, lvl] of [
      [4_999, "sedentary"], [5_000, "light"], [7_499, "light"], [7_500, "moderate"],
      [9_999, "moderate"], [10_000, "active"], [12_499, "active"], [12_500, "very_active"],
    ] as const) expect(activityLevelForSteps(n)).toBe(lvl);
    const elig = (over: Partial<Parameters<typeof activityPromptEligibility>[0]> = {}) => activityPromptEligibility({
      days: days(14, 10_000), asOf: AS_OF, savedActivityLevel: "light",
      profileComplete: true, isSaving: false, dismissedUntil: null, now: NOW, ...over,
    });
    expect(elig({ days: [...days(13, 10_000), ...days(15, null, 14)] })).toBeNull();
    expect(elig()).toMatchObject({ observed: "active", saved: "light", observedDays: 14 });
    expect(elig({ days: [...days(14, 10_000), ...days(4, 99_999, 29)] })?.averageSteps).toBe(10_000);
    for (const over of [
      { savedActivityLevel: "active" as const }, { savedActivityLevel: "moderate" as const },
      { savedActivityLevel: null }, { profileComplete: false }, { isSaving: true },
      { dismissedUntil: new Date(NOW.getTime() + DAY_MS).toISOString() },
    ]) expect(elig(over)).toBeNull();
    expect(elig({ dismissedUntil: NOW.toISOString() })).not.toBeNull();
  });

  it("writes/reads dismissal, dismisses 30d, orders settings->targets, and stops on write failure", async () => {
    const until = "2026-10-20T18:00:00.000Z";
    let mut: { row: Record<string, unknown>; op: { payload: Record<string, unknown>; base_rev: number | null; kind: string } } | undefined;
    mocks.mutateUserSettings.mockImplementationOnce(async (_h, fn) => {
      mut = fn({ rev: 7, user_id: "user-1", time_zone: "America/Denver", activity_level: "light" });
    });
    await writeActivityPromptDismissal(until);
    expect(mut?.row).toMatchObject({
      rev: 7, time_zone: "America/Denver", activity_level: "light", activity_prompt_dismissed_until: until,
    });
    expect(mut?.op).toMatchObject({
      base_rev: 7, kind: "update",
      payload: { time_zone: "America/Denver", activity_level: "light", activity_prompt_dismissed_until: until },
    });
    for (const k of ["rev", "user_id"]) expect(mut?.op.payload).not.toHaveProperty(k);
    mocks.getRow.mockResolvedValueOnce({ activity_prompt_dismissed_until: until });
    await expect(readActivityPromptDismissal()).resolves.toBe(until);

    const ports = deps();
    await dismissActivityPrompt(ports);
    expect(DISMISSAL_DAYS).toBe(30);
    expect(ports.writeDismissal).toHaveBeenCalledWith(new Date(NOW.getTime() + 30 * DAY_MS).toISOString());

    const calls: string[] = [];
    const impl = vi.mocked(ports.persistTargets).getMockImplementation();
    vi.mocked(ports.writeActivityLevel).mockImplementationOnce(async () => { calls.push("settings"); });
    vi.mocked(ports.persistTargets).mockImplementationOnce(async (inp) => { calls.push("targets"); return impl!(inp); });
    await applyActivitySuggestion("active", ports);
    expect(calls).toEqual(["settings", "targets"]);
    expect(ports.writeActivityLevel).toHaveBeenCalledWith("active");
    expect(ports.persistTargets).toHaveBeenCalledWith({
      settings: expect.objectContaining({ activityLevel: "active", trainingKcal: 2_100, restKcal: null, proteinG: 130 }),
      latestWeighInKg: 59.5, today: AS_OF, trainingWeekdays: [1, 3, 5], source: "manual",
    });
    const arg = vi.mocked(ports.persistTargets).mock.calls[0][0] as unknown as Record<string, unknown>;
    for (const k of ["kcalTrain", "kcalRest", "proteinG"]) expect(arg).not.toHaveProperty(k);
    expect(ports.saveStore).toHaveBeenCalledOnce();

    const fail = deps();
    vi.mocked(fail.writeActivityLevel).mockRejectedValueOnce(new Error("settings write failed"));
    await expect(applyActivitySuggestion("active", fail)).rejects.toThrow("settings write failed");
    expect(fail.persistTargets).not.toHaveBeenCalled();
    expect(fail.saveStore).not.toHaveBeenCalled();
  });

  it("projects the revision in force when applyActivitySuggestion resolves after midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-05T23:59:59.000Z") });
    const current = targetRev({
      id: "00000000-0000-4000-8000-000000000008", revision: 8, effectiveFrom: "2026-09-18",
      training: { kcal: 2016, protein: 154, carbs: 190, fat: 71 }, rest: { kcal: 1864, protein: 154, carbs: 152, fat: 71 },
      pins: { trainingKcal: null, restKcal: null, proteinG: null },
      inputs: {
        effectiveDate: "2026-09-18", weightKg: 60, weightSource: "weigh-in", trainingWeekdays: [1, 3, 4, 5],
        activity: "moderate", goal: "recomp", goalRateBpWeek: 0, formulaName: "profile-energy-v1",
      },
    });
    const nextDay: TargetRevision = {
      ...current, id: "00000000-0000-4000-8000-000000000009", revision: 9,
      effectiveFrom: "2026-10-06", inputs: { ...current.inputs, effectiveDate: "2026-10-06" },
    };
    const store = defaultStore();
    Object.assign(store.settings, { sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60, activityLevel: "moderate",
      goal: "recomp", trainingWeekdays: [1, 3, 4, 5], activeTargetProfile: current,
      targetHistory: [current, nextDay], targetHistorySince: current.effectiveFrom });
    const saveStore = vi.fn();
    let resolveFn!: (v: TargetRevision) => void;
    const persistTargets = vi.fn<typeof persistDerivedTargetRevision>(() => new Promise((r) => { resolveFn = r; }));
    const run = applyActivitySuggestion("active", {
      loadStore: () => store, saveStore, now: () => new Date(), latestWeighInKg: vi.fn<typeof latestWeighInKg>(() => 60),
      writeActivityLevel: vi.fn(async () => {}), writeDismissal: vi.fn(async () => {}), persistTargets,
    });
    await vi.waitFor(() => expect(persistTargets).toHaveBeenCalled());
    expect(persistTargets.mock.calls.at(-1)?.[0]).toMatchObject({ today: "2026-10-05" });
    vi.setSystemTime(new Date("2026-10-06T00:00:05.000Z"));
    resolveFn({ ...current, id: "00000000-0000-4000-8000-000000000010", revision: 10,
      effectiveFrom: "2026-10-05", inputs: { ...current.inputs, effectiveDate: "2026-10-05" } });
    await run;
    expect(saveStore).toHaveBeenCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ activeTargetProfile: expect.objectContaining({ id: nextDay.id }) }),
    }));
  });
  it("renders ready, saving, saved, failed states (44 px controls, pending dots) and stays hidden with flag off", () => {
    const suggestion = { observed: "active" as const, saved: "light" as const, averageSteps: 10_000, observedDays: 14 };
    const view = (state: "ready" | "saving" | "success" | "failure") => renderToStaticMarkup(
      createElement(ActivityMismatchPromptView, { suggestion, state, onUpdate: () => {}, onDismiss: () => {} }));
    const ready = view("ready"), saving = view("saving"), failure = view("failure");
    for (const t of ["Activity check", "Your steps look active, but your profile says light. Update your activity level?",
      "Update to active", "Not now"]) expect(ready).toContain(t);
    expect(ready.match(/\bbtn-md\b/g) ?? []).toHaveLength(2);
    expect(saving).toContain("Update to active");
    expect(saving).toMatch(/aria-busy="true"[^>]*data-status="pending"|data-status="pending"[^>]*aria-busy="true"/);
    expect(view("success")).toContain("Activity level updated. Your targets were recalculated.");
    for (const t of ["That did not save. Try again.", "Update to active"]) expect(failure).toContain(t);
    for (const v of ["1", "true"]) {
      process.env.NEXT_PUBLIC_ACTIVITY_PROMPT_UI = v;
      expect(renderToStaticMarkup(createElement(ActivityMismatchPrompt))).toBe("");
    }
  });
});
