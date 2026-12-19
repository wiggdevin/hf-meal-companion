// Server target recompute (#330) plus onboarding v2 G1-G3 holds, kidney caps, minors, and guard paths.
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { AdultOnlyError, SAFETY_CONDITION_TEXT } from "@/lib/profile/rate-eligibility";
import { decideProposal } from "@/lib/server/proposals";
import { localDate, recomputeDerivedTarget, settingsFromRow, weighInKgToKeep } from "@/lib/server/target-recompute";
import { restoreTargetRevision, writeTargetRevisionSet } from "@/lib/server/targets";
import { activeOn, fakeClient, settingsRow, staleTarget, tableClient, TODAY, USER, type Row } from "./_harness";

vi.mock("@/lib/server/admin", async () => (await import("@/tests/helpers/admin-fake")).adminModule);

const rec = (fake: ReturnType<typeof fakeClient>, extra = {}) =>
  recomputeDerivedTarget(fake.client, USER, { today: TODAY, ...extra });
const mk = (sOver: Row = {}, targets = [staleTarget()], tables: Record<string, Row[]> = {}, weighIns: Row[] = []) =>
  fakeClient(settingsRow(sOver), targets, weighIns, tables);
const LOSING = { goal: "lose_fat", goal_rate_bp_week: -50 };
const conds = (...items: string[]) => ({ constraint_profiles: [{ user_id: USER, conditions: items }] });
const held = conds(SAFETY_CONDITION_TEXT.pregnant);
const ckd = { user_dietary_profiles: [{ user_id: USER, profile_id: "ckd", source: "user_stated" }] };
const paced = (over: Parameters<typeof staleTarget>[0] = {}) =>
  staleTarget({ goal_rate_bp_week: -50, input_goal: "lose_fat", ...over });
const prior = paced({ id: "t2", kcal_min_source: "macro_minimum" });
const mac = (f: ReturnType<typeof fakeClient>) => f.writes.at(-1) as Row & { training_macros: Row; rest_macros: Row };
const expSkip = async (f: ReturnType<typeof fakeClient>, reason: string) => {
  await expect(rec(f)).resolves.toMatchObject({ status: "skipped", reason });
  expect(f.writes).toHaveLength(0);
};
const expWrite = async (f: ReturnType<typeof fakeClient>) => { expect((await rec(f)).status).toBe("written"); return mac(f); };

describe("recomputeDerivedTarget", () => {
  it("replaces stale 2104 kcal revision without minima, then settles, and skips dry runs", async () => {
    const f = mk();
    expect((await rec(f, { dryRun: true })).status).toBe("would_write");
    expect(f.writes).toHaveLength(0);
    expect((await rec(f)).status).toBe("written");
    expect([mac(f).effective_from, mac(f).rest_macros.kcal]).toEqual([TODAY, 1764]);
    expect(mac(f).training_macros).toMatchObject({ kcal: 1960, protein: 145 });
    expect(mac(f)).not.toHaveProperty("kcal_min");
    expect(mac(f)).toMatchObject({ formula_name: "profile-energy-v1", target_source: "derived", input_goal: "recomp",
      input_activity_level: "moderate", input_weight_kg: 72.575, input_weight_source: "onboarding",
      input_training_weekdays: [1, 3, 4, 5], goal_rate_bp_week: 0, pin_training_kcal: null, pin_rest_kcal: null,
      pin_protein_g: null });
    expect((await rec(f)).status).toBe("unchanged");
    expect(f.writes).toHaveLength(1);
  });
  it.each([
    ["not onboarded", { onboarded_at: null }, [], "not_onboarded"],
    ["incomplete profile", { birth_year: null }, [staleTarget()], "incomplete_profile"],
    ["adaptive formula", {}, [staleTarget({ formula_name: "adaptive-tdee-v1" })], "authoritative_formula"],
    ["proposal source", {}, [staleTarget({ target_source: "proposal" })], "authoritative_formula"],
    ["legacy null formula", {}, [staleTarget({ formula_name: null } as never)], "authoritative_formula"],
    ["legacy null source", {}, [staleTarget({ target_source: null } as never)], "authoritative_formula"],
    ["future revision", {}, [staleTarget(), staleTarget({ id: "fut", rev: 6, effective_from: "2026-10-04" })], "future_revision"],
    ["differing pins", { training_kcal: 2000, activity_level: "light" }, [staleTarget()], "pins_differ"],
    ["under 18 unpaced", { ...LOSING, birth_year: 2010 }, [staleTarget()], "adult_only"],
    ["unheld future pace", LOSING, [staleTarget(), paced({ id: "f1", rev: 6, effective_from: "2026-10-12" })], "future_revision"],
  ])("skips (%s) without writing", async (_label, sOver, targets, reason) => { await expSkip(mk(sOver, targets), reason); });
  it("preserves weigh-in weight and revision pins (empty or matching), and rewrites legacy floors", async () => {
    const wf = mk({ activity_level: "light" }, [staleTarget({ input_weight_kg: 70, input_weight_source: "weigh-in" })], {},
      [{ user_id: USER, local_date: "2026-09-01", start_time: "2026-09-01T14:00:00Z", value: 90, unit: "kg" }]);
    expect(await expWrite(wf)).toMatchObject({ input_weight_kg: 70, input_weight_source: "weigh-in", input_activity_level: "light" });
    const p1 = staleTarget({ target_source: "manual", pin_training_kcal: 2000, pin_protein_g: 150 });
    const pw = await expWrite(mk({ activity_level: "light" }, [p1]));
    expect(pw).toMatchObject({ target_source: "manual", pin_training_kcal: 2000, pin_rest_kcal: null,
      pin_protein_g: 150, input_activity_level: "light" });
    expect([pw.training_macros.protein, Math.abs(Number(pw.training_macros.kcal) - 2000) <= 5]).toEqual([150, true]);
    const eq = staleTarget({ target_source: "manual", pin_training_kcal: 2000 });
    expect(await expWrite(mk({ training_kcal: 2000, activity_level: "light" }, [eq])))
      .toMatchObject({ pin_training_kcal: 2000, input_activity_level: "light" });
    const lf = mk();
    await rec(lf);
    lf.targets.push({ ...lf.targets.at(-1)!, id: "legacy", rev: lf.targets.at(-1)!.rev + 1, kcal_min_source: "legacy_default" });
    await expWrite(lf);
  });
  it("converges across settings/adaptive races, handles numeric-string rates, and reports unsettled", async () => {
    const moved = mk();
    let didMove = false;
    moved.beforeWrite = () => {
      if (!didMove) { didMove = true; moved.settings.row = settingsRow({ rev: 8, activity_level: "active" }); }
    };
    await expWrite(moved);
    expect([moved.conflicts, moved.writes.map((w) => w.input_activity_level)]).toEqual([1, ["active"]]);
    const ad = (rev: number) => staleTarget({ id: `t${rev}`, rev, effective_from: TODAY, formula_name: "adaptive-tdee-v1" });
    const wonAfter = mk();
    wonAfter.afterWrite = () => { wonAfter.targets.push(ad(99)); };
    await expect(rec(wonAfter)).resolves.toMatchObject({ status: "skipped", reason: "authoritative_formula" });
    const wonBefore = mk();
    wonBefore.beforeWrite = (a) => { if (a === 1) wonBefore.targets.push(ad(6)); };
    await expSkip(wonBefore, "authoritative_formula");
    expect([wonBefore.conflicts, activeOn(wonBefore.targets, TODAY)?.id]).toEqual([1, "t6"]);
    const strRate = mk({ goal_rate_bp_week: "0" });
    await rec(strRate);
    await expect(rec(strRate)).resolves.toMatchObject({ status: "unchanged" });
    const rd = mk();
    rd.afterWrite = (n) => { if (n === 1) rd.settings.row = settingsRow({ rev: 8, activity_level: "active" }); };
    const out = await rec(rd);
    expect([out.status, out.status === "written" ? out.rounds : undefined, rd.writes.map((w) => w.input_activity_level),
      out.active?.input_activity_level]).toEqual(["written", 2, ["moderate", "active"], "active"]);
    const churn = mk();
    const lvls = ["light", "active", "very_active", "sedentary", "moderate"] as const;
    churn.afterWrite = (n) => { churn.settings.row = settingsRow({ rev: 7 + n, activity_level: lvls[n - 1] }); };
    expect((await rec(churn)).status).toBe("unsettled");
  });
  it("ignores display-only Settings fields and covers weighInKgToKeep and localDate", () => {
    const base = settingsFromRow(settingsRow() as never);
    const varied = { ...base, proteinLocked: false, slotTimes: { breakfast: "06:00" },
      shiftMinutes: 90, changedAt: "2026-10-01T00:00:00Z" } as typeof base;
    const [l, r] = [base, varied].map((settings) =>
      deriveTargetRevision({ settings, latestWeighInKg: null, today: TODAY, trainingWeekdays: [1, 3, 4, 5] }));
    expect({ t: r.training, r: r.rest, f: r.floors }).toEqual({ t: l.training, r: l.rest, f: l.floors });
    expect([weighInKgToKeep({ input_weight_source: "weigh-in", input_weight_kg: 80.04 }),
      weighInKgToKeep({ input_weight_source: "onboarding", input_weight_kg: 72.5 }), weighInKgToKeep(null)])
      .toEqual([80.04, null, null]);
    const late = new Date("2026-10-04T03:00:00Z");
    expect([localDate("America/Denver", late), localDate("Not/AZone", late), localDate(null, late)])
      .toEqual(["2026-10-03", "2026-10-04", "2026-10-04"]);
  });
});

describe("pace holds, kidney caps, minors, and guard paths (G1-G3)", () => {
  const adaptive = (over: Parameters<typeof staleTarget>[0] = {}) =>
    staleTarget({ formula_name: "adaptive-expenditure-v1", target_source: "proposal", goal_rate_bp_week: 0, ...over });
  const pinned = (over: Parameters<typeof staleTarget>[0] = {}) =>
    staleTarget({ target_source: "manual", pin_protein_g: 145, ...over });
  const dates = ["2026-10-03", "2026-10-04", "2026-10-05", "2026-10-12", "2027-01-01"];

  it("keeps unheld pace, holds breastfeeding/clinician diets, and restores once removed", async () => {
    expect(await expWrite(mk(LOSING))).toMatchObject({ goal_rate_bp_week: -50, input_goal: "lose_fat" });
    const bf = mk(LOSING, [staleTarget()], conds(SAFETY_CONDITION_TEXT.breastfeeding));
    expect(await expWrite(bf)).toMatchObject({ goal_rate_bp_week: 0, input_goal: "lose_fat" });
    expect((await rec(bf)).status).toBe("unchanged");
    const tables: Record<string, Row[]> = conds(SAFETY_CONDITION_TEXT.clinicianDiet);
    const tog = mk(LOSING, [staleTarget()], tables);
    expect((await expWrite(tog)).goal_rate_bp_week).toBe(0);
    tables.constraint_profiles = [{ user_id: USER, conditions: [] }];
    expect((await expWrite(tog)).goal_rate_bp_week).toBe(-50);
  });
  it("applies CKD 0.8 g/kg across derived, adaptive, scheduled, and pinned revisions, restoring pin unheld", async () => {
    const dw = await expWrite(mk(LOSING, [staleTarget()], ckd));
    expect([dw.goal_rate_bp_week, dw.training_macros.protein]).toEqual([0, 58]);
    await expSkip(mk({}, [adaptive()]), "authoritative_formula");
    const ca = mk({}, [adaptive(), adaptive({ id: "f1", rev: 6, effective_from: "2026-10-12" })], ckd);
    await expWrite(ca);
    expect(ca.writes.map((w) => w.effective_from)).toEqual([TODAY, "2026-10-12"]);
    for (const w of ca.writes as (Row & { training_macros: Row; rest_macros: Row })[]) {
      expect([w.training_macros.protein, w.rest_macros.protein]).toEqual([58, 58]);
    }
    await rec(ca);
    expect(ca.writes).toHaveLength(2);
    for (const t of [pinned(), pinned({ formula_name: "adaptive-expenditure-v1", target_source: "proposal" })]) {
      const pf = mk({ protein_g: 145 }, [t], ckd);
      const pw = await expWrite(pf);
      expect([pw.training_macros.protein, pw.rest_macros.protein, pw.pin_protein_g]).toEqual([58, 58, 145]);
      await rec(pf);
      expect(pf.writes).toHaveLength(1);
    }
    expect((await expWrite(mk({ protein_g: 145 }, [pinned()]))).training_macros.protein).toBe(145);
  });
  it("supersedes paced revisions for minors and incomplete held profiles, then settles", async () => {
    const m = mk({ ...LOSING, birth_year: 2010 }, [paced()]);
    expect((await rec(m)).status).toBe("written");
    expect(m.writes[0]).toMatchObject({ effective_from: TODAY, goal_rate_bp_week: 0, input_goal: "lose_fat" });
    await expect(rec(m)).resolves.toMatchObject({ status: "skipped", reason: "adult_only" });
    const f1 = paced({ id: "f1", rev: 6, effective_from: "2026-10-12", formula_name: "proposal-v1", target_source: "proposal" });
    const pm = mk(LOSING, [paced(), f1], { user_dietary_profiles: [{ user_id: USER, profile_id: "minor_under_18",
      source: "user_stated" }] });
    await rec(pm);
    expect(pm.writes.map((w) => [w.effective_from, w.goal_rate_bp_week])).toEqual([[TODAY, 0], ["2026-10-12", 0]]);
    for (const [over, tables] of [[{ birth_year: 2010 }, {}], [{}, conds(SAFETY_CONDITION_TEXT.breastfeeding)]] as const) {
      const target = paced();
      const inc = mk({ ...LOSING, ...over, height_cm: null }, [target, f1], { ...tables });
      expect((await rec(inc)).status).toBe("written");
      expect(inc.writes.map((w) => [w.effective_from, w.goal_rate_bp_week])).toEqual([[TODAY, 0], ["2026-10-12", 0]]);
      expect(inc.writes[0]).toMatchObject({ training_macros: target.training_macros, rest_macros: target.rest_macros,
        input_goal: "lose_fat" });
      await rec(inc);
      expect(inc.writes).toHaveLength(2);
    }
  });
  it("guards restore, proposal approval, direct derive, and adaptive/scheduled revisions (including >50 rows)", async () => {
    const approve = (c: SupabaseClient) => decideProposal(c, USER, "p1", { decision: "approve", expectedStatus: "pending" } as never);
    const [rpc, us] = [vi.fn(), (by: number) => ({ user_settings: [{ user_id: USER, birth_year: by, time_zone: "America/Denver" }] })];
    const tbl = (t: Record<string, unknown[]>, r = rpc) => tableClient(t, r).client;
    await expect(restoreTargetRevision(tbl({ target_profiles: [prior], ...held, ...us(1990) }), USER, "t2", TODAY))
      .rejects.toMatchObject({ status: 409, code: "rate_not_eligible" });
    await expect(restoreTargetRevision(tbl({ target_profiles: [prior], ...us(2011) }), USER, "t2", TODAY))
      .rejects.toBeInstanceOf(AdultOnlyError);
    await expect(approve(tbl({ target_profiles: [prior], ...us(1990) },
      vi.fn(async () => ({ data: { status: "approved", target_profile_id: "t9" }, error: null })))))
      .resolves.toMatchObject({ status: "approved" });
    await expect(approve(tbl({ target_profiles: [prior], ...held, ...us(1990) })))
      .rejects.toMatchObject({ status: 409, code: "rate_not_eligible" });
    await expect(approve(tbl({ target_profiles: [{ ...prior, goal_rate_bp_week: 0 }], ...us(2012) })))
      .rejects.toBeInstanceOf(AdultOnlyError);
    const drv = (today = TODAY) => ({ operation: "derive" as const,
      input: { settings: settingsFromRow(settingsRow({ birth_year: 1990, goal: "maintain" })),
        latestWeighInKg: null, today, trainingWeekdays: [1, 3] } });
    await expect(writeTargetRevisionSet(tbl(us(2011)), USER, drv())).rejects.toBeInstanceOf(AdultOnlyError);
    await expect(writeTargetRevisionSet(tbl(us(2011)), USER, drv(), drv("2026-09-01"))).rejects.toBeInstanceOf(AdultOnlyError);
    expect(rpc).not.toHaveBeenCalled();
    await expSkip(mk(LOSING, [paced({ formula_name: "adaptive-tdee-v1" })]), "authoritative_formula");
    expect(await expWrite(mk(LOSING, [paced({ formula_name: "adaptive-tdee-v1" })], held)))
      .toMatchObject({ goal_rate_bp_week: 0, formula_name: "profile-energy-v1" });
    const sched = mk(LOSING, [paced({ formula_name: "adaptive-tdee-v1" }), paced({ id: "f1", rev: 6,
      effective_from: "2026-10-05", formula_name: "proposal-v1", input_weight_source: "weigh-in", input_weight_kg: 70 })], held);
    await expWrite(sched);
    expect([sched.writes.map((w) => [w.effective_from, w.goal_rate_bp_week]), sched.writes[1]]).toEqual([
      [[TODAY, 0], ["2026-10-05", 0]], expect.objectContaining({ input_weight_kg: 70, input_weight_source: "weigh-in" })]);
    const fo = mk(LOSING, [staleTarget(), paced({ id: "f1", rev: 6, effective_from: "2026-10-12" })], held);
    await expWrite(fo);
    for (const d of dates) expect([activeOn(sched.targets, d)?.goal_rate_bp_week, activeOn(fo.targets, d)?.goal_rate_bp_week])
      .toEqual([0, 0]);
    const day = (n: number) => new Date(Date.parse("2026-10-12T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
    const quiet = Array.from({ length: 60 }, (_, n) => staleTarget({ id: `q${n}`, rev: 10 + n, effective_from: day(n),
      goal_rate_bp_week: 0 }));
    const many = mk(LOSING, [staleTarget(), ...quiet, paced({ id: "late", rev: 99, effective_from: day(70) })], held);
    await rec(many);
    expect(activeOn(many.targets, day(70))?.goal_rate_bp_week).toBe(0);
  });
});
