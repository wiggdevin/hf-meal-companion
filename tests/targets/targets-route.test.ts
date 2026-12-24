import { beforeEach, describe, expect, it, vi } from "vitest";
import { REV_1, REV_2, sampleRevision, WEEKDAYS } from "./_harness";

const [requireUser, enforceRateLimit, activeTargets, authorTargets, writeTargetRevisionSet, writeTargetRevisionOver, restoreTargetRevision] =
  Array.from({ length: 7 }, () => vi.fn());
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: (req: Request) => requireUser(req),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...a: unknown[]) => enforceRateLimit(...a) }));
vi.mock("@/lib/server/targets", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/targets")>("@/lib/server/targets")),
  activeTargets: (...a: unknown[]) => activeTargets(...a), authorTargets: (...a: unknown[]) => authorTargets(...a),
  writeTargetRevisionSet: (...a: unknown[]) => writeTargetRevisionSet(...a),
  writeTargetRevisionOver: (...a: unknown[]) => writeTargetRevisionOver(...a),
  restoreTargetRevision: (...a: unknown[]) => restoreTargetRevision(...a),
}));
const { GET, POST } = await import("@/app/api/targets/route");
const { HttpError } = await import("@/lib/server/auth");
const { FloorViolationError, TargetBelowFloorError } = await import("@/lib/server/targets");
const { AdultOnlyError } = await import("@/lib/profile/rate-eligibility");

const call = (body: unknown) => POST(new Request("https://x.test/api/targets", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const BODY = { mode: "grams", effectiveFrom: "2026-09-14", kcalTrain: 2200, kcalRest: 1750,
  grams: { proteinG: 135, fatG: 85, carbG: 200 } };
const BASE = { sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60, bodyFatPct: null,
  activityLevel: "moderate", goal: "recomp", trainingKcal: null, restKcal: null, proteinG: null };
const dBody = (over = {}, sOver = {}) => ({ operation: "derive", source: "derived", effectiveFrom: "2026-09-19",
  latestWeighInKg: null, trainingWeekdays: WEEKDAYS, ...over, settings: { ...BASE, ...sOver } });
const lastSettings = (expected: object) => expect(writeTargetRevisionSet).toHaveBeenLastCalledWith({}, "u1",
  expect.objectContaining({ input: expect.objectContaining({ settings: expect.objectContaining(expected) }) }), undefined);
beforeEach(() => {
  enforceRateLimit.mockReset().mockResolvedValue(undefined);
  requireUser.mockReset().mockResolvedValue({ userId: "u1", client: {} });
  activeTargets.mockReset().mockResolvedValue(null);
  authorTargets.mockReset().mockResolvedValue({ id: "p2", mode: "grams", raisedToFloor: false,
    resolved: { training: { kcal: 2200, protein: 135, carbs: 204, fat: 85 },
      rest: { kcal: 1750, protein: 135, carbs: 91, fat: 85 } } });
  const revision = sampleRevision({ id: REV_1, training: { kcal: 2200, protein: 120, carbs: 250, fat: 80 },
    rest: { kcal: 1800, protein: 120, carbs: 150, fat: 80 }, inputs: { effectiveDate: "2026-09-19", weightKg: 60,
      weightSource: "onboarding", trainingWeekdays: WEEKDAYS, activity: "moderate", goal: "recomp",
      formulaName: "profile-energy-v1" } });
  writeTargetRevisionSet.mockReset().mockResolvedValue({ revision });
  restoreTargetRevision.mockReset().mockResolvedValue({ ...revision, revision: 3 });
});

describe("/api/targets", () => {
  it("GET returns needs_profile when empty and wraps ready targets", async () => {
    const empty = await GET(new Request("https://x.test/api/targets"));
    expect(enforceRateLimit).toHaveBeenCalledWith("targets:user:u1", 30, 60);
    await expect(empty.json()).resolves.toEqual({ status: "needs_profile", target: null });
    activeTargets.mockResolvedValue({ id: "p1", resolved: {} });
    await expect((await GET(new Request("https://x.test/api/targets"))).json())
      .resolves.toMatchObject({ status: "ready", target: { id: "p1" } });
  });
  it("POST handles authored writes, oversized bodies (413), and bad shapes without echoing (400)", async () => {
    const ok = await call(BODY);
    expect([ok.status, await ok.json()]).toEqual([200, expect.objectContaining({ id: "p2" })]);
    expect((await call({ ...BODY, effectiveFrom: "x".repeat(9000) })).status).toBe(413);
    const bad = await call({ mode: "vibes", effectiveFrom: "2026-09-14" });
    expect([bad.status, JSON.stringify(await bad.json()).includes("vibes")]).toEqual([400, false]);
  });
  it.each([
    ["percent floor", "author", new FloorViolationError("protein_below_floor", "under", 30.86, 25.72),
      { ...BODY, mode: "percent", grams: undefined, percent: { proteinPct: 20, fatPct: 30, carbPct: 50 } },
      422, { error: "protein_below_floor", minProteinPct: 30.86, minFatPct: 25.72 }],
    ["below_floor (W060)", "author", new TargetBelowFloorError("protein", "rest", 131), BODY, 422,
      { error: "below_floor", floor: "protein", dayType: "rest", minimum: 131,
        message: "That is less than your minimum of 131 g of protein a day. Choose 131 g or more." }],
    ["profile_required (W060)", "author", new HttpError(409, "profile_required", "Finish your profile first."),
      BODY, 409, { error: "profile_required" }],
    ["adult_only (G2)", "derive", new AdultOnlyError(), dBody({ effectiveFrom: "2026-10-08", trainingWeekdays: [] },
      { birthYear: 2010, heightCm: 160, weightKg: 50, activityLevel: "light", goal: "maintain" }), 422, { error: "adult_only" }],
  ])("POST maps %s to HTTP %i", async (_label, target, err, payload, status, json) => {
    (target === "author" ? authorTargets : writeTargetRevisionSet).mockRejectedValue(err);
    const res = await call(payload);
    expect([res.status, await res.json()]).toEqual([status, expect.objectContaining(json)]);
  });
  it("POST derives with body-fat provenance and rate presets, rejects removed ramp op", async () => {
    const res = await call(dBody());
    expect([res.status, await res.json()]).toEqual([200, expect.objectContaining({
      revision: expect.objectContaining({ revision: 2 }) })]);
    expect(writeTargetRevisionSet).toHaveBeenCalledWith({}, "u1", expect.objectContaining({ operation: "derive",
      input: expect.objectContaining({ today: "2026-09-19", latestWeighInKg: null, source: "derived" }) }), undefined);
    const bf = { bodyFatPct: 24, bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-09-01" };
    expect((await call(dBody({ trainingWeekdays: [1, 3] }, bf))).status).toBe(200);
    lastSettings({ bodyFatSource: "dexa", bodyFatMeasuredOn: "2026-09-01" });
    expect((await call(dBody({ trainingWeekdays: [1, 3] }, { ...bf, bodyFatSource: "guess" }))).status).toBe(400);
    const rate = (goalRateBpWeek: number) => dBody({ trainingWeekdays: [1, 3] }, { goal: "lose_fat", goalRateBpWeek });
    expect((await call(rate(-25))).status).toBe(200);
    lastSettings({ goalRateBpWeek: -25 });
    for (const [v, s] of [[20, 400], [-40, 400], [0, 200]] as const) expect((await call(rate(v))).status).toBe(s);
    writeTargetRevisionSet.mockClear();
    expect((await call(dBody({ operation: "ramp", source: "manual", latestWeighInKg: 59.25 }))).status).toBe(400);
    expect(writeTargetRevisionSet).not.toHaveBeenCalled();
  });
  it("POST writes a weigh-in over the target it names, and answers 409 with the one that is in force instead", async () => {
    const revision = sampleRevision({ id: REV_2, revision: 3 });
    writeTargetRevisionOver.mockReset().mockResolvedValueOnce({ revision }).mockResolvedValueOnce({ newer: revision }).mockResolvedValue({ revision });
    const weighIn = (expectedActiveId: unknown) => call(dBody({ requestId: REV_2, latestWeighInKg: 60, expectedActiveId }));
    const ok = await weighIn(REV_1);
    expect([ok.status, await ok.json()]).toEqual([200, expect.objectContaining({ revision })]);
    expect(writeTargetRevisionOver).toHaveBeenCalledWith({}, "u1", expect.objectContaining({ requestId: REV_2 }), REV_1, undefined);
    const changed = await weighIn(REV_1);
    expect([changed.status, await changed.json()]).toEqual([409, { error: "target_changed", revision }]);
    expect((await weighIn(null)).status).toBe(200);
    expect(writeTargetRevisionOver).toHaveBeenLastCalledWith({}, "u1", expect.anything(), null, undefined);
    expect((await call(dBody({ requestId: REV_2, latestWeighInKg: 60, expectedActiveId: null, predecessor: dBody({ requestId: REV_1 }) }))).status).toBe(200);
    expect(writeTargetRevisionOver).toHaveBeenLastCalledWith({}, "u1", expect.anything(), null, expect.objectContaining({ requestId: REV_1 }));
    expect((await weighIn("not-an-id")).status).toBe(400);
    expect(writeTargetRevisionSet).not.toHaveBeenCalled();
  });
  it("POST restores a prior revision and passes a first-write predecessor atomically", async () => {
    const rest = await call({ operation: "restore", revisionId: REV_1, effectiveFrom: "2026-09-20" });
    expect([rest.status, await rest.json()]).toEqual([200,
      expect.objectContaining({ revision: expect.objectContaining({ revision: 3 }) })]);
    expect(restoreTargetRevision).toHaveBeenCalledWith({}, "u1", REV_1, "2026-09-20");
    const pair = await call(dBody({ requestId: REV_2, latestWeighInKg: 60,
      predecessor: dBody({ requestId: REV_1, source: "manual" }) }));
    expect(pair.status).toBe(200);
    expect(writeTargetRevisionSet).toHaveBeenCalledOnce();
    expect(writeTargetRevisionSet).toHaveBeenCalledWith({}, "u1",
      expect.objectContaining({ operation: "derive", requestId: REV_2 }),
      expect.objectContaining({ operation: "derive", requestId: REV_1 }));
  });
});
