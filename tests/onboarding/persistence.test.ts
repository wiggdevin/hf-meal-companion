// Normalized settings write, deferred stamp, target request id, safety holds, account switch, and sync delivery gate.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mirroredOnboardedAt, persistCompletedOnboarding, persistSkippedOnboarding, planWeighInKg, saveOnboardingSettings,
} from "@/lib/profile/onboarding-client";
import {
  buildCompletedSettings, constraintPatchForFlags, createOnboardingState, missingProfileFields, onboardingReducer, previewCompletedSettings,
  type OnboardingAction,
} from "@/lib/profile/onboarding-state";
import { AdultOnlyError, eligibilityFromSafetyAnswers } from "@/lib/profile/rate-eligibility";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { defaultSettings, defaultStore, getDay, loadStore, saveStore, saveStoreFor, updateDay } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import { flushOnboardingWritesNow, flushOutboxNow, pushOutbox } from "@/lib/sync/client";
import { enqueue, mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import {
  FOODS_CHANGED_ELSEWHERE_ERROR, FOODS_NOT_DELIVERED_ERROR, saveOnboardingPlan,
} from "@/lib/onboarding/save-plan";
import { starterFood } from "@/lib/foods/starter";
import { normalizeFoodName } from "@/lib/foods/normalize";
import type { OpsResponse, SyncOp } from "@/lib/sync/types";
import type { Settings } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { EMPTY_PROFILE, answeredProfile, jsonRes, makePersistence, makeState } from "./_helpers";

const daily = vi.hoisted(() => ({ days: [] as unknown[] }));
vi.mock("@/lib/health-client", async (orig) => ({ ...(await orig<typeof import("@/lib/health-client")>()),
  readCachedDaily: () => ({ response: { days: daily.days } }) }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));

let h: AccountHandle;
const NOON = new Date(2026, 8, 19, 12, 0);
const HOLD_NOW = new Date(2026, 9, 8, 9, 30);
const AT = "2026-09-20T12:00:00.000Z";
const FOOD_OP_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const IBS_PROFILE = { ...EMPTY_PROFILE, conditions: ["IBS"] };
const SIX_FOODS = {
  "chicken-breast-roasted": "eats", "turkey-breast-roasted": "eats", "white-rice-cooked": "eats",
  "brown-rice-cooked": "eats", "olive-oil": "eats", "avocado-oil": "eats",
} as const;
const losingState = (birthYear = "1991") => makeState([
  { type: "edit_body", key: "heightCm", value: "163" }, { type: "edit_body", key: "birthYear", value: birthYear },
  { type: "edit_weight", value: "170" }, { type: "set_activity", value: "light" }, { type: "set_goal", value: "lose_fat" },
]);
const loadedDeps = (profile = EMPTY_PROFILE) => makePersistence({
  loadConstraints: vi.fn(async () => ({ profile, rev: 0 })),
  saveConstraints: vi.fn(async () => ({ status: "ok" as const, profile, rev: 1 })), hasWeighIn: () => true,
});
const freshDb = async () => { globalThis.indexedDB = new IDBFactory(); h = await resetTestAccount(); };

async function queueStamp(opId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa") {
  await mutateUserSettings(h, (row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    return {
      row: { ...row, onboarded_at: AT },
      op: {
        op_id: opId, entity: "user_settings" as const, entity_id: USER_SETTINGS_KEY,
        kind: rev === null ? "create" as const : "update" as const, base_rev: rev,
        payload: { onboarded_at: AT }, client_ts: AT,
      },
      result: undefined,
    };
  });
}
const queueFood = (entityId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", nameNorm = "chicken breast") => enqueue(h, {
  op_id: FOOD_OP_ID, entity: "food_membership", entity_id: entityId, kind: "update", base_rev: null,
  payload: { id: entityId, name_norm: nameNorm, status: "eats", note: null, rev: 1 }, client_ts: AT,
});
function makeServer(mode: "empty" | "failFoods" | "unstamped" | "rejectFood", rejectNameNorm = "chicken breast") {
  const state = { failFoods: mode === "failFoods", posted: [] as SyncOp[][] };
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/sync/changes")) {
      return jsonRes(mode === "unstamped"
        ? { changes: [{ seq: 1, entity: "user_settings", entity_key: "settings", rev: 7,
          op: "update", at: AT, current: { height_cm: 170, onboarded_at: null } }], next_cursor: 1, has_more: false }
        : { changes: [], next_cursor: 0, has_more: false });
    }
    const body = JSON.parse(String(init?.body)) as { ops: SyncOp[] };
    state.posted.push(body.ops);
    const results = body.ops.map((op) => {
      if (mode === "unstamped") return { op_id: op.op_id, status: "unsupported" };
      if (op.entity === "food_membership" && state.failFoods) return { op_id: op.op_id, status: "error", message: "boom" };
      if (op.entity === "food_membership" && mode === "rejectFood") {
        return { op_id: op.op_id, status: "rejected", user_id: h.userId, name_norm: rejectNameNorm,
          current_status: "avoid", current_rev: 2 };
      }
      return { op_id: op.op_id, status: "applied", rev: 1, seq: 1 };
    });
    return jsonRes({ results: results as OpsResponse["results"], server_time: AT } satisfies OpsResponse);
  });
  return { state, fetchFn: fetchFn as unknown as typeof fetch };
}
const planInput = () => ({
  settings: defaultSettings(), onboardingState: createOnboardingState(defaultSettings()),
  starter: { status: "pilot" as const, marks: SIX_FOODS, plannedCount: 0 },
});
const planDeps = () => ({
  persistPlan: vi.fn(async () => {
    await queueStamp(crypto.randomUUID()); return { settings: defaultSettings(), constraintsSaved: true };
  }),
  retryConstraints: vi.fn(async () => true),
  readRules: vi.fn(async () => ({ profile: EMPTY_PROFILE, instances: [] })),
  writeStarter: vi.fn(async () => {
    if ((await allOps(h)).every((op) => op.op_id !== FOOD_OP_ID)) await queueFood(); return 1;
  }),
  marksStand: vi.fn(() => true),
});

beforeEach(async () => { daily.days = []; await freshDb(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("normalized settings write, request id, and deferred stamp", () => {
  it("queues profile fields without pins, dates locally, queues pins when edited, and skips with onboarded_at only", async () => {
    const onboardedAt = NOON.toISOString();
    const writeTargets = vi.fn(async () => ({
      id: "00000000-0000-4000-8000-000000000001", revision: 1, source: "derived" as const, effectiveFrom: "2026-09-19",
      training: { kcal: 2200, protein: 120, carbs: 250, fat: 80 }, rest: { kcal: 1800, protein: 120, carbs: 150, fat: 80 },
      pins: { trainingKcal: null, restKcal: null, proteinG: null },
      inputs: {
        effectiveDate: "2026-09-19", weightKg: 57.25, weightSource: "weigh-in" as const, trainingWeekdays: [1, 3, 4, 5],
        activity: "moderate" as const, goal: "recomp" as const, goalRateBpWeek: 0, formulaName: "profile-energy-v1",
      },
    }));
    const rev = await saveOnboardingSettings({
      ...answeredProfile({ bodyFatPct: 19.5, trainingWeekdays: [1, 3, 4, 5], onboardedAt }),
      dietPrefs: { text: "No shellfish", flags: ["no_shellfish"] },
      activeTargetProfile: {
        training: { kcal: 2200, protein: 120, carbs: 250, fat: 80 },
        rest: { kcal: 1800, protein: 120, carbs: 170, fat: 71 },
      },
    }, "complete", [], writeTargets, () => 57.25);
    const payload = (await allOps(h))[0].payload;
    expect(payload).toMatchObject({
      sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 60, activity_level: "moderate", goal: "recomp",
      body_fat_pct: 19.5, training_weekdays: [1, 3, 4, 5],
      diet_prefs: { text: "No shellfish", flags: ["no_shellfish"] }, onboarded_at: onboardedAt,
    });
    for (const k of ["training_kcal", "rest_kcal", "protein_g"]) expect(payload).not.toHaveProperty(k);
    expect(writeTargets).toHaveBeenCalledWith(expect.objectContaining({
      latestWeighInKg: 57.25, today: "2026-09-19", trainingWeekdays: [1, 3, 4, 5], source: "derived",
    }));
    expect(rev).toMatchObject({ revision: 1, source: "derived" });

    const late = vi.fn(async () => undefined as never);
    await saveOnboardingSettings(answeredProfile({ onboardedAt: new Date(2026, 8, 20, 23, 30).toISOString() }),
      "complete", [], late, () => 60);
    expect(late).toHaveBeenCalledWith(expect.objectContaining({ today: "2026-09-20" }));

    await saveOnboardingSettings({
      ...defaultSettings(), trainingKcal: 2300, restKcal: 1900, proteinG: 135, onboardedAt: "2026-09-19T15:30:00.000Z",
    }, "complete", ["trainingKcal", "restKcal", "proteinG"]);
    expect((await allOps(h)).at(-1)!.payload).toMatchObject({ training_kcal: 2300, rest_kcal: 1900, protein_g: 135 });

    await freshDb();
    await saveOnboardingSettings({ ...defaultSettings(), heightCm: 165, onboardedAt: "2026-09-19T15:30:00.000Z" }, "skip");
    expect((await allOps(h))[0].payload).toEqual({ onboarded_at: "2026-09-19T15:30:00.000Z" });
  });

  it("orders writes, opens food world once, saves confirmed effort, forwards request id, and defers stamp", async () => {
    const order: string[] = [];
    await persistCompletedOnboarding(defaultSettings(), makeState(), new Date("2026-09-19T15:30:00.000Z"), makePersistence({
      saveLocal: () => { order.push("cache"); }, saveSynced: async () => { order.push("targets"); },
      saveWeighIn: async () => { order.push("weigh-in"); return null; },
    }));
    expect(order).toEqual(["weigh-in", "targets", "cache"]);

    const openDeps = makePersistence();
    await persistCompletedOnboarding({ ...defaultSettings(), onboardedAt: null }, makeState(), NOON, openDeps);
    expect(openDeps.openFoodWorld).toHaveBeenCalledTimes(1);
    openDeps.openFoodWorld.mockClear();
    await persistCompletedOnboarding(
      { ...defaultSettings(), onboardedAt: "2026-09-18T00:00:00.000Z" }, makeState(), NOON, openDeps);
    expect(openDeps.openFoodWorld).not.toHaveBeenCalled();

    const confirmed = makePersistence();
    const res = await persistCompletedOnboarding(defaultSettings(),
      makeState([{ type: "toggle_flag", flag: "vegetarian" }, { type: "set_cooking_effort", value: "minimal" }]), NOON, confirmed);
    const prefs = { text: "", flags: ["vegetarian"], lifestyle: { cookingEffort: "minimal" } };
    expect(confirmed.saveSynced).toHaveBeenCalledWith(expect.objectContaining({ dietPrefs: prefs }), "complete", []);
    expect(res.settings.dietPrefs).toEqual(prefs);

    const unconfirmed = makePersistence();
    await persistCompletedOnboarding(defaultSettings(), makeState([{ type: "toggle_flag", flag: "vegetarian" }]), NOON, unconfirmed);
    expect(unconfirmed.saveSynced.mock.calls[0]?.[0].dietPrefs).toEqual({ text: "", flags: ["vegetarian"] });
    expect(unconfirmed.saveSynced.mock.calls[0]?.[0].dietPrefs).not.toHaveProperty("lifestyle");

    const idWriter = vi.fn(async () => undefined as never);
    await saveOnboardingSettings(answeredProfile({ trainingWeekdays: [], onboardedAt: NOON.toISOString() }),
      "complete", [], idWriter, () => 60, "00000000-0000-4000-8000-0000000000bb");
    expect(idWriter).toHaveBeenCalledWith(expect.objectContaining({ today: "2026-09-19" }),
      undefined, undefined, "00000000-0000-4000-8000-0000000000bb");
    const idDeps = loadedDeps();
    await persistCompletedOnboarding(defaultSettings(), makeState(), NOON, idDeps, {}, "00000000-0000-4000-8000-0000000000cc");
    expect(idDeps.saveSynced).toHaveBeenCalledWith(expect.anything(), "complete", expect.any(Array),
      "00000000-0000-4000-8000-0000000000cc");

    const d = loadedDeps();
    const def = await persistCompletedOnboarding(defaultSettings(), makeState(), NOON, d, {}, undefined, null, { deferStamp: true });
    expect([def.constraintsSaved, d.saveSynced.mock.calls.length, d.saveSynced.mock.calls[0][1], d.saveSynced.mock.calls[0][4]])
      .toEqual([true, 1, "complete", true]);
    expect(d.openFoodWorld).not.toHaveBeenCalled();
    expect(d.saveLocal.mock.calls[0][0].onboardedAt ?? null).toBeNull();
    await def.stamp!(); await def.stamp!();
    expect([d.saveSynced.mock.calls.length, d.saveSynced.mock.calls[1][1], d.openFoodWorld.mock.calls.length])
      .toEqual([2, "skip", 1]);
    expect(d.saveSynced.mock.calls[1][0].onboardedAt).toEqual(expect.any(String));
    expect(d.saveLocal.mock.calls.at(-1)![0].onboardedAt).toEqual(expect.any(String));

    const rDeps = loadedDeps();
    const r2 = await persistCompletedOnboarding(defaultSettings(), makeState(), NOON, rDeps, {}, undefined, null, { deferStamp: true });
    rDeps.saveSynced.mockRejectedValueOnce(new Error("offline"));
    await expect(r2.stamp!()).rejects.toThrow("offline");
    await r2.stamp!();
    expect(rDeps.openFoodWorld).toHaveBeenCalledTimes(1);

    const pDeps = loadedDeps();
    expect((await persistCompletedOnboarding(defaultSettings(), makeState(), NOON, pDeps)).stamp).toBeUndefined();
    expect(pDeps.saveSynced.mock.calls[0][4]).toBeUndefined();

    await freshDb();
    const s = answeredProfile({ onboardedAt: NOON.toISOString() });
    await saveOnboardingSettings(s, "complete", [], vi.fn(async () => undefined as never), () => 60, undefined, true);
    const first = (await allOps(h))[0].payload as Record<string, unknown>;
    expect([first.birth_year, first.onboarded_at ?? null]).toEqual([1996, null]);
    await saveOnboardingSettings(s, "skip");
    expect(((await allOps(h)).at(-1)!.payload as Record<string, unknown>).onboarded_at).toBe(NOON.toISOString());
  });
});

describe("the Plan step shows the plan that is saved", () => {
  const TODAY = "2026-09-19", kg = (n: number) => n * 2.2046226218;
  const PAST = { onboardedAt: "2026-06-01T12:00:00.000Z", weightKg: 70, goal: "lose_fat" as const, goalRateBpWeek: -50, trainingWeekdays: [1, 3, 5] };
  const pinned = { trainingKcal: 2400, proteinG: 150 };
  /** The weigh-in is known only from the revision another phone made. */
  const fromRevision = () => {
    const { training, rest, pins, inputs } = deriveTargetRevision({ settings: answeredProfile(PAST), latestWeighInKg: 62,
      today: "2026-09-01", trainingWeekdays: [1, 3, 5] });
    return { activeTargetProfile: { training, rest, pins, inputs, id: "00000000-0000-4000-8000-0000000000dd", revision: 3, effectiveFrom: "2026-09-01" } };
  };
  it.each<[string, Partial<Settings>, OnboardingAction[], { weighInLb?: number; scaleKg?: number; from?: "ingest" | "manual"; weight: number; pins?: (number | null)[] }]>([
    ["an older profile weight with a newer weigh-in", {}, [], { weighInLb: kg(62), weight: 62 }],
    ["a weigh-in known only from the target in force", fromRevision(), [], { weight: 62 }],
    ["a new weight typed over an older weigh-in", {}, [{ type: "set_weight_unit", value: "kg" }, { type: "edit_weight", value: "66" }], { weighInLb: kg(62), weight: 66 }],
    ["saved pins left alone", pinned, [], { weight: 70, pins: [2400, null, 150] }],
    ["saved pins reset", pinned, [{ type: "reset_plan" }], { weight: 70, pins: [null, null, null] }],
    ["a saved pin tapped up and back down", pinned, [{ type: "edit_plan", field: "proteinG", value: 155 },
      { type: "edit_plan", field: "proteinG", value: 150 }], { weight: 70, pins: [2400, null, 150] }],
    ["a new weight typed on a day the scale sent one", {}, [{ type: "set_weight_unit", value: "kg" }, { type: "edit_weight", value: "66" }],
      { scaleKg: 64, weight: 64 }],
    ["a new weight typed over one typed earlier that day", {}, [{ type: "set_weight_unit", value: "kg" }, { type: "edit_weight", value: "66" }],
      { scaleKg: 64, from: "manual", weight: 66 }],
  ])("%s", async (_, over, actions, expected) => {
    const base = answeredProfile({ ...PAST, ...over });
    saveStore({ ...defaultStore(), settings: base });
    if (expected.weighInLb) updateDay("2026-09-18", { weightLb: expected.weighInLb });
    daily.days = expected.scaleKg ? [{ local_date: TODAY, body_mass_kg: expected.scaleKg, provenance: { body_mass: { kind: expected.from ?? "ingest" } } }] : [];
    const state = actions.reduce(onboardingReducer, createOnboardingState(base));
    const shown = previewCompletedSettings(base, state, NOON, undefined, planWeighInKg(base, state, TODAY))!.activeTargetProfile!;
    const posted: Parameters<typeof deriveTargetRevision>[0][] = [];
    await persistCompletedOnboarding(base, state, NOON, makePersistence({
      hasWeighIn: (date) => typeof getDay(date)?.weightLb === "number",
      saveWeighIn: async (date, weightLb) => { updateDay(date, { weightLb }); return null; },
      saveSynced: (settings, mode, fields) => saveOnboardingSettings(settings, mode, fields, async (input) => { posted.push(input); return undefined as never; }),
    }));
    const saved = deriveTargetRevision(posted[0]);
    expect([shown.training, shown.rest]).toEqual([saved.training, saved.rest]);
    expect(saved.inputs!.weightKg).toBeCloseTo(expected.weight, 2);
    if (expected.pins) expect([saved.pins.trainingKcal, saved.pins.restKcal, saved.pins.proteinG]).toEqual(expected.pins);
  });
});

describe("safety holds, first meal shift, country chip, and account switch", () => {
  it("dedupes conditions, holds pace, blocks under-18, shifts meal time, and gates country chip", async () => {
    expect(constraintPatchForFlags([], IBS_PROFILE, ["Pregnant", "IBS", "  "])).toEqual({ conditions: ["IBS", "Pregnant"] });
    expect([constraintPatchForFlags([], IBS_PROFILE, ["IBS"]), constraintPatchForFlags([], IBS_PROFILE)]).toEqual([null, null]);

    const held = eligibilityFromSafetyAnswers({ pregnancy: "breastfeeding" });
    expect(missingProfileFields({ ...losingState(), goalRateBpWeek: null })).toContain("goal rate");
    expect(missingProfileFields({ ...losingState(), goalRateBpWeek: null }, held)).toEqual([]);
    const heldS = buildCompletedSettings(defaultSettings(), losingState(), HOLD_NOW, held);
    const freeS = buildCompletedSettings(defaultSettings(), losingState(), HOLD_NOW);
    expect(heldS).toMatchObject({ goal: "lose_fat", goalRateBpWeek: null, activeTargetProfile: { inputs: { goalRateBpWeek: 0 } } });
    expect(freeS.goalRateBpWeek).toBe(-50);
    expect(heldS.activeTargetProfile!.training.kcal).toBeGreaterThan(freeS.activeTargetProfile!.training.kcal);
    expect(() => buildCompletedSettings(defaultSettings(), losingState("2010"), HOLD_NOW)).toThrow(AdultOnlyError);

    const order: string[] = [];
    const okDeps = makePersistence({
      saveSynced: vi.fn(async () => { order.push("target"); }),
      loadConstraints: vi.fn(async () => ({ profile: IBS_PROFILE, rev: 0 })),
      saveConstraints: vi.fn(async (p: Record<string, unknown>) => {
        order.push(`constraints:${JSON.stringify(p.conditions)}`);
        return { status: "ok" as const, profile: { ...IBS_PROFILE, conditions: p.conditions as string[] }, rev: 1 };
      }),
      localDate: () => "2026-10-08", hasWeighIn: () => true,
    });
    expect(await persistCompletedOnboarding(defaultSettings(), losingState(), HOLD_NOW, okDeps, { pregnancy: "pregnant" }))
      .toMatchObject({ constraintsSaved: true, settings: { goalRateBpWeek: null } });
    expect(order).toEqual(['constraints:["IBS","Pregnant"]', "target"]);
    const failDeps = makePersistence({ localDate: () => "2026-10-08", hasWeighIn: () => true });
    expect(await persistCompletedOnboarding(defaultSettings(), losingState(), HOLD_NOW, failDeps, { clinicianDiet: true }))
      .toMatchObject({ constraintsSaved: false, profileWritten: false });
    expect(failDeps.saveSynced).not.toHaveBeenCalled();

    const storedDeps = loadedDeps(IBS_PROFILE);
    const noRate = { ...losingState(), goalRateBpWeek: null };
    await expect(persistCompletedOnboarding(defaultSettings(), noRate, HOLD_NOW, storedDeps, {})).rejects.toThrow(/incomplete/);
    expect(await persistCompletedOnboarding(defaultSettings(), noRate, HOLD_NOW, storedDeps, {}, undefined,
      { holds: ["kidney"], minor: false }))
      .toMatchObject({ settings: { goalRateBpWeek: null, activeTargetProfile: { inputs: { goalRateBpWeek: 0 } } } });

    let st = onboardingReducer(losingState(), { type: "set_meals_per_day", value: 3 });
    st = onboardingReducer(st, { type: "set_first_meal_time", value: "06:30" });
    expect(onboardingReducer(st, { type: "set_first_meal_time", value: "6:30" })).toBe(st);
    expect(buildCompletedSettings(defaultSettings(), st, HOLD_NOW)).toMatchObject({ shiftMinutes: -90, mealsPerDay: 3 });
    expect(buildCompletedSettings(defaultSettings(), losingState(), HOLD_NOW).shiftMinutes).toBe(defaultSettings().shiftMinutes);

    const autoState = { ...makeState([
      { type: "edit_weight", value: "260" }, { type: "edit_body", key: "heightCm", value: "190" },
      { type: "set_sex", value: "male" }, { type: "set_goal", value: "gain_muscle" },
      { type: "set_activity", value: "very_active" }, { type: "set_first_meal_time", value: "07:30" },
    ]), mealsPerDay: null };
    const auto = buildCompletedSettings(defaultSettings(), autoState, HOLD_NOW);
    expect([auto.activeTargetProfile!.training.kcal > 2600, auto.shiftMinutes]).toEqual([true, 0]);
    expect(buildCompletedSettings(defaultSettings(),
      onboardingReducer(autoState, { type: "edit_plan", field: "trainingKcal", value: 1700 }), HOLD_NOW))
      .toMatchObject({ trainingKcal: 1700, shiftMinutes: -30 });

    const { ONBOARDING_COUNTRY_CHIP } = await import("@/lib/profile/onboarding-state");
    expect(createOnboardingState(defaultSettings()).countryCode).toBeUndefined();
    expect(buildCompletedSettings(defaultSettings(), losingState(), HOLD_NOW).countryCode).toBe(defaultSettings().countryCode);
    const shown = onboardingReducer(losingState(), { type: "set_country", value: ONBOARDING_COUNTRY_CHIP });
    expect(buildCompletedSettings(defaultSettings(), shown, HOLD_NOW).countryCode).toBe("US");
    const cleared = onboardingReducer(shown, { type: "set_country", value: null });
    expect(buildCompletedSettings(defaultSettings(), cleared, HOLD_NOW).countryCode).toBeNull();
    expect(onboardingReducer(shown, { type: "set_country", value: "usa" })).toBe(shown);
  });

  it.each(["weigh-in", "constraints", "skip"] as const)("writes nothing for B on account switch during %s", async (phase) => {
    const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    unbindAccount(); bindAccount(A);
    const d = loadedDeps();
    if (phase === "weigh-in") d.saveWeighIn.mockImplementation(async () => { bindAccount(B); return null; });
    else d.loadConstraints.mockImplementation(async () => { bindAccount(B); return { profile: EMPTY_PROFILE, rev: 0 }; });
    const call = phase === "skip"
      ? persistSkippedOnboarding(defaultSettings(), new Date(), d)
      : persistCompletedOnboarding(defaultSettings(), makeState(), NOON, d);
    await expect(call).rejects.toBeInstanceOf(AccountChanged);
    expect(d.saveConstraints).not.toHaveBeenCalled();
    if (phase !== "constraints") { expect(d.saveSynced).not.toHaveBeenCalled(); expect(d.saveLocal).not.toHaveBeenCalled(); }
  });
});

describe("outbox drain and save delivery gate", () => {
  it("creates row on empty server, fails offline or without IDB, and drains what pushOutbox parks", async () => {
    await queueStamp();
    expect(await allOps(h)).toHaveLength(1);
    const empty = makeServer("empty");
    await expect(flushOutboxNow(h, { fetchFn: empty.fetchFn })).resolves.toBe(true);
    expect(empty.state.posted[0]).toMatchObject([{
      entity: "user_settings", entity_id: USER_SETTINGS_KEY, kind: "create", payload: { onboarded_at: AT },
    }]);
    await expect(allOps(h)).resolves.toEqual([]);

    await freshDb(); await queueStamp();
    const e2 = makeServer("empty");
    await expect(pushOutbox(h, { fetchFn: e2.fetchFn })).resolves.toMatchObject({ pushed: 0, failed: true });
    await expect(allOps(h)).resolves.toMatchObject([{ entity: "user_settings" }]);
    await expect(flushOutboxNow(h, { fetchFn: e2.fetchFn })).resolves.toBe(true);
    await expect(allOps(h)).resolves.toEqual([]);

    await freshDb(); await queueStamp();
    const offline = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    await expect(flushOutboxNow(h, { fetchFn: offline })).resolves.toBe(false);
    await expect(allOps(h)).resolves.toMatchObject([{ entity: "user_settings" }]);
    globalThis.indexedDB = undefined as unknown as IDBFactory;
    await expect(flushOutboxNow(h, { fetchFn: vi.fn() as unknown as typeof fetch })).resolves.toBe(false);
  });

  it("exposes unstamped settled drops via mirroredOnboardedAt", async () => {
    await queueStamp();
    const unstamped = makeServer("unstamped");
    await expect(flushOutboxNow(h, { fetchFn: unstamped.fetchFn })).resolves.toBe(true);
    await expect(allOps(h)).resolves.toEqual([]);
    expect(unstamped.state.posted.flat()).toMatchObject([{ entity: "user_settings", kind: "update" }]);
    await expect(mirroredOnboardedAt()).resolves.toBeNull();
  });

  it("blocks until failed food ops succeed, reports pending entities, and refuses rejected marks", async () => {
    const { state, fetchFn } = makeServer("failFoods");
    vi.stubGlobal("fetch", fetchFn);
    const d = planDeps();
    expect(await saveOnboardingPlan(planInput(), d)).toEqual({ ok: false, error: FOODS_NOT_DELIVERED_ERROR });
    expect(state.posted.flat().some((op) => op.entity === "food_membership")).toBe(true);
    await expect(allOps(h)).resolves.toMatchObject([{ op_id: FOOD_OP_ID }]);
    state.failFoods = false;
    expect(await saveOnboardingPlan(planInput(), d)).toEqual({ ok: true });
    await expect(allOps(h)).resolves.toEqual([]);
    state.failFoods = true; await queueStamp(crypto.randomUUID()); await queueFood();
    expect(await flushOnboardingWritesNow(h, { fetchFn }))
      .toEqual({ delivered: false, pending: { userSettings: 0, foodMembership: 1 } });

    await freshDb();
    const chicken = starterFood("chicken-breast-roasted", "eats");
    saveStoreFor(h, {
      ...loadStore(), foods: Object.fromEntries(Object.keys(SIX_FOODS).map((id) => {
        const f = starterFood(id, "eats"); return [f.id, f];
      })),
    }, { silent: true });
    const nameNorm = normalizeFoodName(chicken.name);
    const rej = makeServer("rejectFood", nameNorm);
    vi.stubGlobal("fetch", rej.fetchFn);
    const { marksStand: _real, ...rest } = planDeps(); void _real;
    const rd = {
      ...rest,
      writeStarter: vi.fn(async () => {
        await queueFood("dddddddd-dddd-4ddd-8ddd-dddddddddddd", nameNorm); return 1;
      }),
    };
    expect(await saveOnboardingPlan(planInput(), rd as never)).toEqual({ ok: false, error: FOODS_CHANGED_ELSEWHERE_ERROR });
    expect(rej.state.posted.flat().some((op) => op.entity === "food_membership")).toBe(true);
    await expect(allOps(h)).resolves.toEqual([]);
  });
});
