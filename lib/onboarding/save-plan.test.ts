// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultStore, saveStore } from "@/lib/store";
import { PROFILE_REQUIRED_ERROR, saveOnboardingPlan } from "./save-plan";
import { CONSTRAINT_SAVE_WARNING } from "@/lib/profile/onboarding-client";
import { STARTER_RULE_CHANGED_ERROR } from "@/lib/foods/starter-client";
import { legacyInstanceFromCatalog, profileInstancesForLegacyFlags } from "@/lib/policy/profiles/legacy-flags";
import { TargetFloorError, TargetSaveRefusedError } from "@/lib/targets/client";
import { baseInput, makeDeps, makeInput, PEANUT_ONLY, pilot, refuseWith, RULES, SIX,
  USER_ID } from "@/tests/helpers/coloc/lib/onboarding/_harness";

const halal = () => legacyInstanceFromCatalog("halal", "2026-09-01")!;
const rulesDeps = (over: Record<string, unknown>, instances: unknown[] = []) =>
  makeDeps({ readRules: vi.fn(async () => ({ profile: { ...RULES, ...over }, instances: instances as never[] })) });
beforeEach(() => bindAccount(USER_ID));
afterEach(() => { saveStore(defaultStore()); unbindAccount(); });
describe("saveOnboardingPlan", () => {
  it("writes no food that a rule from another phone takes out, at the first save or the next", async () => {
    const d = makeDeps({ persistPlan: vi.fn(async () => {
      const store = defaultStore();
      saveStore({ ...store, settings: { ...store.settings, dietPrefs: { text: "", flags: ["no_peanuts"] } } });
      return { settings: store.settings, constraintsSaved: true, stamp: vi.fn() };
    }) });
    for (let i = 0; i < 2; i += 1) {
      expect(await saveOnboardingPlan(pilot(PEANUT_ONLY), d)).toMatchObject({ ok: false, code: "starter_rules" });
      saveStore(defaultStore());
    }
    expect(d.writeStarter).not.toHaveBeenCalled();
    expect(d.deliverWrites).not.toHaveBeenCalled();
  });
  it("chooses again when another phone swaps one rule for another while the plan is saving", async () => {
    const rule = (flag: string) => {
      const store = defaultStore();
      saveStore({ ...store, settings: { ...store.settings, dietPrefs: { text: "", flags: [flag] } } });
    };
    rule("no_peanuts");
    const d = makeDeps({ persistPlan: vi.fn(async () => {
      rule("vegan");
      return { settings: defaultStore().settings, constraintsSaved: true, stamp: vi.fn() };
    }) });
    expect(await saveOnboardingPlan(pilot(SIX), d)).toMatchObject({ ok: false, code: "starter_rules" });
    expect(d.persistPlan).toHaveBeenCalledOnce();
    expect(d.writeStarter).not.toHaveBeenCalled();
  });
  it("saves no plan when a rule from another phone is already here and takes a picked food out", async () => {
    const store = defaultStore();
    saveStore({ ...store, settings: { ...store.settings, dietPrefs: { text: "", flags: ["no_peanuts"] } } });
    const d = makeDeps();
    expect(await saveOnboardingPlan(pilot(PEANUT_ONLY), d)).toMatchObject({ ok: false, code: "starter_rules" });
    expect(d.persistPlan).not.toHaveBeenCalled();
  });
  it.each([
    ["reads rules once and reuses read", async () => {
      const d = makeDeps(); expect(await saveOnboardingPlan(makeInput(), d)).toEqual({ ok: true });
      expect([d.readRules, d.writeStarter].map((f) => (f as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1]);
      await expect((d.writeStarter as ReturnType<typeof vi.fn>).mock.calls[0][2].freshRules())
        .resolves.toEqual({ profile: RULES, instances: [] });
      expect(d.readRules).toHaveBeenCalledTimes(1);
    }],
    ["skips rules read without starter step", async () => {
      const d = makeDeps(); expect(await saveOnboardingPlan(baseInput(), d)).toEqual({ ok: true });
      expect(d.readRules).not.toHaveBeenCalled(); expect(d.writeStarter).not.toHaveBeenCalled();
      expect(d.persistPlan).toHaveBeenCalledTimes(1); expect(d.deliverWrites).toHaveBeenCalledTimes(1);
    }],
    ["reports uncertified halal Eats", async () => {
      const d = rulesDeps({}, [halal(), ...profileInstancesForLegacyFlags(["no_beef"], "2026-09-01")]);
      expect(await saveOnboardingPlan(pilot({ ...SIX, "ground-beef-90-10-cooked": "eats" }), d))
        .toMatchObject({ ok: false, code: "starter_rules" });
      expect(d.writeStarter).not.toHaveBeenCalled(); expect(d.marksStand).not.toHaveBeenCalled();
      expect(await saveOnboardingPlan(pilot({}), d)).toEqual({ ok: true }); expect(d.writeStarter).not.toHaveBeenCalled();
    }],
    ["allows peanut-free, refuses peanut butter", async () => {
      const d = rulesDeps({}, [legacyInstanceFromCatalog("allergy_peanut", "2026-09-01")!]);
      expect(await saveOnboardingPlan(pilot(SIX), d)).toEqual({ ok: true });
      const res = await saveOnboardingPlan(pilot(PEANUT_ONLY), d);
      expect(res).toMatchObject({ ok: false, code: "starter_rules" });
      expect(res.ok === false && res.error).toMatch(/^Peanut butter.*Go back to Foods/);
    }],
    ["fails closed when rules read fails", async () => {
      const d = makeDeps({ readRules: vi.fn(async () => null) });
      expect((await saveOnboardingPlan(makeInput(), d)).ok).toBe(false); expect(d.writeStarter).not.toHaveBeenCalled();
    }],
    ["retries constraints write once", async () => {
      const d = makeDeps({ persistPlan: vi.fn(async () => ({ settings: baseInput().settings, constraintsSaved: false })),
        retryConstraints: vi.fn(async () => false) });
      expect(await saveOnboardingPlan(baseInput(), d)).toEqual({ ok: false, error: CONSTRAINT_SAVE_WARNING });
      expect(d.retryConstraints).toHaveBeenCalledTimes(1);
    }],
    ["returns sync warning when outbox stalls", async () => {
      const d = makeDeps({ deliverWrites: vi.fn(async () => ({ delivered: false, pending: { userSettings: 1, foodMembership: 0 } })) });
      expect((await saveOnboardingPlan(baseInput(), d)).ok).toBe(false); expect(d.mirrorOnboardedAt).not.toHaveBeenCalled();
    }],
    ["passes safety answers without flags-only retry", async () => {
      const d = makeDeps({ persistPlan: vi.fn(async () => ({ settings: baseInput().settings, constraintsSaved: false, error: "x" })) });
      expect(await saveOnboardingPlan(baseInput({ safety: { pregnancy: "pregnant" } }), d)).toEqual({ ok: false, error: "x" });
      expect((d.persistPlan as ReturnType<typeof vi.fn>).mock.calls[0][4]).toEqual({ pregnancy: "pregnant" });
      expect(d.retryConstraints).not.toHaveBeenCalled(); expect(d.deliverWrites).not.toHaveBeenCalled();
    }],
    ["maps 422 adult_only, 409 rate_not_eligible, 400", async () => {
      const run = (s: number, c: string) => saveOnboardingPlan(baseInput(), refuseWith(new TargetSaveRefusedError(s, c)));
      expect([await run(422, "adult_only"), await run(409, "rate_not_eligible"), await run(400, "bad_request")])
        .toMatchObject([{ ok: false, code: "adult_only" }, { ok: false, code: "rate_not_eligible" },
          { ok: false, error: "save targets failed: 400" }]);
    }],
    ["surfaces floor sentence and profile_required", async () => {
      const msg = "That is below your minimum of 1500 kcal a day. Choose 1500 or more.";
      expect(await saveOnboardingPlan(baseInput(), refuseWith(new TargetFloorError("kcal", "rest", 1500, msg))))
        .toEqual({ ok: false, error: msg });
      expect(await saveOnboardingPlan(baseInput(), refuseWith(new TargetSaveRefusedError(409, "profile_required"))))
        .toMatchObject({ ok: false, error: PROFILE_REQUIRED_ERROR });
    }],
  ])("%s", (_n, fn) => fn());
  it.each([
    ["below-floor ban", { banned_categories: ["poultry", "beef"] }, SIX, /^Chicken breast.*Go back to Foods/],
    ["peanut allergen refusal", { avoid_allergens: ["peanuts"] }, PEANUT_ONLY, undefined],
  ])("starter_rules refusal (%s) writes nothing", async (_n, patch, marks, re) => {
    const d = rulesDeps(patch);
    const res = await saveOnboardingPlan(pilot(marks), d);
    expect(res).toMatchObject({ ok: false, code: "starter_rules" });
    if (re) {
      expect(res.ok === false && res.error).toMatch(re);
      expect(res.ok === false && res.error).not.toBe(STARTER_RULE_CHANGED_ERROR);
    }
    expect(d.writeStarter).not.toHaveBeenCalled(); expect(d.persistPlan).not.toHaveBeenCalled();
    expect(d.deliverWrites).not.toHaveBeenCalled(); expect(d.mirrorOnboardedAt).not.toHaveBeenCalled();
  });
  it.each([
    ["zero-starter pilot", { status: "pilot" as const, marks: {}, plannedCount: 0 }],
    ["legacy 3-meal zero-protein", { status: "legacy" as const, marks: {}, plannedCount: 3 }],
  ])("completes %s without memberships", async (_n, starter) => {
    const d = rulesDeps({}, [halal()]);
    expect(await saveOnboardingPlan(makeInput({ starter }), d)).toEqual({ ok: true });
    expect(d.writeStarter).not.toHaveBeenCalled(); expect(d.persistPlan).toHaveBeenCalledTimes(1);
    expect(d.mirrorOnboardedAt).toHaveBeenCalledTimes(1);
  });
});
