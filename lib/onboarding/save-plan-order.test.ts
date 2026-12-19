// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { createOnboardingState } from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";
import { readFreshStarterRules, saveOnboardingPlan } from "./save-plan";
import { CONSTRAINT_SAVE_WARNING } from "@/lib/profile/onboarding-client";
import { STARTER_RULE_CHANGED_ERROR } from "@/lib/foods/starter-client";
import { TargetSaveRefusedError } from "@/lib/targets/client";
import { AdultOnlyError } from "@/lib/profile/rate-eligibility";
import { baseInput, makeDeps, makeInput, pilot, RULES, SIX, USER_ID } from "@/tests/helpers/coloc/lib/onboarding/_harness";

const reads = vi.hoisted(() => ({ constraints: vi.fn(), review: vi.fn(), instances: vi.fn() }));
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: reads.constraints }));
vi.mock("@/lib/rule-review-client", () => ({ loadRuleReview: reads.review }));
vi.mock("@/lib/profile/instances-client", () => ({ fetchProfileInstances: reads.instances }));
beforeEach(() => bindAccount(USER_ID));
afterEach(() => unbindAccount());
const eggs = () => ({ ...createOnboardingState(defaultSettings()), flags: ["no_eggs" as const] });
describe("save-plan order & preflight", () => {
  it("runs read, plan, foods, stamp, deliver, mirror and defers stamp", async () => {
    const calls: string[] = []; const d = makeDeps({}, calls);
    expect(await saveOnboardingPlan(makeInput(), d)).toEqual({ ok: true });
    expect(calls).toEqual(["read", "plan", "foods", "stamp", "deliver", "mirror"]);
    expect((d.persistPlan as ReturnType<typeof vi.fn>).mock.calls[0][7]).toEqual({ deferStamp: true });
  });
  it.each([
    ["under 18", () => { throw new AdultOnlyError(); }, "adult_only"],
    ["a held pace", () => { throw new TargetSaveRefusedError(409, "rate_not_eligible"); }, "rate_not_eligible"],
  ])("%s refuses with no starter write or stamp", async (_n, refuse, code) => {
    const calls: string[] = [];
    const d = makeDeps({ persistPlan: vi.fn(async () => { refuse(); throw new Error("unreachable"); }) }, calls);
    expect(await saveOnboardingPlan(makeInput(), d)).toMatchObject({ ok: false, code });
    expect(d.writeStarter).not.toHaveBeenCalled(); expect(d.deliverWrites).not.toHaveBeenCalled();
    expect(calls).not.toContain("foods"); expect(calls).not.toContain("stamp");
  });
  it.each([
    ["safety-condition write fails", { safety: { pregnancy: "pregnant" } },
      { constraintsSaved: false, profileWritten: false as const }, undefined, undefined,
      { ok: false, error: expect.stringContaining("") }],
    ["constraints retry fails", {}, { constraintsSaved: false }, false, undefined, { ok: false, error: CONSTRAINT_SAVE_WARNING }],
    ["food write fails", {}, { constraintsSaved: true }, undefined, "Couldn't save", { ok: false, error: "Couldn't save" }],
    ["rule changed since read", {}, { constraintsSaved: true }, undefined, STARTER_RULE_CHANGED_ERROR,
      { ok: false, code: "starter_rules" }],
  ])("unstamped when %s", async (_n, extra, planRes, retry, foodErr, want) => {
    const stamp = vi.fn(async () => undefined);
    const d = makeDeps({
      persistPlan: vi.fn(async (base) => ({ settings: base, ...planRes, stamp })),
      ...(retry !== undefined ? { retryConstraints: vi.fn(async () => retry) } : {}),
      ...(foodErr ? { writeStarter: vi.fn(async () => { throw new Error(foodErr); }) } : {}),
    });
    expect(await saveOnboardingPlan(makeInput(extra), d)).toMatchObject(want);
    expect(stamp).not.toHaveBeenCalled();
    if (!foodErr) expect(d.writeStarter).not.toHaveBeenCalled();
    else if (foodErr === "Couldn't save") expect(d.deliverWrites).not.toHaveBeenCalled();
  });
  it("failed stamp fails save before drain", async () => {
    const stamp = async () => { throw new Error("stamp failed"); };
    const d = makeDeps({ persistPlan: vi.fn(async (b) => ({ settings: b, constraintsSaved: true, stamp })) });
    expect(await saveOnboardingPlan(makeInput(), d)).toEqual({ ok: false, error: "stamp failed" });
    expect(d.deliverWrites).not.toHaveBeenCalled();
  });
  it("starter-free save stamps once after plan", async () => {
    const calls: string[] = [];
    expect(await saveOnboardingPlan(baseInput(), makeDeps({}, calls))).toEqual({ ok: true });
    expect(calls).toEqual(["plan", "stamp", "deliver", "mirror"]);
  });
  it("hands writeStarter draft allergens and safety conditions", async () => {
    const d = makeDeps();
    expect(await saveOnboardingPlan(makeInput({ onboardingState: eggs(), safety: { pregnancy: "pregnant" } }), d))
      .toEqual({ ok: true });
    const seen = await (d.writeStarter as ReturnType<typeof vi.fn>).mock.calls[0][2].freshRules();
    expect(seen.profile.avoid_allergens).toContain("egg");
    expect(seen.profile.conditions.join(" ").toLowerCase()).toContain("pregnan");
  });
  it.each([
    ["egg-allergy Eats", pilot({ ...SIX, "white-bread": "eats" }, { onboardingState: eggs() }), /White bread/],
    ["pregnancy tuna", pilot({ ...SIX, "tuna-canned-in-water-light": "eats" }, { safety: { pregnancy: "pregnant" } }), undefined],
  ])("withholds %s before writing", async (_n, inp, errRe) => {
    const calls: string[] = [];
    const res = await saveOnboardingPlan(inp, makeDeps({}, calls));
    expect(res).toMatchObject({ ok: false, code: "starter_rules" });
    if (errRe) expect(res.ok === false && res.error).toMatch(errRe);
    expect(calls).toEqual(["read"]);
  });
  it("writes Avoid on withheld food alongside eligible Eats", async () => {
    const d = makeDeps();
    expect(await saveOnboardingPlan(pilot({ ...SIX, "white-bread": "avoid" }, { onboardingState: eggs() }), d)).toEqual({ ok: true });
    const [written] = (d.writeStarter as ReturnType<typeof vi.fn>).mock.calls[0];
    expect([written["white-bread"], written["chicken-breast-roasted"]]).toEqual(["avoid", "eats"]);
  });
  it("writes explicit Avoid marks when all foods withheld", async () => {
    const d = makeDeps({ readRules: vi.fn(async () => ({ profile: { ...RULES, avoid_food_ref_ids: [USER_ID] }, instances: [] })) });
    expect(await saveOnboardingPlan(pilot({ "tofu-firm": "avoid" }), d)).toEqual({ ok: true });
    expect((d.writeStarter as ReturnType<typeof vi.fn>).mock.calls[0].slice(0, 2)).toEqual([{ "tofu-firm": "avoid" }, []]);
  });
  it.each([
    ["settled", { required: false, candidateAllergens: [], candidateCategories: [], rev: 0 }, { profile: RULES, instances: [] }],
    ["review required", { required: true, candidateAllergens: ["soy"], candidateCategories: [], rev: 0 }, null],
    ["review unreadable", null, null],
  ])("readFreshStarterRules returns expected result when %s", async (_n, review, want) => {
    reads.constraints.mockResolvedValue({ profile: RULES, rev: 0 }); reads.review.mockResolvedValue(review);
    reads.instances.mockResolvedValue({ instances: [], catalog: [], legacyProfileIds: [] });
    expect(await readFreshStarterRules({ userId: USER_ID, epoch: 0 } as never)).toEqual(want);
  });
  it("stops save before writing when read refused", async () => {
    const d = makeDeps({ readRules: vi.fn(async () => null) });
    expect((await saveOnboardingPlan(makeInput(), d)).ok).toBe(false);
    expect(d.persistPlan).not.toHaveBeenCalled();
  });
});
