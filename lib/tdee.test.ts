import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { DailyHealthRow } from "@/lib/health/contract";
import { activeEnergy7d, ageYears, bmrKatchMcArdle, bmrMifflinStJeor, latestWeightKg } from "@/lib/tdee";

const D = "2026-09-12";
const day = (local_date: string, over: Partial<DailyHealthRow> = {}): DailyHealthRow => ({
  local_date, steps: null, active_kcal: null, sleep_minutes: null, body_mass_kg: null,
  resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [], provenance: {}, ...over,
});
const near = (v: number, t: number, tol = 1) => expect(Math.abs(v - t), `${v} vs ${t}`).toBeLessThanOrEqual(tol);
const energy = (dt: string, kcal: number, src: string, kind: string) =>
  day(dt, { active_kcal: kcal, sources: [src], provenance: { active_energy: { kind, end: `${D}T18:00:00Z` } } });
const SEVEN = [
  ...[["2026-09-06", 300], ["2026-09-07", 350]].map(([dt, k]) => energy(String(dt), Number(k), "Apple Watch", "health_auto_export")),
  ...[["2026-09-08", 400], ["2026-09-09", 500], ["2026-09-10", 450], ["2026-09-11", 500]]
    .map(([dt, k]) => energy(String(dt), Number(k), "Oura", "oura")),
  day(D, { body_mass_kg: 70 }),
];
const PATHS = [
  "lib/expenditure.ts", "lib/expenditure.fixtures.ts", "lib/proposal.ts", "lib/server/expenditure.ts",
  "lib/server/proposals.ts", "lib/targets.ts", "lib/targets/percent.ts", "lib/server/targets.ts",
  "lib/resolve.ts", "app/api/jobs/estimate/route.ts", "app/api/jobs/weekly-proposal/route.ts",
  "app/api/targets/route.ts", "app/api/expenditure/route.ts", "lib/ai/adapter.ts", "lib/ai/capture.ts",
  "lib/ai/prompts.ts", "lib/ai/attestation.ts", "app/api/proposals/route.ts", "app/api/log/propose/route.ts",
];
const tdeeImport = /["'`]@\/lib\/tdee["'`]|["'`]\.\.?\/tdee["'`]/;

describe("BMR, weight/energy windows, and display-only guards", () => {
  it.each<[string, () => void]>([
    ["Mifflin-St Jeor female is 1,420", () => near(bmrMifflinStJeor(70, 165, 30, "female"), 1420)],
    ["Mifflin-St Jeor unspecified is exact midpoint", () => expect(bmrMifflinStJeor(70, 165, 30, "unspecified"))
      .toBe((bmrMifflinStJeor(70, 165, 30, "male") + bmrMifflinStJeor(70, 165, 30, "female")) / 2)],
    ["Katch-McArdle 70kg at 25% is 1,504", () => near(bmrKatchMcArdle(70, 25), 1504)],
    ["age in whole years from birth year", () => expect(ageYears(1996, D)).toBe(30)],
    ["averages active energy days", () => {
      const e = activeEnergy7d(SEVEN, D);
      expect([e.daysWithData, Math.round(e.avgKcal), e.sourceKinds]).toEqual([6, 417, ["oura", "health_auto_export"]]);
    }],
    ["ignores energy outside last 7 days", () =>
      expect(activeEnergy7d([day("2026-09-01", { active_kcal: 9999 }), day(D, { active_kcal: 100 })], D).avgKcal).toBe(100)],
    ["attributes energy only to its own provenance", () =>
      expect(activeEnergy7d(["2026-09-10", "2026-09-11", D].map((dt) => day(dt, {
        active_kcal: 400, body_mass_kg: 70, sources: ["Oura", "My iPhone"],
        provenance: { active_energy: { kind: "health_auto_export", end: `${dt}T18:00:00Z` },
          sleep_asleep: { kind: "oura", end: `${dt}T07:00:00Z` } },
      })), D).sourceKinds).toEqual(["health_auto_export"])],
    ["is null when weigh-ins are stale or absent", () =>
      expect([latestWeightKg([day("2026-08-01", { body_mass_kg: 70 })], D), latestWeightKg([], D)]).toEqual([null, null])],
    ["is imported by no file on the target path", () =>
      PATHS.forEach((f) => expect(readFileSync(f, "utf8"), `${f} imports lib/tdee`).not.toMatch(tdeeImport))],
    ["keeps body-profile write modules off target/AI paths", () => {
      const tr = "app/api/targets/route.ts";
      for (const f of PATHS) {
        const src = readFileSync(f, "utf8");
        expect(src, f).not.toMatch(/body-profile-(?:client|fields)/);
        if (f !== tr) expect(src, f).not.toMatch(/height_cm|birth_year|body_fat_pct|heightCm|birthYear|bodyFatPct/);
      }
      const src = readFileSync(tr, "utf8");
      const schema = src.match(/settings:\s*(\w+Schema)/)?.[1];
      expect(schema, "targets route must validate settings with a shared schema").toBeTruthy();
      if (schema !== "settingsSchema") expect(src).toMatch(new RegExp(`const ${schema} = settingsSchema\\.`));
      expect(src).toMatch(/input:\s*{\s*settings,/);
      expect(src).not.toMatch(tdeeImport);
    }],
    ["keeps profile values out of analytics and logs", () => {
      const src = ["lib/body-profile-client.ts", "lib/body-profile-fields.ts", "components/BodyProfileFields.tsx"]
        .map((f) => readFileSync(f, "utf8")).join("\n");
      expect(src).not.toMatch(/console\.(?:log|info|debug|warn|error)\s*\(/);
      expect(src).not.toMatch(/analytics|telemetry|capture\s*\(/i);
    }],
  ])("%s", (_l, run) => run());

  it.each<[string, [string, number][], number | null]>([
    ["latest weigh-in inside 14 days", [["2026-08-20", 72], ["2026-09-01", 70], ["2026-09-08", 69.5]], 69.5],
    ["weigh-in exactly 14 days old", [["2026-08-29", 70]], 70],
    ["weigh-in 15 days old dropped", [["2026-08-28", 70]], null],
    ["prefers newest when 14d beside older", [["2026-08-28", 71], ["2026-08-29", 70], ["2026-08-01", 73]], 70],
  ])("%s", (_l, rows, exp) => expect(latestWeightKg(rows.map(([dt, kg]) => day(dt, { body_mass_kg: kg })), D)).toBe(exp));
});
