// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { createOnboardingState } from "@/lib/profile/onboarding-state";
import { defaultSettings, loadStore, saveStore } from "@/lib/store";
import type { Food } from "@/lib/foods";
import { starterFood } from "@/lib/foods/starter";
import { persistStarterSelection } from "@/lib/foods/starter-client";
import { safetyConditionEntries } from "@/lib/profile/rate-eligibility";
import { ClassicFoodsGrid } from "./FoodsStep";
import { useOnboardingFoodAccess } from "./useOnboardingFoodAccess";
import { useStarterStep } from "./useStarterStep";
import { ACCOUNT_A, ACCOUNT_B, EMPTY_RULES, pressed, tap } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const TUNA = "tuna-canned-in-water-light";
const membership = vi.hoisted(() => vi.fn(async (...args: unknown[]) => void args));
vi.mock("@/lib/foods/prefs-client", async (o) => ({ ...(await o<typeof import("@/lib/foods/prefs-client")>()), setFoodMembership: membership }));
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
  membership.mockReset().mockResolvedValue(undefined); reads.instances.mockReset().mockResolvedValue({ instances: [], catalog: [], legacyProfileIds: [] });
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
  it("offers no food that a rule saved on another phone takes out, unless it was switched off here", async () => {
    const store = loadStore();
    saveStore({ ...store, settings: { ...store.settings, dietPrefs: { text: "", flags: ["no_eggs"] } } }, { silent: true });
    const eggs = async (userOverrides: Record<string, boolean>) => {
      const { result } = renderHook(() => useStarterStep({ ...createOnboardingState(defaultSettings(), 4), userOverrides }));
      await waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
      let fresh: Awaited<ReturnType<typeof result.current.reread>>;
      await act(async () => { fresh = await result.current.reread(); });
      cleanup();
      return fresh!.some((i) => i.id === "egg-white");
    };
    expect([await eggs({}), await eggs({ no_eggs: false })]).toEqual([false, true]);
    saveStore(store, { silent: true });
  });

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

  it("clears own foods the person took the tick off, and no food that a changed rule took off", async () => {
    const own = [starterFood("egg-whole-large", "eats"), starterFood("olive-oil", "eats"),
      { ...starterFood("banana", "avoid"), note: "hurt on 9/12" }, starterFood(TUNA, "eats"), starterFood("tofu-firm", "eats")];
    saveStore({ ...loadStore(), foods: Object.fromEntries(own.map((f) => [f.id, f])) }, { silent: true });
    const stored = () => Object.fromEntries(Object.values(loadStore().foods).map((f) => [f.id.replace("starter:", ""), f.status]));
    const { result } = renderHook(() => useStarterStep(createOnboardingState(defaultSettings(), 4), true, { savedText: "" }));
    await waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await act(async () => result.current.saveUnticked()); expect(membership).not.toHaveBeenCalled();
    act(() => { for (const id of ["egg-whole-large", "banana", TUNA, "almonds"]) result.current.mark(id, "neutral"); result.current.mark(TUNA, "eats"); });
    reads.constraints.mockResolvedValue({ profile: { ...EMPTY_RULES, avoid_allergens: ["soy"] }, rev: 1 });
    await act(async () => { await result.current.reread(); }); expect(result.current.marks["tofu-firm"]).toBe("neutral");
    await act(async () => result.current.saveUnticked());
    expect(membership.mock.calls.map(([name, status]) => [name, status])).toEqual([[own[0].name, null], [own[2].name, null]]);
    expect(stored()).toEqual({ "egg-whole-large": "neutral", banana: "neutral", "olive-oil": "eats", [TUNA]: "eats", "tofu-firm": "eats" });
    await act(async () => result.current.saveUnticked()); expect(membership).toHaveBeenCalledTimes(2);
  });

  it("keeps an Avoid after a slip on Eat, keeps a mark another device changed, and finishes after a failed write", async () => {
    const own = [starterFood("banana", "avoid"), starterFood("egg-whole-large", "eats"), starterFood("olive-oil", "eats"), starterFood("almonds", "eats")];
    saveStore({ ...loadStore(), foods: Object.fromEntries(own.map((f) => [f.id, f])) }, { silent: true });
    const status = (id: string) => loadStore().foods[`starter:${id}`].status;
    const { result } = renderHook(() => useStarterStep(createOnboardingState(defaultSettings(), 4), true, { savedText: "" }));
    await waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    act(() => result.current.mark("banana", "eats")); act(() => result.current.mark("banana", "neutral"));
    expect(result.current.marks.banana).toBe("avoid");
    act(() => { for (const id of ["egg-whole-large", "olive-oil", "almonds"]) result.current.mark(id, "neutral"); });
    const egg = own[1]; saveStore({ ...loadStore(), foods: { ...loadStore().foods, [egg.id]: { ...egg, status: "avoid", note: "allergic" } } }, { silent: true });
    membership.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("offline"));
    await act(async () => { await expect(result.current.saveUnticked()).rejects.toThrow("offline"); });
    expect([status("banana"), status("egg-whole-large"), status("olive-oil"), status("almonds")]).toEqual(["avoid", "avoid", "neutral", "eats"]);
    await act(async () => result.current.saveUnticked());
    expect([status("banana"), status("egg-whole-large"), status("almonds"), membership.mock.calls.length]).toEqual(["avoid", "avoid", "neutral", 3]);
  });

  it("keeps an un-ticked food in its place, so a double tap changes that food only and the mark can come back", async () => {
    const own = [starterFood("banana", "avoid"), starterFood("blueberries", "avoid"), starterFood("peanut-butter", "avoid"), starterFood("egg-whole-large", "eats")];
    saveStore({ ...loadStore(), foods: Object.fromEntries(own.map((f) => [f.id, f])) }, { silent: true });
    reads.constraints.mockResolvedValue({ profile: { ...EMPTY_RULES, avoid_allergens: ["peanut"] }, rev: 0 });
    let step!: ReturnType<typeof useStarterStep>;
    function Step() {
      step = useStarterStep(createOnboardingState(defaultSettings(), 4), true, { savedText: "" });
      return step.choices && <ClassicFoodsGrid choices={step.choices} marks={step.marks} onMark={step.mark} settled={step.settled} listed={step.listed} />;
    }
    render(<Step />);
    const rows = () => screen.getAllByRole("button", { name: /^Avoid / }).map((b) => b.getAttribute("aria-label"));
    await waitFor(() => expect(rows()).toHaveLength(4)); const before = rows();
    const third = screen.getAllByRole("button", { name: /^Avoid / })[2];
    // The same place on the screen twice, for every kind of row: the second tap brings the saved mark back.
    for (const name of [/^Avoid Banana/, /^Avoid Peanut butter/, /^I eat Egg, whole/]) {
      tap(name); expect([pressed(name), rows()]).toEqual(["false", before]);
      tap(name); expect([pressed(name), rows()]).toEqual(["true", before]);
    }
    expect(third.isConnected).toBe(true);
    await act(async () => step.saveUnticked()); expect(membership).not.toHaveBeenCalled();
    tap(/^Avoid Peanut butter/); await act(async () => step.saveUnticked());
    expect(membership.mock.calls.map(([name, status]) => [name, status])).toEqual([[own[2].name, null]]);
  });

  it("stops when another account signs in between two writes, and leaves its foods alone", async () => {
    const foods = Object.fromEntries([starterFood("egg-whole-large", "eats"), starterFood("olive-oil", "eats")].map((f) => [f.id, f]));
    saveStore({ ...loadStore(), foods }, { silent: true });
    const { result } = renderHook(() => useStarterStep(createOnboardingState(defaultSettings(), 4), true, { savedText: "" }));
    await waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    act(() => { for (const id of ["egg-whole-large", "olive-oil"]) result.current.mark(id, "neutral"); });
    const save = result.current.saveUnticked;
    membership.mockImplementationOnce(async () => { bindAccount(ACCOUNT_B); saveStore({ ...loadStore(), foods }, { silent: true }); });
    await expect(save()).rejects.toBeInstanceOf(AccountChanged);
    expect(membership.mock.calls.map((call) => (call[2] as { account?: { userId: string } }).account?.userId)).toEqual([ACCOUNT_A]);
    expect(loadStore().foods).toEqual(foods);
  });

  it("keeps only a tapped Avoid through a reload: a tapped Eat and an untick are dropped", async () => {
    const { result, rerender } = renderHook(({ prefsText }) =>
      useStarterStep({ ...createOnboardingState(defaultSettings(), 4), prefsText }), { initialProps: { prefsText: "" } });
    const loaded = () => waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await loaded();
    const [off, avoided] = Object.keys(result.current.marks).filter((id) => result.current.marks[id] === "eats" && id !== TUNA);
    act(() => { result.current.mark(off, "neutral"); result.current.mark(avoided, "avoid"); result.current.mark(TUNA, "eats"); });
    rerender({ prefsText: "quick dinners" }); await loaded();
    expect([result.current.marks[off], result.current.marks[avoided], result.current.marks[TUNA], result.current.listed])
      .toEqual(["eats", "avoid", "eats", [avoided]]);
    rerender({ prefsText: "I hate tuna" }); await loaded();
    expect([result.current.marks[avoided], result.current.marks[TUNA]]).toEqual(["avoid", "avoid"]);
  });

  it("does not let a tapped Eat hide an Avoid that the new text says, over a saved tuna with no mark", async () => {
    const tuna = { ...starterFood(TUNA, "eats"), status: "neutral" as const };
    saveStore({ ...loadStore(), foods: { [tuna.id]: tuna } }, { silent: true });
    const { result, rerender } = renderHook(({ prefsText }) =>
      useStarterStep({ ...createOnboardingState(defaultSettings(), 4), prefsText }), { initialProps: { prefsText: "" } });
    const loaded = () => waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await loaded();
    act(() => result.current.mark(TUNA, "eats"));
    rerender({ prefsText: "I hate tuna" }); await loaded();
    expect(result.current.marks[TUNA]).not.toBe("eats");
    saveStore({ ...loadStore(), foods: {} }, { silent: true });
  });

  it("does not put a kept neutral over a newer Avoid from the text", async () => {
    const { result, rerender } = renderHook(({ prefsText }) =>
      useStarterStep({ ...createOnboardingState(defaultSettings(), 4), prefsText }), { initialProps: { prefsText: "" } });
    const loaded = () => waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await loaded();
    act(() => result.current.mark(TUNA, "eats")); act(() => result.current.mark(TUNA, "neutral"));
    rerender({ prefsText: "I hate tuna" }); await loaded();
    expect(result.current.marks[TUNA]).toBe("avoid");
  });

  it("does not delete a newer saved Avoid because the food was unticked before the list reloaded", async () => {
    const own = starterFood("peanut-butter", "eats");
    saveStore({ ...loadStore(), foods: { [own.id]: own } }, { silent: true });
    const { result } = renderHook(() => useStarterStep(createOnboardingState(defaultSettings(), 4), true, { savedText: "" }));
    const loaded = () => waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await loaded();
    act(() => result.current.mark("peanut-butter", "neutral"));
    saveStore({ ...loadStore(), foods: { [own.id]: { ...own, status: "avoid" } } }, { silent: true });
    act(() => result.current.retry()); await loaded();
    await act(async () => result.current.saveUnticked());
    expect([result.current.marks["peanut-butter"], loadStore().foods[own.id].status, membership.mock.calls.length])
      .toEqual(["avoid", "avoid", 0]);
  });

  it("forgets an untick when another phone has saved the food since, so the newer Eat is not deleted", async () => {
    const { result } = renderHook(() => useStarterStep(createOnboardingState(defaultSettings(), 4), true, { savedText: "" }));
    const loaded = () => waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await loaded();
    const id = Object.keys(result.current.marks).find((key) => result.current.marks[key] === "eats")!;
    act(() => result.current.mark(id, "neutral"));
    const food = starterFood(id, "eats");
    saveStore({ ...loadStore(), foods: { [food.id]: food } }, { silent: true });
    act(() => result.current.retry()); await loaded();
    await act(async () => result.current.saveUnticked());
    expect([result.current.marks[id], loadStore().foods[food.id].status, membership.mock.calls.length]).toEqual(["eats", "eats", 0]);
  });

  it("drops the row of a tapped Eat that a newer rule takes out", async () => {
    saveStore({ ...loadStore(), foods: {} }, { silent: true });
    const { result } = renderHook(() => useStarterStep(createOnboardingState(defaultSettings(), 4)));
    const loaded = () => waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await loaded();
    act(() => { result.current.mark("tofu-firm", "eats"); result.current.mark("peanut-butter", "eats"); });
    act(() => result.current.mark("peanut-butter", "neutral"));
    reads.constraints.mockResolvedValue({ profile: { ...EMPTY_RULES, avoid_allergens: ["soy", "peanut"] }, rev: 1 });
    act(() => result.current.retry()); await loaded();
    expect([result.current.marks["tofu-firm"] ?? "neutral", result.current.listed]).toEqual(["neutral", []]);
  });

  it("drops an untick at a reload, so an Eat that another phone saved again is not deleted", async () => {
    const own = [starterFood("egg-whole-large", "eats")];
    saveStore({ ...loadStore(), foods: Object.fromEntries(own.map((f) => [f.id, f])) }, { silent: true });
    const { result } = renderHook(() => useStarterStep(createOnboardingState(defaultSettings(), 4), true, { savedText: "" }));
    const loaded = () => waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await loaded();
    act(() => result.current.mark("egg-whole-large", "neutral"));
    // Removed and added again elsewhere: the mark reads the same here.
    act(() => result.current.retry()); await loaded();
    await act(async () => result.current.saveUnticked());
    expect([result.current.marks["egg-whole-large"], membership.mock.calls.length]).toEqual(["eats", 0]);
  });

  it("keeps an untick when a rule from another phone arrives, because that does not reload the list", async () => {
    const own = starterFood("egg-whole-large", "eats");
    const store = { ...loadStore(), foods: { [own.id]: own } };
    saveStore(store, { silent: true });
    const { result, rerender } = renderHook(() => useStarterStep(createOnboardingState(defaultSettings(), 4), true, { savedText: "" }));
    await waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    act(() => result.current.mark("egg-whole-large", "neutral"));
    saveStore({ ...store, settings: { ...store.settings, dietPrefs: { text: "", flags: ["no_shellfish"] } } }, { silent: true });
    rerender();
    await waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await act(async () => result.current.saveUnticked());
    expect(loadStore().foods[own.id].status).toBe("neutral");
    saveStore({ ...loadStore(), settings: store.settings }, { silent: true });
  });

  it("does not carry the taps of one account to another", async () => {
    const { result, rerender } = renderHook(({ prefsText }) =>
      useStarterStep({ ...createOnboardingState(defaultSettings(), 4), prefsText }), { initialProps: { prefsText: "" } });
    const loaded = () => waitFor(() => expect(result.current.choices?.length).toBeGreaterThan(0));
    await loaded();
    act(() => result.current.mark(TUNA, "avoid"));
    bindAccount(ACCOUNT_B); rerender({ prefsText: "quick dinners" }); await loaded();
    expect([result.current.marks[TUNA] === "avoid", result.current.listed]).toEqual([false, []]);
  });
});
