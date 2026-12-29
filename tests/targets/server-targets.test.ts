// Server target authority, manual authoring, pace holds (G1-G3), checked writer routing,
// SQLSTATE error mapping, and static check against legacy target writers.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adminFake } from "@/tests/helpers/admin-fake";

vi.mock("@/lib/server/admin", async () => (await import("@/tests/helpers/admin-fake")).adminModule);
import { HttpError } from "@/lib/server/auth";
import { decideProposal } from "@/lib/server/proposals";
import { mapTargetWriteError } from "@/lib/server/target-write-errors";
import { activeTargets, authorTargets as author, floorsFor, FloorViolationError, restoreTargetRevision,
  TargetBelowFloorError, today, writeDerivedTargets, writeDerivedTargetsIfActive, writeTargetRevisionOver as writeOver,
  writeTargetRevisionSet as writeSet } from "@/lib/server/targets";
import { AdultOnlyError, NO_HOLDS, SAFETY_CONDITION_TEXT } from "@/lib/profile/rate-eligibility";
import type { TargetProfile } from "@/lib/api-types";
import { gramsModeKcal, previewGrams, targetModeRequest } from "@/components/TargetModeSheet";
import type { GramTargets, MacroFloors } from "@/lib/targets/percent";
import { authProfile as PROFILE, baseProfile, completeSettings, fakeClient, sentRow, UID_A, WEEKDAYS } from "./_harness";

type Answers = { conditions?: readonly string[];
  profiles?: readonly { profile_id: string; source: string }[]; birthYear?: number | null; goal?: string };
type RpcAns = (name: string, args: Record<string, unknown>) => { data?: unknown; error?: unknown };

function cw(profile: TargetProfile | null, answers: Answers = {}, rpcAns?: RpcAns) {
  const rpc = vi.fn(async (n: string, args: Record<string, unknown>) =>
    ({ data: { ...PROFILE, id: "p2", rev: 2, ...(args.p_row as object) }, error: null, ...rpcAns?.(n, args) }));
  const one = (data: unknown) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) });
  const from = vi.fn((t: string) => t === "user_settings"
    ? one({ weight_kg: 60, birth_year: answers.birthYear ?? 1990, ...(answers.goal ? { goal: answers.goal } : {}) })
    : t === "constraint_profiles" ? one(answers.conditions ? { conditions: answers.conditions } : null)
      : t === "user_dietary_profiles" ? { select: () => ({ eq: async () => ({ data: answers.profiles ?? [], error: null }) }) }
        : { select: () => ({ eq: () => Object.assign(Promise.resolve({ data: [], error: null }), {
          eq: () => ({ maybeSingle: async () => ({ data: profile, error: null }) }),
          lte: () => ({ order: () => ({ order: () => ({ limit: () =>
            ({ maybeSingle: async () => ({ data: profile, error: null }) }) }) }) }),
        }) }) });
  const client = { from, rpc } as never;
  adminFake.client = client;
  return { client, rpc };
}
const gb = (over = {}) => ({ mode: "grams" as const, effectiveFrom: "2026-09-14",
  kcalTrain: 2200, kcalRest: 1750, grams: { proteinG: 135, fatG: 85, carbG: 200 }, ...over });
const DERIVE = { settings: completeSettings(), latestWeighInKg: 60, today: "2026-09-19",
  trainingWeekdays: WEEKDAYS, eligibility: NO_HOLDS };
const floorErr = { data: null, error: { code: "SF001", message: "below_floor",
  details: JSON.stringify({ floor: "kcal", dayType: "training", minimum: 1430 }) } };
afterEach(() => vi.restoreAllMocks());

describe("target authority and manual authoring", () => {
  it("uses UTC fallback date, requires revision, and reads effective targets/floors", async () => {
    expect(today(new Date("2026-09-13T01:00:00.000Z"))).toBe("2026-09-13");
    const emp = cw(null).client;
    await expect(activeTargets(emp, "u1")).resolves.toBeNull();
    await expect(floorsFor(emp, "u1")).rejects.toMatchObject({ status: 409, code: "targets_need_profile" });
    await expect(author(emp, "u1", gb())).rejects.toMatchObject({ status: 409, code: "targets_need_profile" });
    const full = cw(PROFILE).client;
    expect((await activeTargets(full, "u1"))?.resolved.training).toEqual({ kcal: 2200, protein: 135, carbs: 224, fat: 85 });
    await expect(floorsFor(full, "u1")).resolves.toEqual({ kcalMin: 1650, proteinGMin: 135, fatGMin: 50, carbGMin: 100 });
    const { client, rpc } = cw(null);
    await writeSet(client, "u1", { operation: "derive",
      input: { settings: completeSettings(), latestWeighInKg: 60, today: "2026-09-19", trainingWeekdays: WEEKDAYS } });
    expect(rpc).toHaveBeenCalledWith("write_target_revision_checked",
      expect.objectContaining({ p_user_id: "u1", p_row: expect.objectContaining({ formula_name: "profile-energy-v1" }) }));
  });
  it("keeps active rate without minima, clears invalid inherited rates, and checks sent rates/floors", async () => {
    const keep = cw({ ...PROFILE, goal_rate_bp_week: -50, kcal_min_source: "macro_minimum" }, { goal: "lose_fat" });
    await author(keep.client, "u1", gb());
    const sent = sentRow(keep.rpc);
    expect(sent.goal_rate_bp_week).toBe(-50);
    for (const k of ["kcal_min", "protein_g_min", "fat_g_min", "carb_g_min", "kcal_min_source"]) expect(sent).not.toHaveProperty(k);
    for (const a of [{ goal: "maintain" }, { goal: "gain_muscle" }, {}]) {
      const c = cw({ ...PROFILE, goal_rate_bp_week: -50 }, a);
      await author(c.client, "u1", gb());
      expect(sentRow(c.rpc).goal_rate_bp_week).toBe(0);
    }
    for (const [a, r] of [[{ goal: "maintain" }, -200], [{ goal: "gain_muscle" }, -50], [{}, -50]] as const) {
      const c = cw(PROFILE, a);
      await expect(author(c.client, "u1", gb({ goalRateBpWeek: r }))).rejects.toMatchObject({ status: 400, code: "rate_not_valid" });
      expect(c.rpc).not.toHaveBeenCalled();
    }
    for (const [goal, r] of [["lose_fat", -50], ["maintain", 0]] as const) {
      const c = cw(PROFILE, { goal });
      await author(c.client, "u1", gb({ goalRateBpWeek: r }));
      expect(sentRow(c.rpc).goal_rate_bp_week).toBe(r);
    }
    await expect(author(cw(PROFILE).client, "u1", { mode: "percent", effectiveFrom: "2026-09-14",
      kcalTrain: 2200, kcalRest: 1750, percent: { proteinPct: 20, fatPct: 30, carbPct: 50 } }))
      .rejects.toBeInstanceOf(FloorViolationError);
  });
});

describe("Targets sheet preview matches what the writer stores", () => {
  const LOW = { ...PROFILE, protein_g_min: 100 };
  const fOf = (p: TargetProfile): MacroFloors => ({ kcalMin: Number(p.kcal_min), proteinGMin: Number(p.protein_g_min),
    fatGMin: Number(p.fat_g_min), carbGMin: Number(p.carb_g_min) });
  const day = (kcal: number, g: GramTargets) => ({ kcal, protein: g.proteinG, carbs: g.carbG, fat: g.fatG });
  const [pct, noon] = [{ proteinPct: 30, fatPct: 30, carbPct: 40 }, new Date("2026-09-14T12:00:00.000Z")];
  it.each([
    [2400, 2000, { proteinG: 180, fatG: 80, carbG: 140 }], [3000, 1800, { proteinG: 225, fatG: 100, carbG: 0 }],
  ])("percent mode at %i / %i kcal", async (kcalTrain, kcalRest, rest) => {
    const { client, rpc } = cw(LOW);
    const pv = previewGrams(kcalTrain, kcalRest, pct, fOf(LOW));
    expect([pv.ok, pv.rest]).toEqual([true, rest]);
    const init = { kcalTrain, kcalRest, grams: { proteinG: 135, fatG: 85, carbG: 200 } };
    await author(client, "u1", targetModeRequest("percent", init, pct, init.grams, noon));
    expect({ t: sentRow(rpc).training_macros, r: sentRow(rpc).rest_macros })
      .toEqual({ t: day(kcalTrain, pv.training), r: day(kcalRest, pv.rest) });
  });
  it("refuses rest kcal under protein+fat and saves grams mode at displayed calories", async () => {
    const low = cw(LOW);
    expect(previewGrams(3000, 1700, pct, fOf(LOW))).toMatchObject({ ok: false, error: "rest_kcal_too_low" });
    await expect(author(low.client, "u1", { mode: "percent", effectiveFrom: "2026-09-14",
      kcalTrain: 3000, kcalRest: 1700, percent: pct })).rejects.toMatchObject({ status: 422, code: "invalid_macros" });
    expect(low.rpc).not.toHaveBeenCalled();
    const { client, rpc } = cw(PROFILE);
    const grams = { proteinG: 140, fatG: 70, carbG: 252 };
    const stepped = { ...grams, proteinG: 145, carbG: 257 };
    const shown = gramsModeKcal({ kcalTrain: 2198, kcalRest: 1802, grams }, stepped);
    await author(client, "u1", targetModeRequest("grams", { kcalTrain: 2198, kcalRest: 1802, grams }, pct, stepped, noon));
    expect({ t: sentRow(rpc).training_macros, r: sentRow(rpc).rest_macros })
      .toEqual({ t: day(shown.kcalTrain, stepped), r: day(shown.kcalRest, { ...stepped, carbG: 153 }) });
  });
});

describe("pace holds on every server write (onboarding v2 G1-G3)", () => {
  const lose = (over = {}) => completeSettings({ birthYear: 1990, weightKg: 80, activityLevel: "light",
    goal: "lose_fat", goalRateBpWeek: -50, trainingWeekdays: [1, 3], ...over });
  const drv = (settings: ReturnType<typeof lose>, d = "2026-10-08") =>
    ({ operation: "derive" as const, input: { settings, latestWeighInKg: null, today: d, trainingWeekdays: [1, 3] } });
  it.each([
    ["pregnant (tap)", { conditions: [SAFETY_CONDITION_TEXT.pregnant] }],
    ["breastfeeding (tap)", { conditions: [SAFETY_CONDITION_TEXT.breastfeeding] }],
    ["clinician-set diet (tap)", { conditions: [SAFETY_CONDITION_TEXT.clinicianDiet] }],
    ["eating disorder (free text)", { conditions: ["in recovery from anorexia"] }],
    ["kidney disease (free text)", { conditions: ["stage 3 kidney disease"] }],
    ["pregnancy profile", { profiles: [{ profile_id: "pregnancy", source: "user_stated" }] }],
    ["lactation profile", { profiles: [{ profile_id: "lactation", source: "user_stated" }] }],
    ["ED recovery profile", { profiles: [{ profile_id: "eating_disorder_recovery", source: "user_stated" }] }],
    ["clinician-directed profile", { profiles: [{ profile_id: "vegan", source: "clinician_directed_per_user" }] }],
  ] as const)("derives at a 0 pace for %s", async (_label, answers) => {
    const { client, rpc } = cw(null, answers as Answers);
    for (const goalRateBpWeek of [-25, -50, -75]) {
      await writeSet(client, "u1", drv(lose({ goalRateBpWeek })));
      expect(sentRow(rpc).goal_rate_bp_week).toBe(0);
    }
    const g = cw(null, answers as Answers);
    await writeSet(g.client, "u1", drv(lose({ goal: "gain_muscle", goalRateBpWeek: 25 })));
    expect(sentRow(g.rpc).goal_rate_bp_week).toBe(0);
  });
  it("keeps unheld pace, caps kidney protein, refuses minors, holds authored pace, fails closed on read error", async () => {
    const free = cw(null);
    await writeSet(free.client, "u1", drv(lose()));
    expect([sentRow(free.rpc).goal_rate_bp_week, (sentRow(free.rpc).training_macros as { protein: number }).protein])
      .toEqual([-50, 160]);
    const ckd = cw(null, { conditions: ["dialysis"] });
    await writeSet(ckd.client, "u1", drv(lose()));
    expect([sentRow(ckd.rpc).goal_rate_bp_week, (sentRow(ckd.rpc).training_macros as { protein: number }).protein]).toEqual([0, 64]);
    const m = cw(null);
    await expect(writeSet(m.client, "u1", drv(lose({ birthYear: 2009 })))).rejects.toBeInstanceOf(AdultOnlyError);
    expect(m.rpc).not.toHaveBeenCalled();
    await writeSet(m.client, "u1", drv(lose({ birthYear: 2008 })));
    expect(m.rpc).toHaveBeenCalledTimes(1);
    const pm = cw(null, { profiles: [{ profile_id: "minor_under_18", source: "user_stated" }] });
    await expect(writeSet(pm.client, "u1", drv(lose()))).rejects.toBeInstanceOf(AdultOnlyError);
    const ph = cw({ ...PROFILE, goal_rate_bp_week: -50 }, { conditions: [SAFETY_CONDITION_TEXT.pregnant] });
    await author(ph.client, "u1", gb({ goalRateBpWeek: -75 }));
    const pMin = cw(PROFILE, { birthYear: 2010 });
    await expect(author(pMin.client, "u1", gb())).rejects.toBeInstanceOf(AdultOnlyError);
    expect([m.rpc.mock.calls.length, pm.rpc.mock.calls.length, sentRow(ph.rpc).goal_rate_bp_week, pMin.rpc.mock.calls.length])
      .toEqual([1, 0, 0, 0]);
    const { client, rpc } = cw(null);
    const failing = { ...(client as object), from: (t: string) => t === "constraint_profiles"
      ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "down" } }) }) }) }
      : (client as unknown as { from: (t: string) => unknown }).from(t), rpc } as never;
    await expect(writeSet(failing, "u1", drv(lose()))).rejects.toMatchObject({ status: 503, code: "eligibility_unavailable" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("a weigh-in writes over the target it was made on", () => {
  const over = (targets: TargetProfile[], expected: string | null, settings = completeSettings()) => {
    const fake = fakeClient(null, targets);
    return writeOver(fake.client, UID_A, { operation: "derive", input: { ...DERIVE, settings }, requestId: "r1" }, expected)
      .then((answer) => ({ answer, writes: fake.writes }));
  };
  it("writes with its request id, and writes nothing over another target of that day", async () => {
    const own = await over([baseProfile({ id: "t1", rev: 1 })], "t1");
    expect([own.answer.newer, own.writes]).toEqual([undefined, [expect.objectContaining({ request_id: "r1", target_source: "derived", input_weight_kg: 60 })]]);
    const other = await over([baseProfile({ id: "t1", rev: 1 }), baseProfile({ id: "t2", rev: 2, pin_protein_g: 130 })], "t1");
    expect([other.answer.newer, other.writes]).toEqual([expect.objectContaining({ id: "t2", pins: expect.objectContaining({ proteinG: 130 }) }), []]);
    expect((await over([baseProfile({ id: "t2" })], null)).answer.newer).toMatchObject({ id: "t2" });
    expect((await over([], null)).writes).toHaveLength(1);
  });
  it.each([
    ["an approved target", { target_source: "proposal" as const, formula_name: "adaptive-tdee-v1" }],
    ["a training-day calorie pin", { target_source: "manual" as const, pin_training_kcal: 2300 }],
    ["own grams", { target_source: "manual" as const, formula_name: "manual-macro-v1" }],
    ["a formula that is not the app's", { formula_name: "adaptive-tdee-v1" }],
  ])("writes nothing over %s, also when the weigh-in was made on it", async (_name, own) => {
    const kept = await over([baseProfile({ id: "t1", rev: 1, ...own })], "t1");
    expect([kept.answer.newer?.id, kept.writes]).toEqual(["t1", []]);
  });
  it.each(["manual", "proposal"] as const)("writes nothing over a %s row that cannot be read", async (source) => {
    const row = baseProfile({ id: "t1", rev: 1, target_source: source, formula_name: "manual-macro-v1", input_weight_kg: null, input_weight_source: null });
    for (const expected of ["t1", null]) {
      const fake = fakeClient(null, [row]);
      await expect(writeOver(fake.client, UID_A, { operation: "derive", input: DERIVE, requestId: "r1" }, expected))
        .rejects.toMatchObject({ status: 409, code: "own_target" });
      expect(fake.writes).toEqual([]);
    }
  });
  it("writes nothing over an own target that cannot be read and was saved during the weigh-in", async () => {
    const fake = fakeClient(null, [baseProfile({ id: "t1", rev: 1 })]);
    fake.beforeWrite = () => {
      if (fake.targets.length === 1) fake.targets.push(baseProfile({ id: "t2", rev: 2, target_source: "manual", formula_name: "manual-macro-v1", input_weight_kg: null, input_weight_source: null }));
    };
    await expect(writeOver(fake.client, UID_A, { operation: "derive", input: DERIVE, requestId: "r1" }, "t1"))
      .rejects.toMatchObject({ status: 409, code: "own_target" });
    expect(fake.writes).toEqual([]);
  });
  it("still writes its own day when only a later day has another target", async () => {
    const later = await over([baseProfile({ id: "t1", rev: 1 }), baseProfile({ id: "t2", rev: 2, effective_from: "2026-09-20" })], "t1");
    expect([later.answer.newer, later.writes]).toEqual([undefined, [expect.objectContaining({ request_id: "r1" })]]);
  });
  it("a first weigh-in with the target before it writes both, and nothing when another phone has set a target", async () => {
    const before = { operation: "derive" as const, input: { ...DERIVE, latestWeighInKg: null }, requestId: "r0" };
    const first = { operation: "derive" as const, input: DERIVE, requestId: "r1" };
    const none = cw(null, {}, () => ({ data: { predecessor: baseProfile({ id: "p1" }), revision: baseProfile({ id: "p2" }) } }));
    await expect(writeOver(none.client, "u1", first, null, before)).resolves.toMatchObject({ predecessor: { id: "p1" }, revision: { id: "p2" } });
    expect(none.rpc.mock.calls).toEqual([["write_target_revision_over_checked", expect.objectContaining({
      p_expected_id: null, p_row: expect.objectContaining({ request_id: "r1" }), p_predecessor: expect.objectContaining({ request_id: "r0" }) })]]);
    const other = cw(baseProfile({ id: "t2" }));
    await expect(writeOver(other.client, "u1", first, null, before)).resolves.toEqual({ newer: expect.objectContaining({ id: "t2" }) });
    expect(other.rpc).not.toHaveBeenCalled();
  });
  describe("another phone writes between the check and the write (ACC-15)", () => {
    const before = { operation: "derive" as const, input: { ...DERIVE, latestWeighInKg: null }, requestId: "r0" };
    const first = { operation: "derive" as const, input: DERIVE, requestId: "r1" };
    const theirs = baseProfile({ id: "t9", rev: 9, pin_protein_g: 130 });
    const later = baseProfile({ id: "t3", rev: 3, effective_from: "2026-09-20" });
    const unreadable = baseProfile({ id: "t1", rev: 1, input_weight_kg: null, input_weight_source: null });
    const raced = (targets: TargetProfile[], arriving: TargetProfile) => {
      const fake = fakeClient(null, [...targets]);
      fake.beforeWrite = (attempt) => { if (attempt === 1) fake.targets.push(arriving); };
      return fake;
    };
    it.each([
      ["a first weigh-in with the target before it", [], null, before],
      ["a pair over a target that cannot be read", [unreadable], "t1", before],
      ["a first target with only a later one there", [later], null, undefined],
      ["a write under a later target", [baseProfile({ id: "t1", rev: 1 }), later], "t1", before],
    ])("%s writes nothing over it", async (_name, targets, expected, predecessor) => {
      const fake = raced(targets, theirs);
      await expect(writeOver(fake.client, UID_A, first, expected, predecessor))
        .resolves.toEqual({ newer: expect.objectContaining({ id: "t9" }) });
      expect(fake.writes).toEqual([]);
    });
    it("keeps the person's own target that arrives in between", async () => {
      const fake = raced([], baseProfile({ id: "t9", rev: 9, target_source: "manual" }));
      await expect(writeOver(fake.client, UID_A, first, null, before))
        .resolves.toEqual({ newer: expect.objectContaining({ id: "t9", source: "manual" }) });
      expect(fake.writes).toEqual([]);
    });
    it("refuses over an own target that arrives in a form that cannot be read", async () => {
      const fake = raced([], { ...unreadable, id: "t9", target_source: "proposal" });
      await expect(writeOver(fake.client, UID_A, first, null, before)).rejects.toMatchObject({ status: 409, code: "own_target" });
      expect(fake.writes).toEqual([]);
    });
    it("still writes both halves over a row that cannot be read and arrives in between", async () => {
      const fake = raced([], unreadable);
      await expect(writeOver(fake.client, UID_A, first, null, before))
        .resolves.toMatchObject({ predecessor: { id: "tp" }, revision: { source: "derived" } });
      expect(fake.writes).toHaveLength(1);
    });
    it("keeps a target approved before rows carried a source", async () => {
      const legacy = { ...unreadable, target_source: null, authored_by: "engine_proposal" as const };
      const fake = fakeClient(null, [legacy]);
      await expect(writeOver(fake.client, UID_A, first, "t1", before)).rejects.toMatchObject({ status: 409, code: "own_target" });
      expect(fake.writes).toEqual([]);
    });
    it("matches the expected id whatever its letter case, as the database does", async () => {
      const fake = fakeClient(null, [baseProfile({ id: "3f1b1a2c-0000-4000-8000-0000000000a1", rev: 1 })]);
      await expect(writeOver(fake.client, UID_A, first, "3F1B1A2C-0000-4000-8000-0000000000A1"))
        .resolves.toMatchObject({ revision: { source: "derived" } });
      expect(fake.writes).toHaveLength(1);
    });
    it("gives up with a retryable answer when the target never stops changing", async () => {
      const fake = fakeClient(null, []);
      fake.beforeWrite = (n) => { fake.targets.push({ ...unreadable, id: `u${n}`, rev: 10 + n }); };
      await expect(writeOver(fake.client, UID_A, first, null, before)).rejects.toMatchObject({ status: 503 });
      expect(fake.writes).toEqual([]);
    });
  });
  it("sends whole calories for a protein goal with a decimal", async () => {
    const { writes: [row] } = await over([baseProfile({ id: "t1" })], "t1", completeSettings({ proteinG: 130.1 }));
    const [training, rest] = [row.training_macros, row.rest_macros] as { kcal: number; protein: number }[];
    expect([row.pin_protein_g, training.protein, Number.isInteger(training.kcal), Number.isInteger(rest.kcal)]).toEqual([130.1, 130.1, true, true]);
  });
});

describe("checked writer routing, error mapping, and legacy-writer guard (W060)", () => {
  it("routes derive, pair Undo, if-active, authored, restore, and approval through checked RPCs", async () => {
    const drv = cw(PROFILE, {}, () => floorErr);
    await expect(writeDerivedTargets(drv.client, "u1", DERIVE)).rejects.toBeInstanceOf(TargetBelowFloorError);
    expect([drv.rpc.mock.calls.length, drv.rpc.mock.calls[0][0], sentRow(drv.rpc).floor_profile]).toEqual([
      1, "write_target_revision_checked", { sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 60, goal: "recomp" }]);
    const pair = cw(PROFILE, {}, () => ({ data: null, error: { code: "SF002", message: "profile_required" } }));
    const [aa, bb] = ["00000000-0000-4000-8000-0000000000aa", "00000000-0000-4000-8000-0000000000bb"];
    await expect(writeSet(pair.client, "u1", { operation: "derive", input: DERIVE, requestId: aa },
      { operation: "derive", input: { ...DERIVE, today: "2026-09-18" }, requestId: bb }))
      .rejects.toMatchObject({ status: 409, code: "profile_required" });
    const [name, args] = pair.rpc.mock.calls[0] as [string, Record<string, Record<string, unknown>>];
    expect([pair.rpc.mock.calls.length, name, args.p_row.request_id, args.p_predecessor.request_id])
      .toEqual([1, "write_target_revision_checked", aa, bb]);
    const cond = cw(PROFILE, {}, () => ({ data: { conflict: true, active_id: "p1" }, error: null }));
    await expect(writeDerivedTargetsIfActive(cond.client, "u1", DERIVE, "p0", 7)).resolves.toBeNull();
    expect(cond.rpc).toHaveBeenCalledWith("write_target_revision_if_active_checked",
      expect.objectContaining({ p_expected_id: "p0", p_expected_settings_rev: 7 }));
    cond.rpc.mockResolvedValueOnce(floorErr);
    await expect(writeDerivedTargetsIfActive(cond.client, "u1", DERIVE, "p1", 7)).rejects.toBeInstanceOf(TargetBelowFloorError);
    const low = cw(PROFILE, {}, () => floorErr);
    await expect(author(low.client, "u1", gb({ kcalTrain: 1100, kcalRest: 1000,
      grams: { proteinG: 100, fatG: 40, carbG: 100 } }))).rejects.toBeInstanceOf(TargetBelowFloorError);
    expect(sentRow(low.rpc)).toMatchObject({ pin_training_kcal: 1100, pin_rest_kcal: 1000, pin_protein_g: 100,
      training_macros: { kcal: 1100, protein: 100, fat: 40 }, rest_macros: { kcal: 1000, protein: 100, fat: 40 } });
    const neg = cw(PROFILE);
    await expect(author(neg.client, "u1", gb({ kcalRest: 900 }))).rejects.toMatchObject({ status: 422, code: "invalid_macros",
      message: "Rest-day calories are too low for this protein and fat. Raise them or lower protein or fat." });
    expect(neg.rpc).not.toHaveBeenCalled();
    const ok = cw(PROFILE);
    await author(ok.client, "u1", gb({ grams: { proteinG: 135, fatG: 85, carbG: 224 } }));
    expect(sentRow(ok.rpc)).toMatchObject({ training_macros: { kcal: 2200, protein: 135, carbs: 224, fat: 85 },
      rest_macros: { kcal: 1750, protein: 135, carbs: 111, fat: 85 } });
    const ref = cw(PROFILE, {}, () => floorErr);
    await expect(restoreTargetRevision(ref.client, "u1", "p1", "2026-09-20")).rejects.toThrow();
    expect(ref.rpc).not.toHaveBeenCalledWith("write_target_revision", expect.anything());
    await expect(decideProposal(ref.client, "u1", "pr1", { decision: "approve", expectedStatus: "pending" }))
      .rejects.toBeInstanceOf(TargetBelowFloorError);
    expect(ref.rpc).toHaveBeenCalledWith("approve_target_proposal", { p_user_id: "u1", p_proposal_id: "pr1" });
  });
  it("maps SF001/SF002/SF004, turns malformed payloads into logged 500, and returns unknown errors unchanged", () => {
    for (const [code, details, expected] of [
      ["SF001", { floor: "kcal", dayType: "training", minimum: 1430 }, { status: 422, code: "below_floor", floor: "kcal",
        dayType: "training", minimum: 1430, message: "That is below your minimum of 1430 kcal a day. Choose 1430 or more." }],
      ["SF001", { floor: "fat", dayType: "rest", minimum: 50 },
        { message: "That leaves less than 50 g of fat a day. Choose a higher amount." }],
      ["SF001", { floor: "protein", dayType: "rest", minimum: 145 },
        { message: "That is less than your minimum of 145 g of protein a day. Choose 145 g or more." }],
      ["SF002", null, { status: 409, code: "profile_required", message: "Finish your profile first." }],
      ["SF004", { reason: "kcal_mismatch", dayType: "training", kcal: 2000, macroKcal: 2120 }, { status: 422,
        code: "kcal_mismatch", message: "Your calories and macros don't add up: they make 2120 kcal. Change one of them." }],
      ["SF004", { reason: "negative_macro", dayType: "rest" }, { status: 422, code: "invalid_macros",
        message: "Rest-day calories are too low for this protein and fat. Raise them or lower protein or fat." }],
    ] as const) {
      const e = mapTargetWriteError({ code, message: "x", details: details === null ? null : JSON.stringify(details) });
      if (code === "SF001") expect(e).toBeInstanceOf(TargetBelowFloorError);
      expect(e).toMatchObject(expected);
    }
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [code, details] of [["SF001", "{oops"], ["SF001", JSON.stringify({ floor: "kcal", dayType: "rest" })],
      ["SF001", JSON.stringify({ floor: "carbs", dayType: "rest", minimum: 100 })], ["SF001", null],
      ["SF004", JSON.stringify({ reason: "kcal_mismatch" })]] as const) {
      const e = mapTargetWriteError({ code, message: "x", details });
      expect([e instanceof HttpError, e instanceof TargetBelowFloorError]).toEqual([true, false]);
      expect(e).toMatchObject({ status: 500 });
    }
    expect(log).toHaveBeenCalledTimes(5);
    const [other, plain] = [{ code: "22023", message: "target_macros_required" }, new Error("boom")];
    expect([mapTargetWriteError(other), mapTargetWriteError(plain)]).toEqual([other, plain]);
  });
  it("ensures only target-writes.ts calls checked target writers or proposal approval", () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) {
      const f = path.join(d, n);
      if (statSync(f).isDirectory()) walk(f); else if (/\.(ts|tsx)$/.test(n)) files.push(f);
    } };
    for (const root of ["app", "lib", "components"]) walk(path.join(process.cwd(), root));
    const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(files.filter((f) => /["'`](write_target_revision|write_target_revision_if_active|write_target_revision_pair)["'`]/
      .test(code(f)))).toEqual([]);
    expect(files.filter((f) => /["'`](write_target_revision\w*|approve_target_proposal)["'`]/.test(code(f)))
      .map((f) => path.relative(process.cwd(), f))).toEqual(["lib/server/target-writes.ts"]);
  });
});
