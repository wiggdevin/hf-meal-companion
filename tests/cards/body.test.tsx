/** Render spec for `/body` states: BodyEmptyState, BodyDashboard, HealthMetricCard, and WeightTrend. */
import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";
import BodyDashboard, { type BodyDashboardProps, type ProfileFailureProps } from "@/components/BodyDashboard";
import BodyPage from "@/app/body/page";
import TrainPage from "@/app/train/page";
import type { BodyDashboardData } from "@/lib/health/body-page";
import { PROFILE_READ_ERROR } from "@/lib/body-profile-client";
import { EMPTY_BODY_PROFILE, PROFILE_UNAVAILABLE, profileState } from "@/lib/tdee";
import { MIN_WEIGH_INS_FOR_TREND } from "@/lib/estimator-client";
import type { ExpenditureResponse } from "@/lib/api-types";
import type { DailyHealthResponse, DailyHealthRow } from "@/lib/health/contract";
import { ACTIVITY_CONTEXT_VERSION, type ActivityContextV1 } from "@/lib/activity/summary";
import { has, noop } from "./_kit";

const DAY: DailyHealthRow = {
  local_date: "2026-09-12", steps: 8_200, active_kcal: 360, sleep_minutes: 444, body_mass_kg: 57.6,
  resting_heart_rate: 47, hrv_sdnn: 45, readiness_score: 78, sources: ["Oura"], provenance: {},
};
const SOURCE = { id: "s1", kind: "oura", device_label: "Oura Ring", last_received_at: "2026-09-12T06:00:00.000Z", revoked: false };
const RESPONSE: DailyHealthResponse = { days: [DAY], sources: [] };
const ESTIMATE: ExpenditureResponse = {
  status: "estimating", localDate: "2026-09-12", tdeeKcal: 2_250, weightTrendKg: 57.6, confidence: 0.8,
  intakeCompleteness: 0.9, qualifiedDays: 18, weighInCount: MIN_WEIGH_INS_FOR_TREND, reason: null, engineVersion: "v1", profileTdeeKcal: 2_130,
};
const TREND_SERIES = [57.9, null, 57.8, 57.7, 57.6];
type DashboardProps = Omit<Partial<BodyDashboardProps>, "profileFailed" | "onRetryProfile"> & Partial<ProfileFailureProps>;
type DailyState = BodyDashboardData["daily"];
const hook = vi.hoisted(() => ({ daily: null as unknown, proposal: null as unknown }));
vi.mock("@/lib/health/body-page", async (orig) => ({
  ...(await orig<typeof import("@/lib/health/body-page")>()),
  useBodyDashboard: (): BodyDashboardData => ({
    daily: hook.daily as DailyState, chart: [DAY], estimate: null, estimateStatus: "loading", retryEstimate: noop,
    pendingProposal: hook.proposal as BodyDashboardData["pendingProposal"], profile: { profile: null, state: PROFILE_UNAVAILABLE, status: "ready", error: null, retry: noop },
    reload: noop, onProposalDecided: noop,
  }),
}));
const dash = (props: DashboardProps = {}) =>
  html(<BodyDashboard {...({ response: RESPONSE, chart: [DAY], fetchedAt: null, offline: false, onOpenSources: noop, ...props } as BodyDashboardProps)} />);
const page = (daily: DailyState) => { hook.daily = daily; return html(<BodyPage />); };

describe("/body's shell states — skeleton, empty, loaded, offline and profile error", () => {
  it("renders loaded, offline, profile error, empty profile, offline page, and estimate states", () => {
    has(dash({ estimate: ESTIMATE }), ["Resting heart rate", "Movement pattern", "What you burn", "Sources"]);
    has(dash({ offline: true, fetchedAt: "2026-09-12T06:00:00.000Z" }), ["Offline — last synced"]);
    has(dash({ offline: false, fetchedAt: "2026-09-12T06:00:00.000Z" }), [], ["Offline — last synced"]);
    has(dash({ profile: PROFILE_UNAVAILABLE, profileFailed: true, onRetryProfile: noop, estimate: ESTIMATE }),
      [PROFILE_READ_ERROR.replace("'", "&#x27;"), "Try again", "Sources"]);
    has(dash({ profile: profileState(EMPTY_BODY_PROFILE), estimate: ESTIMATE }), ["Profile starting estimate"], [PROFILE_READ_ERROR]);
    has(page({ disabled: false, response: null, fetchedAt: null, offline: true }),
      ["Couldn&#x27;t reach the server", "Nothing has changed with your connected sources.", "Try again"], ["Nothing here yet"]);
    has(dash({ estimate: null, estimateStatus: "loading" }), ["Loading your burn estimate"], [/Movement pattern|Keep syncing/]);
    has(dash({ estimate: null, estimateStatus: "error", onRetryEstimate: noop }), ["Couldn&#x27;t load your burn estimate", "Try again"], ["Movement pattern"]);
    has(dash({ estimate: null }), ["What you burn"], [/From logs \+ weight|Profile starting estimate/]);
  });
  it("shows a target proposal on both pages without any body data, and has the body data open only here", () => {
    vi.stubEnv("NEXT_PUBLIC_ESTIMATOR_UI", "1"); hook.daily = null; hook.proposal = { asOf: "2026-09-20", stale: true, value: [{ id: "p1", weekStart: "2026-09-14", createdAt: "2026-09-20T12:00:00Z", status: "pending", basedOnEstimateId: "e1",
      proposed: { kcalTrain: 2_200, kcalRest: 2_000, proteinG: 130, fatG: 70, carbG: 250, deltaKcalTrain: 50, deltaKcalRest: 50, raisedToFloor: false }, activityContext: null }] };
    const open = (page: string) => /aria-expanded="(\w+)"[^>]*>(?:(?!<\/button>).)*Body and recovery/.exec(page)?.[1];
    const [body, train] = [html(<BodyPage />), html(<TrainPage />)]; hook.proposal = null; vi.unstubAllEnvs();
    for (const page of [body, train]) has(page, ["Your training days could go to"]);
    expect([open(body), open(train)]).toEqual(["true", "false"]); has(html(<TrainPage />), [], ["Your training days could go to"]);
  });
  it("draws skeleton while loading, BodyEmptyState when off/empty, and dashboard when loaded", () => {
    has(page(null), ['<div class="shell" aria-hidden="true"><div class="surface h-80"></div></div>'], [/Nothing here yet|Sources/]);
    for (const daily of [{ disabled: true, response: RESPONSE, fetchedAt: null, offline: false }, { disabled: false, response: null, fetchedAt: null, offline: false }]) {
      has(page(daily as DailyState), ["Nothing here yet", "Body data turns on once you connect a source in Settings."], ["Movement pattern", 'class="h-80 rounded-[32px] bg-fog"']);
    }
    has(page({ disabled: false, response: RESPONSE, fetchedAt: null, offline: false }), ["What you burn"], ["Nothing here yet", 'class="h-80 rounded-[32px] bg-fog"']);
  });
});

describe("Movement and Sources panels", () => {
  const populated: ActivityContextV1 = {
    version: ACTIVITY_CONTEXT_VERSION, asOf: "2026-09-12", timeZone: "UTC", currentStepsAvg: 9_400, currentDays: 7,
    baselineStepsAvg: 7_100, baselineDays: 26, deviationPct: 32, band: "higher", activeKcal7dAvg: 380, activeKcalDays: 7,
    residualKcal: null, smoothing: "base", targetAdjustmentKcal: 0,
  };
  it("covers movement insufficient, movement populated, sources empty, sources active, and sources revoked", () => {
    has(dash({ estimate: { ...ESTIMATE, activityContext: undefined } }), ["Keep syncing", "0 of 7 recent days", "0 of 28 usual-range days"]);
    has(dash({ estimate: { ...ESTIMATE, activityContext: populated } }), ["Higher than usual", "7 of 7 recent days", "26 of 28 usual-range days"], ["Keep syncing"]);
    has(dash({ response: { ...RESPONSE, sources: [] } }), ["No source yet. Connect your phone in Settings.", "Manage sources"]);
    has(dash({ response: { ...RESPONSE, sources: [SOURCE] } }), ["Oura Ring", "last received"], ["No source yet"]);
    has(dash({ response: { ...RESPONSE, sources: [{ ...SOURCE, revoked: true }] } }), ["revoked"], ["last received"]);
  });
});

describe("WeightTrend and HealthMetricCard", () => {
  it.each([
    ["hidden under 20 weigh-ins", { ...ESTIMATE, weighInCount: MIN_WEIGH_INS_FOR_TREND - 1, weightTrendSeriesKg: TREND_SERIES }],
    ["hidden in burn-in", { ...ESTIMATE, status: "burn_in", weighInCount: MIN_WEIGH_INS_FOR_TREND + 5, weightTrendSeriesKg: TREND_SERIES }],
    ["no estimate", null], ["starting phase", { ...ESTIMATE, phase: "starting", weightTrendSeriesKg: TREND_SERIES }],
    ["under two points", { ...ESTIMATE, phase: "adaptive", weightTrendSeriesKg: [null, null, 70.1] }],
  ] as const)("keeps WeightTrend hidden for %s", (_l, estimate) => { has(dash({ estimate: estimate as ExpenditureResponse | null }), [], ["Weight trend"]); });
  it("covers WeightTrend mounted, no series, provisional phase, and HealthMetricCard populated / no data", () => {
    has(dash({ estimate: { ...ESTIMATE, weightTrendSeriesKg: TREND_SERIES } }), ["Weight trend", "A 20-day average", /aria-label="Weight trend in (pounds|kilograms)"/], ["NaN"]);
    has(dash({ estimate: { ...ESTIMATE, weightTrendSeriesKg: undefined } }), ["Weight trend"], ["NaN"]);
    has(dash({ estimate: { ...ESTIMATE, status: "burn_in", phase: "provisional", weighInCount: 8, weightTrendSeriesKg: TREND_SERIES } }),
      ["Weight trend", "The line through your weigh-ins"], ["A 20-day average"]);
    has(dash({ estimate: ESTIMATE }), ["Weight", "Sleep", "Steps", "Device active energy estimate", "Resting heart rate", "HRV", "Readiness", "1 of 1 days with data"]);
    has(dash({ chart: [{ ...DAY, steps: null, hrv_sdnn: null }], estimate: ESTIMATE }), ["—", "0 of 1 days with data"]);
  });
});

describe("the two orphaned body cards (design §8.1)", () => {
  it.each(["components/EstimatorCard.tsx", "components/BodyDataCard.tsx"])(
    "%s is gone from the tree, not merely unmounted", (p) => { expect(existsSync(new URL(`../../${p}`, import.meta.url))).toBe(false); });
});
