// @vitest-environment jsdom
/** `useSettingsController` / `useSettingsWrite`: tap order, save persistence, floor refusals, pin captions. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { TargetsResponse } from "@/lib/api-types";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { deriveTargetRevision } from "@/lib/profile/derive";
import type { TargetEligibility } from "@/lib/profile/rate-eligibility";
import { todayIso } from "@/lib/settings/date";
import { defaultSettings } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { TargetFloorError } from "@/lib/targets/refusal";
import type { Settings, Store, TargetRevision } from "@/lib/types";

const gates = vi.hoisted(() => ({ list: [] as { go: () => void }[], hold: false }));
const state = vi.hoisted(() => ({
  store: null as unknown as Store, targetState: { target: null } as unknown,
  sent: [] as unknown[], posted: null as unknown, failure: null as unknown, acct: null as unknown, fromRow: null as Store | null, isCurrent: true,
}));
const runAsync = async <T,>(fn: () => T): Promise<T> => fn();
const held = <T,>(fn: () => T): Promise<T> => gates.hold
  ? new Promise<T>((res, rej) => { gates.list.push({ go: () => { void runAsync(fn).then(res, rej); } }); }) : runAsync(fn);
vi.mock("@/lib/store", async (orig) => ({ ...(await orig<typeof import("@/lib/store")>()), loadStore: () => state.store,
  saveStore: (next: Store) => { state.store = next; }, saveStoreFor: (_h: unknown, next: Store) => { state.store = next; } }));
vi.mock("@/lib/coach/apply-profile", () => ({
  applySetTargets: (action: { proteinG?: number }) => held(() => {
    if (state.failure) throw state.failure;
    state.sent.push(["pin", action.proteinG ?? null, state.store.settings.trainingWeekdays ?? []]);
    state.store = { ...state.store, settings: { ...state.store.settings, proteinG: action.proteinG ?? 0 } };
    return { ok: true };
  }),
  applyUpdateProfile: ({ trainingWeekdays }: { trainingWeekdays?: number[] }) => held(() => {
    if (state.failure) throw state.failure;
    state.sent.push(["profile", state.store.settings.proteinG, trainingWeekdays]);
    state.store = { ...state.store, settings: { ...state.store.settings, trainingWeekdays } };
    return { status: "applied", ok: true };
  }),
  syncProfileSettings: async () => {},
}));
vi.mock("@/lib/agent-prefs-client", () => ({ readAgentPrefs: async () => state.fromRow, saveAgentPrefs: async (patch: object) => {
  state.store = { ...state.store, settings: { ...state.store.settings, dietPrefs: { flags: [], ...patch } } }; return state.store;
} }));
vi.mock("@/lib/health-client", () => ({ fetchDaily: async () => ({ days: [] }) }));
vi.mock("@/lib/targets/client", () => ({ fetchTargetState: async () => state.targetState }));
vi.mock("@/lib/estimator-client", async (orig) => ({ ...(await orig<typeof import("@/lib/estimator-client")>()),
  postTargets: (req: { tag: string }) => held(() => {
    if (state.failure) throw state.failure;
    return state.posted ?? { tag: req.tag, resolved: {
      training: { kcal: 2400, protein: 150, carbs: 250, fat: 70 }, rest: { kcal: 2000, protein: 150, carbs: 180, fat: 65 } } };
  }),
}));
vi.mock("@/lib/device/account", async (orig) => ({ ...(await orig<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => state.acct, isCurrent: (h: unknown) => state.isCurrent && h === state.acct }));
vi.mock("@/lib/profile/cuisines-client", () => ({ savePlaceSetting: async () => {} }));
vi.mock("@/lib/profile/taste-enabled-client", () => ({ readTasteChipsEnabled: async () => "disabled" }));

const { useSettingsController } = await import("@/components/settings/use-settings-controller");
const { useSettingsWrite } = await import("@/components/settings/use-settings-write");
type Ctrl = NonNullable<ReturnType<typeof useSettingsController>>;
afterEach(() => {
  gates.hold = false; gates.list.forEach((gate) => gate.go()); // The line of saves outlives a test, like it outlives a screen.
  cleanup(); unbindAccount(); gates.list = []; state.sent = []; state.targetState = { target: null };
  state.posted = null; state.failure = null; state.acct = null; state.isCurrent = true; state.fromRow = null;
});
const step = async (n: number) => {
  await waitFor(() => expect(gates.list).toHaveLength(n));
  await act(async () => { gates.list[n - 1].go(); });
};
const mount = async (settings: Settings = { ...defaultSettings(), proteinG: 140 }) => {
  state.store = { settings } as unknown as Store;
  const { result } = renderHook(() => useSettingsController());
  await waitFor(() => expect(result.current).not.toBeNull());
  return result;
};
const mountHeld = async () => { const r = await mount(); gates.hold = true; return r; };

describe("UI audit r1: tap order", () => {
  it.each([
    ["protein pin keeps the last tap", (c: Ctrl) => c.setProteinG(155), 155],
    ["reset waits behind a stepper tap so reset wins", (c: Ctrl) => c.resetTargets(), 0],
  ])("%s", async (_, second, expected) => {
    const result = await mountHeld();
    act(() => { result.current!.setProteinG(150); });
    act(() => { second(result.current!); });
    await step(1); await step(2);
    await waitFor(() => expect(result.current!.store!.settings.proteinG).toBe(expected));
  });
  it("keeps a meal time that the coach set while the page was open", async () => {
    const result = await mount();
    state.store = { ...state.store, settings: { ...state.store.settings, slotTimes: { "meal-4": "19:00" } } };
    act(() => { result.current!.setSlotTime("meal-2", "13:00"); }); expect(state.store.settings.slotTimes).toEqual({ "meal-4": "19:00", "meal-2": "13:00" });
    act(() => { result.current!.setSlotTime("meal-4", null); }); expect(state.store.settings.slotTimes).toEqual({ "meal-2": "13:00" });
  });
  it("saves pins and profile edits one after another, each on top of the last", async () => {
    const result = await mountHeld();
    act(() => { result.current!.setProteinG(150); });
    act(() => { void result.current!.writeProfile({ trainingWeekdays: [1] }); result.current!.setProteinG(155); });
    await step(1); await step(2); await step(3);
    expect(state.sent).toEqual([["pin", 150, []], ["profile", 150, [1]], ["pin", 155, [1]]]);
    await waitFor(() => expect(result.current!.store!.settings).toMatchObject({ proteinG: 155, trainingWeekdays: [1] }));
    expect(result.current!.saveError).toBeNull();
  });
  it("hands a failed profile edit to its caller and still runs the next save", async () => {
    const result = await mount();
    state.failure = new Error("offline");
    await act(async () => { await expect(result.current!.writeProfile({ trainingWeekdays: [1] })).rejects.toThrow("offline"); });
    state.failure = null;
    act(() => { result.current!.setProteinG(150); });
    await waitFor(() => expect(result.current!.store!.settings.proteinG).toBe(150));
    expect(state.sent).toEqual([["pin", 150, []]]);
  });
  it("drops a profile edit still waiting when the account changes", async () => {
    const result = await mountHeld();
    state.acct = bindAccount("11111111-1111-4111-8111-111111111111");
    act(() => { result.current!.setProteinG(150); });
    let edit!: Promise<unknown>;
    act(() => { edit = result.current!.writeProfile({ trainingWeekdays: [1] }); });
    await waitFor(() => expect(gates.list).toHaveLength(1));
    unbindAccount(); state.acct = bindAccount("22222222-2222-4222-8222-222222222222");
    await step(1);
    await act(async () => { await edit; });
    expect(state.sent).toEqual([["pin", 150, []]]);
  });
  it.each<[string, (c: Ctrl) => void]>([
    ["calories", (c) => c.setTrainingKcal(2100)], ["protein", (c) => c.setProteinG(170)], ["a reset", (c) => c.resetTargets()],
    ["a new split", (c) => c.saveTargets({ tag: "split" } as never)], ["a profile edit", (c) => { void c.writeProfile({ trainingWeekdays: [1] }); }],
  ])("never saves %s of one person for the next one, who signs in while a slow save is ahead of it", async (_, edit) => {
    state.acct = { userId: "first" }; const result = await mountHeld();
    act(() => { result.current!.setProteinG(150); });
    act(() => { edit(result.current!); });
    await waitFor(() => expect(gates.list).toHaveLength(1));
    state.acct = { userId: "second" };
    await step(1); await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    expect([gates.list.length, state.sent, result.current!.saveError]).toEqual([1, [["pin", 150, []]], null]);
  });
  it("ignores a second Save tap while the first targets save is in flight", async () => {
    const result = await mountHeld();
    act(() => { result.current!.saveTargets({ tag: "first" } as never); });
    expect(result.current!.targetSaving).toBe(true);
    act(() => { result.current!.saveTargets({ tag: "second" } as never); });
    await step(1);
    await waitFor(() => expect((result.current!.targets as unknown as { tag: string }).tag).toBe("first"));
    expect([result.current!.targetSaving, gates.list.length]).toEqual([false, 1]);
  });
  it("builds optimistic stepper taps on top of one another before saves settle", async () => {
    const result = await mountHeld();
    act(() => { result.current!.setProteinG(145); });
    expect([result.current!.shownProteinG, result.current!.targetsPending]).toEqual([145, true]);
    act(() => { result.current!.setTrainingKcal(2050); });
    act(() => { result.current!.setTrainingKcal(2100); });
    expect([result.current!.shownTrainingKcal, result.current!.targetsPending]).toEqual([2100, true]);
    await step(1);
    await waitFor(() => expect(gates.list).toHaveLength(2));
    expect(result.current!.shownTrainingKcal).toBe(2100);
    await act(async () => { gates.list[1].go(); });
    await step(3);
    await waitFor(() => expect(result.current!.targetsPending).toBe(false));
  });
  it("sends a section's edits one after another, in tap order", async () => {
    gates.hold = true;
    const sent: string[] = [];
    const { result } = renderHook(() => useSettingsWrite<string>((patch) => held(() => { sent.push(patch); })));
    act(() => { result.current.write("first"); result.current.write("second"); });
    await step(1); await step(2);
    expect(sent).toEqual(["first", "second"]);
  });
});

describe("How the agent talks", () => {
  it("is saved while a target save is still on its way", async () => {
    const result = await mountHeld();
    await act(async () => { result.current!.setProteinG(155); });
    await act(async () => { await result.current!.writeAgent({ agentStyle: "direct" }); });
    expect([result.current!.settings.dietPrefs, state.sent]).toEqual([{ flags: [], agentStyle: "direct" }, []]);
  });
  it("is taken from the synced settings when the copy on the phone does not have it", async () => {
    state.fromRow = { settings: { ...defaultSettings(), dietPrefs: { flags: [], agentStyle: "teacher" } } } as unknown as Store;
    const result = await mount();
    await waitFor(() => expect(result.current!.settings.dietPrefs).toEqual({ flags: [], agentStyle: "teacher" }));
  });
});

describe("Settings saveTargets", () => {
  const id = (n: string) => `00000000-0000-4000-8000-00000000002${n}`;
  const rev = (n: string, effectiveFrom: string, kcal: number): TargetRevision => ({
    id: id(n), revision: 2, source: "manual", effectiveFrom,
    training: { kcal, protein: 120, carbs: 228, fat: 80 }, rest: { kcal: kcal - 300, protein: 120, carbs: 153, fat: 80 },
    pins: { trainingKcal: null, restKcal: null, proteinG: null },
    inputs: { effectiveDate: effectiveFrom, weightKg: 60, weightSource: "weigh-in",
      trainingWeekdays: [1], activity: "moderate", goal: "recomp", formulaName: "profile-energy-v1" },
  }) as TargetRevision;
  const req = { mode: "grams", effectiveFrom: "2020-01-01", kcalTrain: 2400, kcalRest: 2100 } as never;
  const save = async (revision: TargetRevision, acct: unknown = null, leaves = false) => {
    state.acct = acct; state.targetState = { status: "needs_profile", target: null };
    state.posted = { id: revision.id, mode: "grams", raisedToFloor: false,
      resolved: { training: revision.training, rest: revision.rest }, revision };
    const hook = await mount(defaultSettings());
    const before = state.store; const synced = vi.fn(); gates.hold = leaves;
    window.addEventListener(SYNCED_EVENT, synced);
    act(() => { hook.current!.saveTargets(req); });
    if (leaves) { await waitFor(() => expect(gates.list).toHaveLength(1)); state.isCurrent = false; await step(1); }
    await waitFor(() => expect(hook.current!.targetSaving).toBe(false));
    window.removeEventListener(SYNCED_EVENT, synced);
    return { synced, hook, before };
  };
  it("persists the saved revision and dispatches SYNCED_EVENT", async () => {
    const { synced, hook } = await save(rev("1", "2020-01-01", 2100));
    expect([state.store.settings.activeTargetProfile?.training.kcal,
      hook.current!.settings.activeTargetProfile?.training.kcal]).toEqual([2100, 2100]);
    expect(synced).toHaveBeenCalledTimes(1);
  });
  it("keeps a future-dated revision in history, not as the current cache", async () => {
    const { synced } = await save(rev("2", "2999-01-01", 2500));
    expect(state.store.settings.activeTargetProfile?.training.kcal).not.toBe(2500);
    expect(state.store.settings.targetHistory?.map((r) => r.id)).toContain(id("2"));
    expect(synced).toHaveBeenCalledTimes(1);
  });
  it("writes nothing when the account changed while the POST was in flight", async () => {
    const { synced, before } = await save(rev("3", "2020-01-01", 2100), { id: "a" }, true);
    expect(state.store).toBe(before); expect(synced).not.toHaveBeenCalled();
  });
});

describe("The numbers right after a save", () => {
  it("are the saved ones at once, also when the read that follows fails", async () => {
    const result = await mount();
    state.targetState = { target: { resolved: { training: { kcal: 2400 }, rest: { kcal: 2000 } } } };
    await act(async () => { result.current!.retryTargets(); });
    await waitFor(() => expect(result.current!.shownTrainingKcal).toBe(2400));
    state.targetState = Promise.reject(new Error("offline")); (state.targetState as Promise<never>).catch(() => {});
    state.store = { ...state.store, settings: { ...state.store.settings,
      activeTargetProfile: { training: { kcal: 2450 }, rest: { kcal: 2000 } } as Settings["activeTargetProfile"] } };
    await act(async () => { result.current!.setTrainingKcal(2450); });
    await waitFor(() => expect(result.current!.targetsPending).toBe(false));
    expect([result.current!.shownTrainingKcal, result.current!.saveError]).toEqual([2450, null]);
  });
});

describe("Settings target refusals", () => {
  const SENTENCE = "That is less than your minimum of 140 g of protein a day. Choose 140 g or more.";
  const GENERIC = "Couldn't save your targets — try again when you have a connection.";
  const req = { mode: "grams" as const, effectiveFrom: "2026-09-19",
    kcalTrain: 1500, kcalRest: 1500, grams: { proteinG: 60, fatG: 50, carbG: 200 } };
  it.each([
    ["stepper pin", (c: Ctrl) => c.setProteinG(60)],
    ["grams or percent save", (c: Ctrl) => c.saveTargets(req)],
    ["reset", (c: Ctrl) => c.resetTargets()],
  ])("shows the server sentence for a refused %s", async (label, run) => {
    const result = await mount();
    state.failure = new TargetFloorError("protein", "training", 140, SENTENCE);
    act(() => { run(result.current!); });
    await waitFor(() => expect(result.current!.saveError).toBe(SENTENCE));
    if (label === "grams or percent save") expect(result.current!.targetSaving).toBe(false);
  });
  it("keeps the connection line for any other failure", async () => {
    const result = await mount();
    state.failure = new TypeError("network lost");
    act(() => { result.current!.saveTargets(req); });
    await waitFor(() => expect(result.current!.saveError).toBe(GENERIC));
    state.failure = new Error("save targets failed: 500");
    act(() => { result.current!.setProteinG(150); });
    await waitFor(() => expect(result.current!.saveError).toBe(GENERIC));
  });
});

describe("the Settings pin caption (browser walk E2E-5)", () => {
  const profile: Settings = { ...defaultSettings(), sex: "male", birthYear: 1990, heightCm: 180, weightKg: 81.6,
    activityLevel: "moderate", goal: "maintain", goalRateBpWeek: 0, trainingWeekdays: [1, 3, 5] };
  const derive = (settings: Settings, eligibility?: TargetEligibility) => deriveTargetRevision({
    settings, latestWeighInKg: null, today: todayIso(), trainingWeekdays: settings.trainingWeekdays ?? [], eligibility });
  it.each([
    ["never shows the pinned number as the plan", undefined,
      (p: TargetRevision) => ({ restKcal: p.rest.kcal + 100, proteinG: p.training.protein + 20, changedAt: new Date().toISOString() }),
      { trainingCaption: null, restCaption: "Changed today by you.", proteinCaption: "Changed today by you." }],
    ["names no plan number during a kidney hold", { holds: ["kidney"], minor: false } satisfies TargetEligibility,
      (p: TargetRevision) => ({ proteinG: p.training.protein - 10 }),
      { trainingCaption: null, restCaption: null, proteinCaption: "Pinned by you." }],
  ])("%s", async (_, eligibility, patch, expected) => {
    const settings = { ...profile, ...patch(derive(profile, eligibility)) };
    const revision = { ...derive(settings, eligibility), id: "target-2" };
    state.targetState = { target: { id: "target-2", mode: "grams", raisedToFloor: false,
      resolved: { training: revision.training, rest: revision.rest }, revision } satisfies TargetsResponse };
    const result = await mount(settings);
    await waitFor(() => expect(result.current?.targetsStatus).toBe("ready"));
    const { trainingCaption, restCaption, proteinCaption } = result.current!;
    expect({ trainingCaption, restCaption, proteinCaption }).toEqual(expected);
  });
});

describe("A save that lands after the person moved to another settings screen", () => {
  const leaveMidSave = async () => {
    state.store = { settings: { ...defaultSettings(), proteinG: 140 } } as unknown as Store;
    const { result, unmount } = renderHook(() => useSettingsController());
    await waitFor(() => expect(result.current).not.toBeNull());
    gates.hold = true;
    await act(async () => { void result.current!.writeProfile({ trainingWeekdays: [1, 3] }).catch(() => {}); });
    unmount();
    const next = renderHook(() => useSettingsController()).result;
    await waitFor(() => expect(next.current).not.toBeNull());
    return next;
  };
  it("shows the new settings and reads the targets again", async () => {
    const next = await leaveMidSave();
    expect([next.current!.settings.trainingWeekdays, next.current!.trainingResolved]).toEqual([null, null]);
    state.targetState = { target: { resolved: { training: { kcal: 2700 }, rest: { kcal: 2300 } } } };
    await step(1);
    await waitFor(() => expect([next.current!.settings.trainingWeekdays, next.current!.trainingResolved]).toEqual([[1, 3], { kcal: 2700 }]));
    expect(next.current!.saveError).toBeNull();
  });
  it("says so when it failed, and sends a new edit after it", async () => {
    const next = await leaveMidSave();
    await act(async () => { next.current!.setProteinG(155); });
    state.failure = new Error("offline"); await step(1); state.failure = null;
    await waitFor(() => expect(next.current!.saveError).toContain("Couldn't save that change"));
    await step(2);
    expect(state.sent).toEqual([["pin", 155, []]]);
  });
  it("does not show the next person a failed save of the person before", async () => {
    state.acct = { userId: "first" }; state.store = { settings: defaultSettings() } as unknown as Store;
    const { result, unmount } = renderHook(() => useSettingsController());
    await waitFor(() => expect(result.current).not.toBeNull());
    gates.hold = true; act(() => { result.current!.setProteinG(150); });
    await waitFor(() => expect(gates.list).toHaveLength(1));
    unmount(); state.acct = { userId: "second" };
    const next = await mount();
    state.failure = new Error("offline"); await step(1);
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    expect(next.current!.saveError).toBeNull();
  });
  it("adds to a list that the screen before is still saving", async () => {
    const next = await leaveMidSave();
    await act(async () => { void next.current!.writeProfile((saved) => ({ trainingWeekdays: [...saved.trainingWeekdays ?? [], 5] })); });
    await step(1); await step(2);
    await waitFor(() => expect(next.current!.settings.trainingWeekdays).toEqual([1, 3, 5]));
  });
  it.each([
    ["shows what the last of two taps came to", null, [["profile", 140, [1]], ["profile", 140, [1, 3]], ["pin", 155, [1, 3]]]],
    ["says so when the second of two taps failed", new Error("offline"), [["profile", 140, [1]], ["pin", 155, [1]]]],
  ])("%s, and sends a new edit after both", async (_, failure, sent) => {
    state.store = { settings: { ...defaultSettings(), proteinG: 140 } } as unknown as Store;
    const { result, unmount } = renderHook(() => {
      const ctrl = useSettingsController();
      return { ctrl, ...useSettingsWrite((days: number[]) => ctrl?.writeProfile({ trainingWeekdays: days }), { queue: false }) };
    });
    await waitFor(() => expect(result.current.ctrl).not.toBeNull());
    gates.hold = true;
    await act(async () => { result.current.write([1]); result.current.write([1, 3]); });
    unmount();
    const next = renderHook(() => useSettingsController()).result;
    await waitFor(() => expect(next.current).not.toBeNull());
    await act(async () => { next.current!.setProteinG(155); });
    await step(1); expect(next.current!.settings.trainingWeekdays).toBeNull();
    state.failure = failure; await step(2); state.failure = null;
    await waitFor(() => expect(next.current!.settings.trainingWeekdays).toEqual(failure ? [1] : [1, 3]));
    expect(next.current!.saveError).toEqual(failure ? expect.stringContaining("Couldn't save that change") : null);
    await step(3);
    expect(state.sent).toEqual(sent);
  });
});
