import { afterEach, expect, it, vi } from "vitest";
import { deriveTargetRevision, TARGET_FORMULA_NAME } from "@/lib/profile/derive";
import type { Settings } from "@/lib/types";
import {
  exitCode, foodRefDanglingIds, foodRefUnusedIds, healthRangeIds, markdown, membershipContradictionsFromRows,
  parseArgs, planAvoidIds, profileRangeIds, reportChecksum, reportDate, reportPath, rlsDisabledIds, targetMismatches, type Finding,
} from "@/scripts/audit/data-integrity";

const [PROD_URL, BRANCH_URL, origUrl] = ["https://fivatgdpuenszxxnijpc.supabase.co",
  "https://abcdefghijklmnopqrst.supabase.co", process.env.SUPABASE_URL];
afterEach(() => { if (origUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = origUrl; });
const settings = {
  user_id: "00000000-0000-4000-8000-000000000001", first_opened_at: "2026-09-01T12:00:00.000Z", training_kcal: null,
  rest_kcal: null, protein_g: null, height_cm: 165, birth_year: 1990, sex: "female" as const, body_fat_pct: 25, weight_kg: 60,
  activity_level: "moderate" as const, goal: "recomp" as const, training_weekdays: [1, 3, 4, 5],
  diet_prefs: { flags: [] }, onboarded_at: "2026-09-19T12:00:00.000Z",
};
const profile = (): Settings => ({
  trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true, slotTimes: {}, shiftMinutes: 0, changedAt: null,
  heightCm: 165, birthYear: 1990, sex: "female", bodyFatPct: 25, weightKg: 60, activityLevel: "moderate", goal: "recomp",
  trainingWeekdays: [1, 3, 4, 5], dietPrefs: null, onboardedAt: settings.onboarded_at,
});
function target(kcalDelta = 0) {
  const d = deriveTargetRevision({ settings: profile(), latestWeighInKg: null, today: "2026-09-19",
    trainingWeekdays: [1, 3, 4, 5], source: "derived" });
  return {
    id: "00000000-0000-4000-8000-000000000002", user_id: settings.user_id, effective_from: "2026-09-19", rev: 1,
    target_source: "derived" as const, training_macros: { ...d.training, kcal: d.training.kcal + kcalDelta }, rest_macros: d.rest,
    pin_training_kcal: null, pin_rest_kcal: null, pin_protein_g: null, input_weight_kg: 60, input_weight_source: "onboarding" as const,
    input_training_weekdays: [1, 3, 4, 5], input_activity_level: "moderate" as const, input_goal: "recomp" as const,
    formula_name: TARGET_FORMULA_NAME,
  };
}
const avoids = new Map([[settings.user_id, { refs: new Set(["avoid-ref"]), names: new Set(["watermelon"]) }]]);
const ref = (id: string, kind: "catalog" | "user", catalog_food_id: number | null, user_food_id: string | null) =>
  ({ id, kind, catalog_food_id, user_food_id });
const row: Finding = { name: "targets_consistency", count: 1, severity: "high", sampleIds: [settings.user_id], fixPath: "owner step" };

it("classifies profile ranges and target mismatches across tolerance, drift, null macros, and missing U1 columns", () => {
  const rows = [settings, { ...settings, user_id: "bad", weight_kg: 19, training_weekdays: [1, 1], diet_prefs: [] }];
  expect([profileRangeIds(rows), targetMismatches([settings], [target()]), targetMismatches([settings], [target(1)])])
    .toEqual([["bad"], [], []]);
  for (const [s, ts, weights] of [
    [[settings], [target(2)]], [[settings], []], [[{ ...settings, training_kcal: 1_900 }], [target()]],
    [[settings], [{ ...target(), input_goal: "maintain" }]], [[settings], [target()], new Map([[settings.user_id, 59]])],
    [[settings], [{ ...target(), training_macros: null }]],
  ] as const) expect(targetMismatches([...s], [...ts], weights).map((r) => r.userId)).toEqual([settings.user_id]);
  expect(targetMismatches([settings], [], new Map(), false).map((r) => `${r.userId}:${r.reason}`))
    .toEqual([`${settings.user_id}:u1_columns_unavailable`]);
});
it("counts avoided slots once and walks swaps, item overrides, components, and extras preferring refs over names", () => {
  expect(planAvoidIds([{ user_id: settings.user_id, local_date: "2026-09-19", item_overrides: {
    "meal-1": { components: [{ name: "Watermelon, raw" }, { name: "WATERMELON, seedless" }] },
    "meal-2": { components: [{ name: "rice" }] } } }], avoids)).toEqual([`${settings.user_id}:2026-09-19:meal-1`]);
  const rows = [{ user_id: settings.user_id, local_date: "2026-09-19",
    swaps: { coffee: { food_ref_id: "avoid-ref", name: "coffee" }, "meal-1": { food_ref_id: "safe-ref", name: "watermelon" } },
    item_overrides: { "meal-2": { components: [{ name: "Watermelon, raw" }] },
      "meal-3": { items: [{ foodRefId: "avoid-ref", name: "rice" }] } },
    extras: [{ id: "extra-1", items: [{ food_ref_id: "avoid-ref", name: "rice" }] }] }];
  expect(planAvoidIds(rows, avoids)).toEqual(["coffee", "meal-2", "meal-3", "extra-1"].map((s) => `${settings.user_id}:2026-09-19:${s}`));
});
it("classifies dangling and unused refs, U3 contradictions, and legacy health/water ranges", () => {
  expect(foodRefDanglingIds([ref("missing-catalog", "catalog", 2, null), ref("missing-user", "user", null, "food-2"),
    ref("valid-unused", "catalog", 1, null)], new Set(["food-1"]), new Set([1]))).toEqual(["missing-catalog", "missing-user"]);
  expect(foodRefUnusedIds([ref("dangling", "catalog", 2, null), ref("unused", "catalog", 1, null),
    ref("used", "catalog", 1, null)], new Set(), new Set([1]), new Set(["used"]))).toEqual(["unused"]);
  const prefs = [{ user_id: "u", food_ref_id: "a", status: "eats" as const, updated_at: "2026-09-18T00:00:00Z" },
    { user_id: "u", food_ref_id: "b", status: "avoid" as const, updated_at: "2026-09-19T00:00:00Z" }];
  expect(membershipContradictionsFromRows(prefs, new Map([["a", "watermelon"], ["b", "watermelon"]]))).toMatchObject([{
    user_id: "u", name_norm: "watermelon", row_count: 2, eats_updated_at: "2026-09-18T00:00:00Z", avoid_updated_at: "2026-09-19T00:00:00Z",
  }]);
  expect(healthRangeIds(
    [{ id: "ok-lb", value: 132, unit: "lb" }, { id: "low-kg", value: 19, unit: "kg" }, { id: "unknown", value: 60, unit: "stone" }],
    [{ user_id: "u", local_date: "2026-09-18", cups: 41 }, { user_id: "u", local_date: "2026-09-19", cups: 42 }],
  )).toEqual(["low-kg", "unknown", "u:2026-09-19"]);
});
it("enforces parseArgs safety guards and computes finding exit codes", () => {
  for (const [url, args, pattern] of [[PROD_URL, ["--production", "--fix"], /forbidden/],
    [PROD_URL, ["--production", "--fix", "--read-only"], /forbidden/], [PROD_URL, ["--branch", "--fix"], /refuses production/],
    [BRANCH_URL, ["--fix"], /choose --production or --branch/]] as Array<[string, string[], RegExp]>) {
    process.env.SUPABASE_URL = url; expect(() => parseArgs(args)).toThrow(pattern);
  }
  process.env.SUPABASE_URL = PROD_URL;
  expect(parseArgs(["--production", "--read-only", "--twice"])).toMatchObject({ environment: "production", fix: false, twice: true });
  expect(exitCode([{ ...row, count: 0 }], parseArgs(["--production", "--read-only"]).accepted)).toBe(0);
  process.env.SUPABASE_URL = BRANCH_URL;
  expect(parseArgs(["--branch", "--read-only"])).toMatchObject({ environment: "branch", fix: false });
  for (const [f, acc, exp] of [[row, [], 1], [row, ["targets_consistency"], 0], [{ ...row, name: "health_ranges", severity: "low" }, [], 1],
    [{ ...row, name: "prefs_orphans", severity: "medium" }, [], 1],
    [{ ...row, name: "food_refs_unused", severity: "info", count: 147 }, [], 0]] as Array<[Finding, Finding["name"][], number]>) {
    expect(exitCode([f], new Set(acc))).toBe(exp);
  }
});
it("stamps paths from the run clock, keeps UTC midnight consistency, redacts prod IDs, and hashes stably", () => {
  const [sep19, oct03] = [() => new Date("2026-09-19T12:00:00.000Z").getTime(), () => new Date("2026-10-03T06:00:00.000Z").getTime()];
  const [p1, p2] = [reportPath(reportDate(sep19)), reportPath(reportDate(oct03))];
  expect([reportDate(sep19), p1, reportDate(oct03), p2, p1 === p2]).toEqual([
    "2026-09-19", "docs/audit/2026-09-19-data-integrity.md", "2026-10-03", "docs/audit/2026-10-03-data-integrity.md", false]);
  const midnight = reportDate(() => new Date("2026-10-03T23:59:59.900Z").getTime());
  expect(reportPath(midnight)).toBe(`docs/audit/${midnight}-data-integrity.md`);
  const first = markdown([row], new Set(), true);
  expect([first.includes(settings.user_id), first.includes("withheld (production counts only)"),
    reportChecksum(first) === reportChecksum(markdown(structuredClone([row]), new Set(), true)),
    reportChecksum(first) === reportChecksum(markdown([{ ...row, count: 2 }], new Set(), true))]).toEqual([false, true, true, false]);
});
it("reads RLS metadata from the selected project through the Management API", async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response(
    JSON.stringify([{ tablename: "user_food_prefs", relrowsecurity: true }]),
    { status: 200, headers: { "Content-Type": "application/json" } }));
  const disabled = await rlsDisabledIds("fivatgdpuenszxxnijpc", "token", request);
  expect(request).toHaveBeenCalledWith("https://api.supabase.com/v1/projects/fivatgdpuenszxxnijpc/database/query",
    expect.objectContaining({ method: "POST" }));
  expect([JSON.parse(String(request.mock.calls[0]?.[1]?.body)).query.includes("pg_catalog.pg_class"),
    disabled.includes("target_profiles"), disabled.includes("user_food_prefs")]).toEqual([true, true, false]);
});
