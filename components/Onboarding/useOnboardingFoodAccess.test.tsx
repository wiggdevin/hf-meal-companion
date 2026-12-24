// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { createOnboardingState } from "@/lib/profile/onboarding-state";
import { defaultSettings, loadStore, saveStore } from "@/lib/store";
import type { Food } from "@/lib/foods";
import { starterFood } from "@/lib/foods/starter";
import { persistStarterSelection } from "@/lib/foods/starter-client";
import { safetyConditionEntries } from "@/lib/profile/rate-eligibility";
import { useOnboardingFoodAccess } from "./useOnboardingFoodAccess";
import { useStarterStep } from "./useStarterStep";
import { ACCOUNT_A, ACCOUNT_B, EMPTY_RULES } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const TUNA = "tuna-canned-in-water-light";
const reads = vi.hoisted(() => ({ access: vi.fn(), review: vi.fn(), constraints: vi.fn(), instances: vi.fn() }));
vi.mock("@/lib/device/account", async (o) => ({ ...(await o<typeof import("@/lib/device/account")>()), accountFetch: reads.access }));
vi.mock("@/lib/rule-review-client", () => ({ loadRuleReview: reads.review }));
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: reads.constraints }));
vi.mock("@/lib/profile/instances-client", () => ({ fetchProfileInstances: reads.instances }));
const res = (body: unknown) => new Response(JSON.stringify(body));

beforeEach(() => {
  bindAccount(ACCOUNT_A); reads.access.mockReset();
  reads.review.mockReset().mockResolvedValue({ required: false, candidateAllergens: [], candidateCategories: [], rev: 0 });
  reads.constraints.mockReset().mockResolvedValue({ profile: EMPTY_RULES, rev: 0 });
  reads.instances.mockReset().mockResolvedValue({ instances: [], catalog: [], legacyProfileIds: [] });
});
afterEach(() => { cleanup(); unbindAccount(); });

describe("useOnboardingFoodAccess", () => {
  it.each([
    [{ enabled: true }, "pilot", 1, 1], [{ enabled: false }, "legacy", 0, 0], [{}, "unavailable", 0, 0],
  ] as const)("maps %j -> %s (review=%d, constraints=%d)", async (body, status, revCalls, cCalls) => {
    reads.access.mockResolvedValue(res(body));
    const { result } = renderHook(() => useOnboardingFoodAccess(null));
    expect(result.current.status).toBe("checking");
    await waitFor(() => expect(result.current.status).toBe(status));
    expect([reads.review.mock.calls.length, reads.constraints.mock.calls.length]).toEqual([revCalls, cCalls]);
    if (status === "pilot") {
      expect(reads.access).toHaveBeenCalledWith(expect.objectContaining({ userId: expect.any(String) }),
        "/api/recipes/access", { cache: "no-store" }, { budget: "prefs" });
    }
  });

  it("observes revocation on revalidate, fails closed on account switch, and holds for review", async () => {
    reads.access.mockResolvedValueOnce(res({ enabled: true })).mockResolvedValueOnce(res({ enabled: false }));
    const { result } = renderHook(() => useOnboardingFoodAccess(null));
    await waitFor(() => expect(result.current.status).toBe("pilot"));
    await act(async () => expect(await result.current.revalidate()).toBe("legacy"));
    expect([result.current.status, reads.access.mock.calls.length]).toEqual(["legacy", 2]);
    cleanup(); reads.access.mockReset(); reads.review.mockClear();
    let finish!: (r: Response) => void;
    reads.access.mockResolvedValueOnce(res({ enabled: true })).mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const r2 = renderHook(() => useOnboardingFoodAccess(null));
    await waitFor(() => expect(r2.result.current.status).toBe("pilot"));
    let pending!: Promise<string>; act(() => { pending = r2.result.current.revalidate(); });
    bindAccount(ACCOUNT_B); finish(res({ enabled: true }));
    await act(async () => expect(await pending).toBe("unavailable"));
    expect([r2.result.current.status, reads.review.mock.calls.length]).toEqual(["checking", 1]);
    cleanup(); bindAccount(ACCOUNT_A); reads.access.mockImplementation(async () => res({ enabled: true }));
    const initial = createOnboardingState(defaultSettings());
    const r3 = renderHook(({ step }) => useOnboardingFoodAccess({ ...initial, step, flags: step === 4 ? ["vegetarian"] : [] }),
      { initialProps: { step: 3 } });
    await waitFor(() => expect(r3.result.current.status).toBe("pilot"));
    reads.review.mockResolvedValue({ required: true, candidateAllergens: [], candidateCategories: [], rev: 1 });
    r3.rerender({ step: 4 }); expect(r3.result.current.status).toBe("checking");
    await waitFor(() => expect(r3.result.current.status).toBe("review"));
  });
});

describe("useStarterStep", () => {
  it("stays idle when disabled, retains marks across steps, rereads exclusions/pending safety, and projects flags", async () => {
    const initial = createOnboardingState(defaultSettings(), 4);
    const idle = renderHook(() => useStarterStep(initial, false));
    expect([idle.result.current.choices, idle.result.current.marks]).toEqual([null, {}]);
    expect([reads.constraints.mock.calls.length, reads.review.mock.calls.length, reads.instances.mock.calls.length]).toEqual([0, 0, 0]);
    cleanup();
    const { result, rerender } = renderHook(({ step }) => useStarterStep({ ...initial, step }), { initialProps: { step: 4 } });
    await waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    act(() => result.current.mark("tofu-firm", "avoid"));
    rerender({ step: 5 }); expect(result.current.marks["tofu-firm"]).toBe("avoid");
    rerender({ step: 4 }); expect([result.current.marks["tofu-firm"], reads.constraints.mock.calls.length]).toEqual(["avoid", 1]);
    act(() => result.current.mark("tofu-firm", "eats"));
    reads.constraints.mockResolvedValue({ profile: { ...EMPTY_RULES, avoid_allergens: ["soy"] }, rev: 1 });
    let fresh: Awaited<ReturnType<typeof result.current.reread>>;
    await act(async () => { fresh = await result.current.reread(); });
    expect([fresh!.some((i) => i.id === "tofu-firm"), result.current.choices?.some((i) => i.id === "tofu-firm")]).toEqual([false, false]);
    expect(result.current.marks["tofu-firm"]).not.toBe("eats");
    cleanup(); reads.constraints.mockResolvedValue({ profile: EMPTY_RULES, rev: 0 });
    const pregnant = safetyConditionEntries({ pregnancy: "pregnant" });
    const r2 = renderHook(({ pendingConditions }: { pendingConditions: string[] }) =>
      useStarterStep(initial, true, { pendingConditions }), { initialProps: { pendingConditions: [] as string[] } });
    await waitFor(() => expect(r2.result.current.choices?.some((i) => i.id === TUNA)).toBe(true));
    await act(async () => { fresh = await r2.result.current.reread(); }); expect(fresh!.some((i) => i.id === TUNA)).toBe(true);
    await act(async () => { fresh = await r2.result.current.reread(pregnant); }); expect(fresh!.some((i) => i.id === TUNA)).toBe(false);
    r2.rerender({ pendingConditions: pregnant });
    await waitFor(() => expect(r2.result.current.choices?.some((i) => i.id === TUNA)).toBe(false));
    cleanup();
    const r3 = renderHook(() => useStarterStep({ ...initial, flags: ["no_eggs"] }));
    await waitFor(() => expect(r3.result.current.choices?.length).toBeGreaterThan(0));
    expect([r3.result.current.choices?.some((i) => i.id === "white-bread"),
      r3.result.current.choices?.some((i) => i.id === TUNA)]).toEqual([false, false]);
  });

  it("ticks only the foods of an account that finished setup, and starts from suggestions when it has none", async () => {
    const own = [starterFood("egg-whole-large", "eats"), starterFood("tofu-firm", "avoid"),
      { ...starterFood("egg-white", "eats"), id: "own", name: "My own granola" }];
    const keep = (foods: Food[]) => saveStore({ ...loadStore(), foods: Object.fromEntries(foods.map((f) => [f.id, f])) }, { silent: true });
    const ticks = (marks: object) => Object.entries(marks).filter(([, m]) => m === "eats").map(([id]) => id);
    const open = async (text: string, savedText: string | undefined) => {
      cleanup();
      const { result } = renderHook(() => useStarterStep({ ...createOnboardingState(defaultSettings(), 4), prefsText: text }, true, { savedText }));
      await waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
      return result;
    };
    keep(own);
    const steady = await open("I love salmon", "I love salmon");
    expect([steady.current.settled, ticks(steady.current.marks), steady.current.marks["tofu-firm"], steady.current.changes])
      .toEqual([true, ["egg-whole-large"], "avoid", {}]);
    act(() => steady.current.mark(TUNA, "eats"));
    expect(steady.current.changes).toEqual({ [TUNA]: "eats" });
    const write = vi.fn(async () => {});
    await persistStarterSelection(steady.current.changes, steady.current.choices!.filter((i) => i.id === TUNA),
      { existing: () => loadStore().foods, mark: write, save: () => {} });
    expect(write.mock.calls.map(([food]: unknown[]) => (food as { id: string }).id)).toEqual([`starter:${TUNA}`]);
    // Only a food named in the new part of the text is picked from it.
    expect((await open("I love salmon and I love tuna", "I love salmon")).current.changes).toEqual({ [TUNA]: "eats" });

    // First setup, and an account that skipped setup: suggestions as before, even when it only has a food on Avoid.
    const first = await open("", undefined); expect([first.current.settled, ticks(first.current.changes).length > 10]).toEqual([false, true]);
    keep([starterFood("tofu-firm", "avoid")]);
    const skipped = await open("", ""); expect([skipped.current.settled, ticks(skipped.current.changes).length > 10]).toEqual([false, true]);
  });
});
