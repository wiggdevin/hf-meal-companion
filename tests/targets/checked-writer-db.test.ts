// W060 / Phase 12: write_target_revision_checked, account_floor, account_body_mass_kg and proposal approval.
import "../tenancy/local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { anonClient, createTestUsers, HAS_BRANCH, HAS_DB, resetUser, runSql } from "../helpers/supabase";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { macroMinimumKcal, proteinBasisKg } from "@/lib/profile/rate-goal";
import { TargetBelowFloorError } from "@/lib/server/target-write-errors";
import { writeDerivedTargets } from "@/lib/server/targets";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { proposalBase, seedRevision } from "@/tests/helpers/proposal-base";
import { AT_MINIMUM, both, checkFloor, dbDay, dbRow, dbRows, errorDetails, seedDbProfile, type DbDay } from "./_db-harness";

const run = HAS_BRANCH ? describe : describe.skip;
const uuid = () => crypto.randomUUID();
const tr = (p: number, c: number, f: number) => ({ training: dbDay(p, c, f), rest: AT_MINIMUM.rest });
const rs = (p: number, c: number, f: number) => ({ training: AT_MINIMUM.training, rest: dbDay(p, c, f) });
const fSql = (uid: string, w: number) =>
  runSql(`select protein_g_min, fat_g_min, kcal_min from account_floor('${uid}', ${w})`).split("|").map(Number);
const PERSONAS: { goal: Settings["goal"]; height: number; weight: number }[] = [
  { goal: "recomp", height: 170.2, weight: 72.575 }, { goal: "lose_fat", height: 160, weight: 95 },
  { goal: "lose_fat", height: 190, weight: 140 }, { goal: "gain_muscle", height: 175, weight: 68.25 },
  { goal: "maintain", height: 152.4, weight: 49.9 }, { goal: "recomp", height: 183, weight: 70.25 },
  { goal: "maintain", height: 168.5, weight: 105.5 }, { goal: "gain_muscle", height: 201, weight: 120 },
];

run("write_target_revision_checked (database)", () => {
  let [client, admin]: SupabaseClient[] = [];
  let userId = "";
  const chk = (p_row: Record<string, unknown>, p_predecessor: Record<string, unknown> | null = null) =>
    admin.rpc("write_target_revision_checked", { p_user_id: userId, p_row, ...(p_predecessor ? { p_predecessor } : {}) });
  const rows = () => dbRows(client, userId);
  const noRows = async () => expect(await rows()).toHaveLength(0);
  const seed = (over: Record<string, unknown> = {}) => seedDbProfile(admin, userId, over);
  const code = async (p: Record<string, unknown>, pred: Record<string, unknown> | null = null) => (await chk(p, pred)).error?.code;
  const seedHold = (t: string, r: Record<string, unknown>) => admin.from(t).upsert(r);
  const src = (user: string, kind: string) => admin.from("health_sources").select("id")
    .eq("user_id", user).eq("kind", kind).is("revoked_at", null).maybeSingle();
  const sample = async (kind: "manual" | "oura", value: number, unit: string, start: string) => {
    const sid = ((await src(userId, kind)).data as { id: string } | null)?.id ?? (await admin.from("health_sources")
      .insert({ user_id: userId, kind, device_label: kind }).select("id").single()).data?.id as string;
    const at = new Date(start);
    const ins = await admin.from("health_samples").insert({ user_id: userId, source_id: sid, type: "body_mass", value, unit,
      vendor_sample_id: `${kind}-${start}-${value}`, start_time: at.toISOString(),
      end_time: new Date(at.getTime() + 1000).toISOString(), tz: "America/Denver" }).select("id").single();
    expect(ins.error).toBeNull();
    return (ins.data as { id: string }).id;
  };
  const kg = async (d: string | null) => {
    const r = await admin.rpc("account_body_mass_kg", { p_user_id: userId, ...(d ? { p_effective_date: d } : {}) });
    expect(r.error).toBeNull();
    return (r.data as { kg: number | null; sample_id: string | null }[])[0];
  };
  const wipe = async () => {
    for (const t of ["health_samples", "health_sources", "constraint_profiles"]) await admin.from(t).delete().eq("user_id", userId);
    await resetUser(userId);
  };
  beforeAll(async () => { const u = await createTestUsers(); [client, admin, userId] = [u.a.client, u.admin, u.a.userId];
    await wipe(); });
  beforeEach(async () => { await wipe(); await seed(); });
  afterAll(async () => { if (userId) await wipe(); });

  it("refuses kcal below the minimum, names the floor, writes nothing", async () => {
    checkFloor(await chk(dbRow({}, tr(145, 90, 50))), { floor: "kcal", dayType: "training", minimum: 1430 });
    await noRows();
  });
  it("refuses fat below 50 g and protein below the minimum, first failing value only", async () => {
    checkFloor(await chk(dbRow({}, rs(145, 200, 40))), { floor: "fat", dayType: "rest", minimum: 50 });
    checkFloor(await chk(dbRow({}, tr(120, 200, 60))), { floor: "protein", dayType: "training", minimum: 145 });
    await noRows();
  });
  it("saves at the minima and stores the computed three, ignoring the caller's", async () => {
    expect(await chk(dbRow({ kcal_min: 1200, protein_g_min: 10, fat_g_min: 1, kcal_min_source: "legacy_default" })))
      .toMatchObject({ error: null, data: { kcal_min: 1430, protein_g_min: 145, fat_g_min: 50, carb_g_min: 100,
        kcal_min_source: "macro_minimum", kcal_train: 1430 } });
    expect(await rows()).toHaveLength(1);
  });
  it("refuses a pin below the minimum even when the resolved day sits above it", async () => {
    checkFloor(await chk(dbRow({ pin_training_kcal: 1300 }, both(145, 150, 50))),
      { floor: "kcal", dayType: "training", minimum: 1430 });
    checkFloor(await chk(dbRow({ pin_rest_kcal: 1300 })), { floor: "kcal", dayType: "rest", minimum: 1430 });
    checkFloor(await chk(dbRow({ pin_protein_g: 100 })), { floor: "protein", dayType: "training", minimum: 145 });
    await noRows();
  });
  it("takes standard protein (0.8 g/kg) under a kidney hold", async () => {
    expect(await code(dbRow({}, both(60, 100, 50)))).toBe("SF001");
    expect((await seedHold("constraint_profiles", { user_id: userId, conditions: ["Chronic kidney disease"] })).error).toBeNull();
    expect(await chk(dbRow({}, both(60, 100, 50)))).toMatchObject({ error: null, data: { protein_g_min: 58, kcal_min: 1082 } });
  });
  it("takes standard protein for the ckd dietary profile too", async () => {
    expect((await admin.from("user_dietary_profiles").insert({ user_id: userId, profile_id: "ckd",
      source: "user_stated", confirmed_at: "2026-10-01T00:00:00Z" })).error).toBeNull();
    expect((await chk(dbRow({}, both(60, 100, 50)))).error).toBeNull();
  });
  it.each([
    ["kcal mismatch > 9 kcal", { training: { kcal: 2000, protein: 150, carbs: 200, fat: 80 }, rest: AT_MINIMUM.rest },
      { reason: "kcal_mismatch", dayType: "training", kcal: 2000, macroKcal: 2120 }],
    ["negative macro", { training: AT_MINIMUM.training, rest: { kcal: 1500, protein: 200, carbs: -50, fat: 100 } },
      { reason: "negative_macro", dayType: "rest" }],
  ])("refuses %s with SF004", async (_label, days, details) => {
    const out = await chk(dbRow({}, days));
    expect([out.error?.code, errorDetails(out.error)]).toEqual(["SF004", expect.objectContaining(details)]);
    await noRows();
  });
  it("stores a row within 9 kcal as sent", async () => {
    const out = await chk(dbRow({}, { training: { kcal: 1438, protein: 145, carbs: 100, fat: 50 }, rest: AT_MINIMUM.rest }));
    expect([out.error, out.data]).toEqual([null, expect.objectContaining({ kcal_train: 1438 })]);
  });
  it("refuses a day with a missing macro or non-object day (NULL passes no check)", async () => {
    const m = await chk(dbRow({}, { training: AT_MINIMUM.training, rest: { kcal: 2000 } as unknown as DbDay }));
    expect([m.error?.code, errorDetails(m.error)]).toEqual(["SF004", expect.objectContaining({
      reason: "invalid_macros", dayType: "rest" })]);
    expect(await code(dbRow({}, { training: 5 as unknown as DbDay, rest: AT_MINIMUM.rest }))).toBe("SF004");
    await noRows();
  });
  it.each([
    ["no stored profile", () => resetUser(userId)],
    ["stored profile missing height_cm", () => seed({ height_cm: null })],
  ])("raises SF002 when %s", async (_label, setup) => {
    await setup();
    expect(await code(dbRow())).toBe("SF002");
    await noRows();
  });
  it("judges height and goal on floor_profile over the stored ones", async () => {
    const floor_profile = { sex: "female", birth_year: 1968, height_cm: 170.2, weight_kg: 72.575, goal: "recomp" };
    await resetUser(userId);
    const out = await chk(dbRow({ floor_profile }));
    expect([out.error, out.data]).toEqual([null, expect.objectContaining({ protein_g_min: 145, kcal_min: 1430 })]);
    await resetUser(userId);
    await seed({ height_cm: 200, weight_kg: 100, goal: "maintain" });
    expect((await chk(dbRow({ floor_profile }))).error).toBeNull();
    expect(errorDetails((await chk(dbRow())).error)).toEqual({ floor: "kcal", dayType: "training", minimum: 1570 });
  });
  const copy = (over: Record<string, unknown> = {}) => dbRow({ floor_exempt: "pace_cleared_copy", goal_rate_bp_week: 0,
    kcal_min: 1650, protein_g_min: 150, fat_g_min: 50, carb_g_min: 100, kcal_min_source: "legacy_default", ...over },
  both(120, 150, 40));
  it("writes pace-cleared copy below floors and without derivable profile, keeping minima", async () => {
    await seed({ height_cm: null });
    expect((await chk(copy()))).toMatchObject({ error: null, data: {
      protein_g: 120, kcal_min: 1650, protein_g_min: 150, kcal_min_source: "legacy_default" } });
  });
  it("judges pace-cleared copy normally without flag or with pace", async () => {
    expect([await code(copy({ floor_exempt: undefined })), await code(copy({ goal_rate_bp_week: -50 }))])
      .toEqual(["SF001", "SF001"]);
    await noRows();
  });
  it("pace-cleared copy still refuses macros that do not add up", async () => {
    expect((await chk(copy(), null)).error).toBeNull();
    expect(await code(dbRow({ floor_exempt: "pace_cleared_copy", goal_rate_bp_week: 0 },
      { training: { kcal: 3000, protein: 120, carbs: 150, fat: 40 }, rest: AT_MINIMUM.rest }))).toBe("SF004");
  });
  it("returns stored revision for repeated request_id even when profile is gone", async () => {
    const request_id = uuid();
    const first = await chk(dbRow({ request_id }));
    expect(first.error).toBeNull();
    expect((await admin.from("user_settings").delete().eq("user_id", userId)).error).toBeNull();
    const replay = await chk(dbRow({ request_id }));
    expect([replay.error, (replay.data as { id: string }).id]).toEqual([null, (first.data as { id: string }).id]);
    expect(await rows()).toHaveLength(1);
  });
  it("pair write checks p_row only and stores low predecessor in pair shape", async () => {
    const out = await chk(dbRow({ request_id: uuid() }),
      dbRow({ effective_from: "2026-10-02", request_id: uuid() }, both(100, 60, 30)));
    expect(out).toMatchObject({ error: null, data: { predecessor: { kcal_train: 910, rev: 1 },
      revision: { kcal_train: 1430, rev: 2 } } });
  });
  it.each([
    ["row below floor", tr(145, 80, 50), "2026-10-02", AT_MINIMUM, "SF001"],
    ["predecessor dated after revision", AT_MINIMUM, "2026-10-04", both(100, 60, 30), "22023"],
  ])("pair write refuses %s and writes neither half", async (_label, rowDays, predDate, predDays, expected) => {
    expect(await code(dbRow({ request_id: uuid() }, rowDays),
      dbRow({ effective_from: predDate, request_id: uuid() }, predDays))).toBe(expected);
    await noRows();
  });
  it("pair write refuses predecessor reusing revision request_id (initial and replay)", async () => {
    const rr = uuid();
    expect(await code(dbRow({ request_id: rr }), dbRow({ effective_from: "2026-10-02", request_id: rr }, both(100, 60, 30))))
      .toBe("22023");
    await noRows();
    expect((await chk(dbRow({ request_id: rr }))).error).toBeNull();
    expect(await code(dbRow({ request_id: rr }), dbRow({ request_id: rr }))).toBe("22023");
  });
  it("pair replay never inserts a predecessor, even an unseen or unchecked one", async () => {
    const rr = uuid();
    const first = await chk(dbRow({ request_id: rr }), dbRow({ effective_from: "2026-10-02", request_id: uuid() }));
    const replay = await chk(dbRow({ request_id: rr }), dbRow({ effective_from: "2026-10-03" }, both(0, 0, 0)));
    expect([first.error, replay.error, replay.data, (await rows()).length]).toEqual([null, null, first.data, 2]);
  });
  it("replays both halves of a pair", async () => {
    const [pr, rr] = [uuid(), uuid()];
    const first = await chk(dbRow({ request_id: rr }), dbRow({ effective_from: "2026-10-02", request_id: pr }));
    const replay = await chk(dbRow({ request_id: rr }), dbRow({ effective_from: "2026-10-02", request_id: pr }));
    expect([replay.data, (await rows()).length]).toEqual([first.data, 2]);
  });
  const ifA = (p_row: Record<string, unknown>, p_expected_id: string | null) =>
    admin.rpc("write_target_revision_if_active_checked", { p_user_id: userId, p_row, p_expected_id });
  it("if-active writes when expected, conflicts when stale, refuses below floor", async () => {
    const first = await ifA(dbRow({ effective_from: "2026-09-22" }), null);
    expect(first.error).toBeNull();
    const id = (first.data as { id: string }).id;
    expect((await ifA(dbRow({ effective_from: "2026-10-03" }), null)).data).toEqual({ conflict: true, active_id: id });
    expect((await ifA(dbRow({ effective_from: "2026-10-03" }, tr(145, 80, 50)), id)).error?.code).toBe("SF001");
    expect((await rows()).length).toBe(1);
    expect(await ifA(dbRow({ effective_from: "2026-10-03" }), id))
      .toMatchObject({ error: null, data: { kcal_min_source: "macro_minimum", rev: 2 } });
  });
  it("body mass falls back to profile weight with null sample id", async () => {
    expect(await kg("2026-10-03")).toEqual({ kg: 72.575, sample_id: null });
  });
  it("body mass converts lb, ignores future samples, latest date wins", async () => {
    await sample("manual", 160, "lb", "2026-10-01T15:00:00Z");
    await sample("manual", 100, "kg", "2026-10-09T15:00:00Z");
    const out = await kg("2026-10-03");
    expect(out.kg).toBeCloseTo(72.575, 3);
    expect([out.sample_id !== null, (await kg("2026-10-09")).kg]).toEqual([true, 100]);
  });
  it("device sample beats manual on same local day; last of day wins", async () => {
    await sample("manual", 80, "kg", "2026-10-02T20:00:00Z");
    await sample("oura", 71, "kg", "2026-10-02T14:00:00Z");
    await sample("oura", 70.5, "kg", "2026-10-02T16:00:00Z");
    expect((await kg("2026-10-03")).kg).toBe(70.5);
  });
  it("body mass with null date uses account local today", async () => {
    await sample("manual", 66, "kg", "2026-01-01T15:00:00Z");
    expect((await kg(null)).kg).toBe(66);
  });
  it("checked writer takes floor from latest weigh-in, not profile weight", async () => {
    await sample("manual", 100, "kg", "2026-10-02T15:00:00Z");
    expect(errorDetails((await chk(dbRow())).error)).toEqual({ floor: "kcal", dayType: "training", minimum: 1546 });
  });
  const setKidney = async (k: boolean) => {
    await admin.from("constraint_profiles").delete().eq("user_id", userId);
    if (k) await seedHold("constraint_profiles", { user_id: userId, conditions: ["kidney"] });
  };
  it.skipIf(!HAS_DB).each([false, true])("matches deriveTargetRevision floors (kidney=%s)", async (kidney) => {
    await setKidney(kidney);
    for (const p of PERSONAS) {
      await seed({ height_cm: p.height, goal: p.goal, weight_kg: p.weight });
      const settings = { ...defaultSettings(), sex: "female", birthYear: 1980, heightCm: p.height, weightKg: p.weight,
        activityLevel: "moderate", goal: p.goal, goalRateBpWeek: 0 } as unknown as Settings;
      const ts = deriveTargetRevision({ settings, latestWeighInKg: null, today: "2026-10-03",
        trainingWeekdays: [1, 3, 4, 5], eligibility: { holds: kidney ? ["kidney"] : [], minor: false } }).floors;
      expect(fSql(userId, p.weight), JSON.stringify(p)).toEqual([ts.proteinGMin, ts.fatGMin, ts.kcalMin]);
      expect(ts.kcalMin).toBe(macroMinimumKcal({ proteinGMin: ts.proteinGMin, fatGMin: 50, carbGMin: 100 }));
      if (!kidney && p.goal !== "lose_fat" && p.goal !== "recomp") {
        expect(ts.proteinGMin).toBe(Math.round(proteinBasisKg(p.weight, p.height) * 1.8));
      }
    }
  });
  it.skipIf(!HAS_DB).each([false, true])("writes each derived set (kidney=%s)", async (kidney) => {
    await setKidney(kidney);
    for (const p of [PERSONAS[0], PERSONAS[1], PERSONAS[3], PERSONAS[4]]) {
      await seed({ height_cm: p.height, goal: p.goal, weight_kg: p.weight });
      for (const { name, pins, refused } of [
        { name: "no pins", pins: {} }, { name: "high pins", pins: { trainingKcal: 2900, restKcal: 2300, proteinG: 170 } },
        { name: "pins under the floors", pins: { trainingKcal: 1200, restKcal: 1100, proteinG: 60 }, refused: true },
      ] as { name: string; pins: Partial<Settings>; refused?: true }[]) {
        await admin.from("target_profiles").delete().eq("user_id", userId);
        const settings = { ...defaultSettings(), sex: "female", birthYear: 1968, heightCm: p.height, weightKg: p.weight,
          activityLevel: "moderate", goal: p.goal, goalRateBpWeek: 0,
          ...(refused && kidney ? { trainingKcal: 800, restKcal: 800, proteinG: 30 } : pins) } as Settings;
        const out = await writeDerivedTargets(client, userId, { settings, latestWeighInKg: null, today: "2026-10-03",
          trainingWeekdays: [1, 3, 4, 5] }).catch((e: unknown) => e);
        if (refused) { expect(out, `${name} ${JSON.stringify(p)}`).toBeInstanceOf(TargetBelowFloorError); await noRows(); continue; }
        expect(out, `${name} ${JSON.stringify(p)}`).not.toBeInstanceOf(Error);
        const s = (await rows()).at(-1) as Record<string, number>;
        expect([s.protein_g_min, s.fat_g_min, s.kcal_min].map(Number)).toEqual(fSql(userId, p.weight));
      }
    }
  });
  it("denies authenticated and anon access to checked writers and helpers", async () => {
    for (const [fn, args] of [
      ["write_target_revision_checked", { p_user_id: userId, p_row: dbRow() }],
      ["write_target_revision_if_active_checked", { p_user_id: userId, p_row: dbRow(), p_expected_id: null }],
      ["account_floor", { p_user_id: userId, p_weight_kg: 70 }], ["account_body_mass_kg", { p_user_id: userId }],
    ] as [string, Record<string, unknown>][]) {
      for (const who of [client, anonClient()]) expect((await who.rpc(fn, args)).error?.code, fn).toBe("42501");
    }
    await noRows();
  });
});

run("approve_target_proposal through the checked writer (database)", () => {
  let [client, admin]: SupabaseClient[] = [];
  let userId = "";
  const proposal = async (proposed: Record<string, unknown>) => {
    const made = await admin.from("target_proposals").insert({ user_id: userId, status: "pending",
      week_start: "2026-09-28", proposed, base_target_profile_id: await proposalBase(admin, userId) } as never)
      .select("id").single();
    expect(made.error).toBeNull();
    return (made.data as { id: string }).id;
  };
  beforeAll(async () => { const u = await createTestUsers(); [client, admin, userId] = [u.a.client, u.admin, u.a.userId];
    await resetUser(userId); });
  beforeEach(async () => { await resetUser(userId); await seedDbProfile(admin, userId); });
  afterAll(async () => { if (userId) await resetUser(userId); });

  it("takes settings lock before target lock (no 40P01)", () => {
    const def = runSql("select pg_get_functiondef('public.approve_target_proposal(uuid,uuid)'::regprocedure)");
    const settings = def.indexOf(":user_settings:settings");
    expect(settings).toBeGreaterThan(-1);
    expect(settings).toBeLessThan(def.indexOf("hashtextextended(p_user_id::text, 0)"));
    expect(def).toContain("write_target_revision_checked");
  });
  it("approves a proposal at the minima, stamped with computed floors", async () => {
    await seedRevision(admin, userId);
    const id = await proposal({ kcalTrain: 1430, kcalRest: 1430, proteinG: 145, fatG: 50, carbG: 100 });
    const out = await admin.rpc("approve_target_proposal", { p_user_id: userId, p_proposal_id: id });
    expect([out.error, out.data]).toEqual([null,
      expect.objectContaining({ status: "approved", profile: { kcal_min: 1430, kcal_min_source: "macro_minimum" } })]);
  });
  it("refuses a proposal below the floor and leaves it pending", async () => {
    await seedRevision(admin, userId);
    const id = await proposal({ kcalTrain: 1340, kcalRest: 1340, proteinG: 145, fatG: 50, carbG: 78 });
    expect((await admin.rpc("approve_target_proposal", { p_user_id: userId, p_proposal_id: id })).error?.code).toBe("SF001");
    expect((await client.from("target_proposals").select("status").eq("id", id).single()).data?.status).toBe("pending");
    expect((await client.from("target_profiles").select("id", { count: "exact", head: true }).eq("user_id", userId)).count).toBe(1);
  });
});
