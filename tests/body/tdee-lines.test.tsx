import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import BodyDashboard, { type ProfileFailureProps } from "@/components/BodyDashboard";
import TdeeLines, { firstTdeeLine, fluidCycleLine, tdeeLines } from "@/components/TdeeLines";
import { PROFILE_READ_ERROR } from "@/lib/body-profile-client";
import type { ActivityContextV1 } from "@/lib/activity/summary";
import type { ExpenditureResponse, ProposalSummary } from "@/lib/api-types";
import ProposalCard from "@/components/ProposalCard";
import { visibleProposal, type Fresh } from "@/lib/estimator-client";
import { EMPTY_BODY_PROFILE, PROFILE_UNAVAILABLE, profileState, type ProfileState } from "@/lib/tdee";
import { expectText, healthRow, makeActivity, makeEstimate } from "./_fixtures";

const phased = (over: Partial<ExpenditureResponse>): ExpenditureResponse => ({
  ...makeEstimate("burn_in"), engineVersion: "exp-3.1.0", phase: "starting", tdeeKcal: null,
  weightTrendKg: null, profileTdeeKcal: 1_900, tdeeLowKcal: 1_620, tdeeHighKcal: 2_190,
  dataWeight: 0, seedSource: "revision", proposalEligible: false, reviewFlag: null,
  activityContext: makeActivity({ activeKcal7dAvg: null }), ...over,
});
const allLines = (estimate: ExpenditureResponse) => tdeeLines({ estimate, profile: PROFILE_UNAVAILABLE, days: [] });
const lead = (input: ExpenditureResponse) => allLines(input)[0];
const renderTdee = (input: ExpenditureResponse) =>
  renderToStaticMarkup(<TdeeLines estimate={input} profile={PROFILE_UNAVAILABLE} days={[]} />);

describe("tdeeLines (exp-2 and exp-3)", () => {
  it("handles exp-2 burn-in, estimating, missing device energy, held reason, corroborated, blocked, and tap floor", () => {
    const burnIn = allLines(makeEstimate("burn_in"));
    expect(burnIn.map(({ label, value, detail }) => [label, value, detail])).toEqual([
      ["From your profile", "2,130 kcal", "Your logs and weight will refine this in about 3 days."],
      ["Device active energy", "410 kcal/day estimate", "7-day device average · not added to your food target."],
    ]);
    expect(firstTdeeLine(burnIn)?.label).toBe("From your profile");
    expect(lead(makeEstimate("burn_in", { learningDaysRemaining: undefined }))).toMatchObject({
      label: "From your profile", detail: "Your logs and weight will refine this in about 21 days.",
    });
    const held = allLines(makeEstimate("held", { tdeeKcal: 2_120, reason: "not enough recent weigh-ins" }));
    expect(held.map((l) => l.label)).toEqual(["Last learned", "Profile starting estimate", "Device active energy"]);
    expect(held[0]).toMatchObject({ value: "2,120 kcal", detail: "Holding steady — not enough recent weigh-ins." });
    const corrob = allLines(makeEstimate("estimating", { activityContext: makeActivity({ smoothing: "corroborated", band: "lower" }) }));
    expect(corrob.map((l) => l.label)).toEqual(["From logs + weight", "Profile starting estimate", "Device active energy"]);
    expect(corrob[0].detail).toBe(
      "Updated today from your logged intake and weight trend. Your step trend agreed, so this update moved faster.",
    );
    expect(firstTdeeLine(corrob)?.key).not.toBe("device");
    const blocked = allLines(makeEstimate("blocked", { reason: "the weekly change would exceed your limit" }));
    expect(blocked[0]).toMatchObject({
      label: "From logs + weight", value: "2,180 kcal",
      detail: "Estimate updated. No target proposal: the weekly change would exceed your limit.",
    });
    expect(blocked[1].label).toBe("Profile starting estimate");

    const noDevice = makeEstimate("estimating", { activityContext: makeActivity({ activeKcal7dAvg: null, activeKcalDays: 2 }) });
    expect(allLines(noDevice).some((line) => line.key === "device")).toBe(false);
    const html = renderTdee(noDevice);
    expect(html).not.toContain("Device active energy");
    for (const summary of html.match(/<summary[^>]*>/g) ?? []) {
      const minHeight = summary.match(/min-h-(\d+)/);
      expect(Number(minHeight?.[1]), `${summary} is under the 44 px tap floor`).toBeGreaterThanOrEqual(11);
    }
  });

  it("renders starting, provisional, adaptive, gated, held, needs a check, blocked, no profile, and no phase legacy lines", () => {
    for (const [over, match, present, absent] of [
      [{ reason: "Starting estimate — learning from your days, 3 of 14 counted" },
        { key: "profile", label: "From your profile", value: "about 1,900 kcal", kcal: 1_900, range: "1,620–2,190",
          detail: "Starting estimate — learning from your days, 3 of 14 counted." },
        ["About ", "range 1,620–2,190", "Which days count"], ['role="meter"']],
      [{ status: "estimating", phase: "adaptive", tdeeKcal: 2_080, tdeeLowKcal: 1_930, tdeeHighKcal: 2_230,
        dataWeight: 1, proposalEligible: true },
        { label: "Learned from your days", value: "about 2,080 kcal", range: "1,930–2,230",
          detail: "Updated daily from your logged food and weigh-ins.", note: null }, [], ['role="meter"']],
      [{ status: "estimating", phase: "adaptive", tdeeKcal: 2_050, tdeeLowKcal: 1_900, tdeeHighKcal: 2_200,
        dataWeight: 0.8, reason: "Needs four weeks of history before suggesting a change" },
        { label: "Your days and your profile", detail: "Updated daily from your logged food and weigh-ins.",
          note: "No target suggestion yet: needs four weeks of history before suggesting a change." }, ['aria-valuenow="80"'], []],
      [{ status: "held", phase: "provisional", tdeeKcal: 2_020, tdeeLowKcal: 1_850, tdeeHighKcal: 2_190,
        dataWeight: 0.4, reason: "Holding the last estimate — no weigh-in in the last 2 days" },
        { label: "Last estimate", value: "about 2,020 kcal", range: "1,850–2,190", dataWeight: null, stale: true,
          detail: "Holding the last estimate — no weigh-in in the last 2 days." }, [], [/role="meter"|class="kcal[^"]*">2,020</]],
      [{ status: "estimating", phase: "adaptive", tdeeKcal: 2_640, tdeeLowKcal: 2_420, tdeeHighKcal: 2_860,
        dataWeight: 0.9, reviewFlag: "far_from_seed",
        reason: "Your logged intake and weight don't fit together — check that every counted day is complete" },
        { label: "Needs a check", attention: true, dataWeight: null, range: null },
        ['data-tone="attention"'], ["range ", /class="kcal[^"]*">2,640</, "Learned from your days", 'role="meter"']],
      [{ status: "blocked", phase: "adaptive", tdeeKcal: 2_050, tdeeLowKcal: 1_900, tdeeHighKcal: 2_200,
        dataWeight: 1, reason: "Fat floor needs a larger step" },
        { label: "Learned from your days", detail: "Updated daily from your logged food and weigh-ins.",
          note: "No target suggestion: fat floor needs a larger step." }, [], []],
    ] as const) {
      const input = phased(over);
      expect(lead(input)).toMatchObject(match);
      expectText(renderTdee(input), present, absent);
    }

    const prov = phased({ phase: "provisional", tdeeKcal: 2_010, tdeeLowKcal: 1_840, tdeeHighKcal: 2_180,
      dataWeight: 0.25, reason: "Learning — 13 of 14 counted days in the last 28" });
    expect(allLines(prov).map((l) => [l.label, l.value]))
      .toEqual([["Your days and your profile", "about 2,010 kcal"], ["Starting estimate", "1,900 kcal"]]);
    expect(lead(prov)).toMatchObject({ range: "1,840–2,180", dataWeight: 0.25 });
    expect(firstTdeeLine(allLines(prov))?.kcal).toBe(2_010);
    expectText(renderTdee(prov), ['role="meter"', 'aria-valuenow="25"', "Where this number comes from", "Your days", "Your profile"]);

    const empty = phased({
      status: "held", profileTdeeKcal: null, tdeeLowKcal: null, tdeeHighKcal: null,
      reason: "Finish your profile — the estimate starts from your own numbers",
    });
    expect(allLines(empty)).toEqual([expect.objectContaining({
      kcal: null, label: "No estimate yet", detail: "Finish your profile — the estimate starts from your own numbers.",
      action: { label: "Set up your profile", href: "/settings" },
    })]);
    expect(firstTdeeLine(allLines(empty))).toBeNull();
    expectText(renderTdee(empty), ['href="/settings"'], ["Which days count", /\d kcal/]);
    expect(lead(phased({ phase: "provisional", tdeeKcal: 2_400, tdeeLowKcal: 1_840, tdeeHighKcal: 2_180 })).range).toBeNull();
    expect(lead(phased({ tdeeLowKcal: null })).range).toBeNull();
    for (const phase of [null, undefined]) {
      const legacy = { ...makeEstimate("burn_in"), phase };
      expect(lead(legacy)).toMatchObject({ label: "From your profile", value: "2,130 kcal" });
      expect(lead(legacy).range).toBeUndefined();
      expect(lead({ ...makeEstimate("estimating"), phase })).toMatchObject({ label: "From logs + weight" });
      expect(renderTdee(legacy)).not.toContain("Which days count");
    }
  });

  const adaptive = (over: Partial<ExpenditureResponse>) => phased({
    status: "estimating", phase: "adaptive", tdeeKcal: 2_050, tdeeLowKcal: 1_900, tdeeHighKcal: 2_200, dataWeight: 0.9, ...over,
  });
  it.each([
    "Needs about six weeks of weigh-ins before suggesting a change",
    "Checking whether your weight follows a regular cycle",
    "Your weight jumped recently — waiting for the new trend",
    "Your last two weeks and last four weeks disagree",
    "Data was thin in the last week",
    "The estimate is still moving",
    "16 of 21 counted days in the last 28",
  ])("formats adaptive gate note: %s", (reason) => {
    const note = `No target suggestion yet: ${reason[0].toLowerCase()}${reason.slice(1)}.`;
    expect(lead(adaptive({ reason }))).toMatchObject({ note, detail: "Updated daily from your logged food and weigh-ins." });
    expect(renderTdee(adaptive({ reason }))).toContain(note.replace("'", "&#x27;"));
  });

  it("renders fluid-cycle note only when positive and never names medical causes", () => {
    const text = "Your weight follows a ~28-day cycle; the estimate allows for it.";
    const input = adaptive({ fluidCycleDays: 27.6 });
    expect(fluidCycleLine(input)).toBe(text);
    expect(lead(input).cycle).toBe(text);
    expectText(renderTdee(input), [text], [/menstru|period|hormon/i]);
    expect(lead(adaptive({ fluidCycleDays: 31 })).cycle).toContain("~31-day cycle");
    for (const empty of [adaptive({ fluidCycleDays: null }), adaptive({}), adaptive({ fluidCycleDays: 0 })]) {
      expect(fluidCycleLine(empty)).toBeNull();
      expect(renderTdee(empty)).not.toContain("cycle; the estimate allows for it");
    }
    expect(fluidCycleLine({ ...makeEstimate("estimating"), fluidCycleDays: undefined })).toBeNull();
  });
});

describe("/body dashboard outage, proposal provenance, and metric strokes", () => {
  beforeEach(() => { process.env.NEXT_PUBLIC_ESTIMATOR_UI = "1"; });
  afterEach(() => { delete process.env.NEXT_PUBLIC_ESTIMATOR_UI; });

  const DAY = healthRow("2026-09-12", {
    steps: 1300, active_kcal: 360, sleep_minutes: 444, body_mass_kg: 57.6,
    resting_heart_rate: 47, hrv_sdnn: 45, readiness_score: 78, sources: ["Oura"],
  });
  const BURN_IN = makeEstimate("burn_in", {
    localDate: "2026-09-12", confidence: 0, intakeCompleteness: 0.4, qualifiedDays: 8,
    weighInCount: 5, engineVersion: "v1", learningDaysRemaining: 13, activityContext: undefined,
  });
  const PROVENANCE = "Your steps were lower than usual and agreed with your logs and weight, "
    + "so the burn estimate moved down faster. Device calories were not added.";
  const pending = (smoothing: ActivityContextV1["smoothing"]): Fresh<ProposalSummary[]> => ({
    asOf: "2026-09-20", stale: false,
    value: [{
      id: "proposal-1", weekStart: "2026-09-14", createdAt: "2026-09-20T12:00:00Z", status: "pending",
      basedOnEstimateId: "estimate-1",
      proposed: { kcalTrain: 2_200, kcalRest: 2_000, proteinG: 130, fatG: 70, carbG: 250,
        deltaKcalTrain: 50, deltaKcalRest: 50, raisedToFloor: false },
      activityContext: makeActivity({ currentStepsAvg: 4_800, deviationPct: -0.4, band: "lower",
        activeKcal7dAvg: 300, residualKcal: -122, smoothing }),
    }],
  });

  it("handles profile outage, empty profile, type guards, and proposal provenance", () => {
    const view = (props: { profile?: ProfileState } & ProfileFailureProps) => renderToStaticMarkup(
      <BodyDashboard response={{ days: [DAY], sources: [] }} chart={[DAY]} fetchedAt={null}
        offline={false} estimate={BURN_IN} onOpenSources={() => {}} {...props} />);
    expectText(view({ profile: PROFILE_UNAVAILABLE, profileFailed: true, onRetryProfile: () => {} }),
      [PROFILE_READ_ERROR.replace("'", "&#x27;"), "Try again", "Resting heart rate", "Manage sources"],
      ["No weigh-in in the last 14 days"]);
    expectText(view({ profile: profileState(EMPTY_BODY_PROFILE), profileFailed: false }),
      ["From your profile"], [PROFILE_READ_ERROR]);

    const noRetry = () => renderToStaticMarkup(
      // @ts-expect-error profileFailed demands onRetryProfile (split audit, finding 2)
      <BodyDashboard response={{ days: [DAY], sources: [] }} chart={[DAY]} fetchedAt={null} offline={false}
        onOpenSources={() => {}} profileFailed />);
    const noFlag = () => renderToStaticMarkup(
      // @ts-expect-error a retry without the failure flag is the same dead button
      <BodyDashboard response={{ days: [DAY], sources: [] }} chart={[DAY]} fetchedAt={null} offline={false}
        onOpenSources={() => {}} onRetryProfile={() => {}} />);
    expect([noRetry, noFlag]).toHaveLength(2);

    // Train shows the proposal above the body data, from the same read.
    const propView = (p: Fresh<ProposalSummary[]> | null) => { const shown = visibleProposal(p);
      return shown ? renderToStaticMarkup(<ProposalCard proposal={shown} offline={false} onDecided={() => {}} />) : ""; };
    expect(propView(pending("corroborated"))).toContain(PROVENANCE);
    expectText(propView(pending("base")), ["Your training days could go to"], [PROVENANCE]);
    expect(propView(null)).not.toContain("Your training days could go to");
  });

  it("strokes new heart/readiness cards neutrally and preserves T11a series tokens without protein teal", () => {
    const SERIES = ["var(--color-gauge-calories)", "var(--color-clay)", "var(--color-gauge-water)", "var(--color-gauge-carbs)"];
    const NEUTRAL = "var(--color-text-secondary)";
    const NEW_CARDS = ["Resting heart rate", "HRV", "Readiness"];
    const T11A = [["Weight", SERIES[0]], ["Sleep", SERIES[1]], ["Steps", SERIES[2]], ["Device active energy estimate", SERIES[3]]];
    const WEEK = ["12", "13", "14", "15", "16", "17", "18"].map((d, i) => healthRow(`2026-09-${d}`, {
      body_mass_kg: 57.6 + i / 10, sleep_minutes: 420 + i, steps: 1200 + i, active_kcal: 350 + i,
      resting_heart_rate: 45 + i, hrv_sdnn: 40 + i, readiness_score: 70 + i,
    }));
    const html = renderToStaticMarkup(<BodyDashboard response={{ days: WEEK, sources: [] }}
      chart={WEEK} fetchedAt={null} offline={false} onOpenSources={() => {}} />);
    const strokes = [...html.matchAll(/stroke="([^"]+)"/g)].map((m) => m[1]);
    const strokeOf = (label: string) => {
      const at = html.indexOf(`aria-label="${label}, last seven days"`);
      expect(at).toBeGreaterThan(-1);
      return /stroke="([^"]+)"/.exec(html.slice(at, at + 600))?.[1] ?? null;
    };
    for (const label of NEW_CARDS) { expect(strokeOf(label)).toBe(NEUTRAL); expect(SERIES).not.toContain(strokeOf(label)); }
    expect(strokes.filter((s) => s === NEUTRAL)).toHaveLength(NEW_CARDS.length);
    expect(strokes.filter((s) => SERIES.includes(s))).toHaveLength(T11A.length);
    expect(strokes).not.toContain("var(--color-gauge-protein)");
    for (const [label, colour] of T11A) expect(strokeOf(label)).toBe(colour);
  });
});
