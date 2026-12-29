// @vitest-environment jsdom
// Setup and Edit profile save what was changed there. Rules that reach the phone while the editor is open stay.
import "fake-indexeddb/auto";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOnboardingPersistence } from "@/components/Onboarding/useOnboardingPersistence";
import type { AccountHandle } from "@/lib/device/account";
import { dietAsEdited, loadOnboardingSettings, persistCompletedOnboarding, persistSkippedOnboarding } from "@/lib/profile/onboarding-client";
import { createOnboardingState, onboardingReducer, type OnboardingAction, type OnboardingState } from "@/lib/profile/onboarding-state";
import { defaultStore, loadStore, saveStore, setOnSave } from "@/lib/store";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { captureTimeZone } from "@/lib/sync/settings";
import { casServer, FRESH_SETTINGS, serverFetch } from "@/tests/body/cas-server-fixture";
import { resetTestAccount } from "@/tests/helpers/account";
import { USER_A, USER_B } from "@/tests/sync/_fixtures";
import { freshSync } from "@/tests/sync/_harness";
import { EMPTY_PROFILE } from "./_helpers";

const targets = vi.hoisted(() => ({ write: vi.fn(async (): Promise<undefined> => undefined) }));
vi.mock("@/lib/targets/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/targets/client")>()), persistDerivedTargetRevision: targets.write,
}));
vi.mock("@/lib/constraints-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/constraints-client")>()),
  loadConstraints: async () => ({ profile: EMPTY_PROFILE, rev: 0 }), saveConstraints: async () => ({ status: "ok", profile: EMPTY_PROFILE, rev: 1 }),
}));
const mirror = vi.hoisted(() => ({ broken: false }));
vi.mock("@/lib/sync/idb", async (orig) => {
  const real = await orig<typeof import("@/lib/sync/idb")>();
  return { ...real, getRow: ((...args) => mirror.broken && args[1] === "user_settings"
    ? Promise.reject(new Error("mirror unreadable")) : real.getRow(...args)) as typeof real.getRow };
});
vi.mock("@/lib/foods/world-open-client", () => ({ openFoodWorldAtOnboarding: async () => {} }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));

const SAVED = {
  flags: ["no_peanuts", "halal"], text: "No peanuts", lifestyle: { cookingEffort: "minimal" },
  water: { unit: "ml" }, taste: { dislikes: ["f:olives"] },
};
const PROFILE: OnboardingAction[] = [
  { type: "edit_body", key: "heightCm", value: "165" }, { type: "edit_body", key: "birthYear", value: "1996" },
  { type: "set_sex", value: "female" }, { type: "edit_weight", value: "132" },
  { type: "set_activity", value: "moderate" }, { type: "set_goal", value: "maintain" },
];
type Server = ReturnType<typeof casServer>;
let h: AccountHandle;
const account = (diet_prefs: unknown, rev = 4) => casServer({ ...FRESH_SETTINGS, rev, onboarded_at: "2026-09-01T08:00:00.000Z", diet_prefs });
const pull = (server: Server) => pullChanges(h, 0, { fetchFn: serverFetch(server) });
const sync = async (server: Server) => { for (let i = 0; i < 2; i += 1) { await pushOutbox(h, { fetchFn: serverFetch(server) }); await pull(server); } };
const edit = (state: OnboardingState, ...actions: OnboardingAction[]) => [...PROFILE, ...actions].reduce(onboardingReducer, state);
const open = async () => { const base = await loadOnboardingSettings(); return { base, state: createOnboardingState(base) }; };

beforeEach(async () => { mirror.broken = false; h = await freshSync(); saveStore(defaultStore()); targets.write.mockClear(); });

describe("rules that arrive while the profile editor is open", () => {
  it("stay, with every other diet preference, when only the profile is filled in", async () => {
    const server = account(SAVED), { base, state } = await open();
    expect(state.flags).toEqual([]);
    await pull(server);
    await persistCompletedOnboarding(base, edit(state));
    expect(loadStore().settings).toMatchObject({ heightCm: 165, dietPrefs: SAVED });
    await sync(server);
    expect(server.row()).toMatchObject({ height_cm: 165, diet_prefs: SAVED });
  });

  it("stay when they arrive while the target is being saved, and a rule picked in the editor is added", async () => {
    const server = account(SAVED), { base, state } = await open();
    targets.write.mockImplementationOnce(async () => { await pull(server); return undefined; });
    const { stamp } = await persistCompletedOnboarding(
      base, edit(state, { type: "toggle_flag", flag: "no_eggs" }), undefined, undefined, {}, undefined, null, { deferStamp: true });
    await stamp!();
    expect(loadStore().settings.dietPrefs?.flags).toEqual(["no_peanuts", "halal", "no_eggs"]);
    await sync(server);
    expect(server.row()?.diet_prefs).toEqual({ ...SAVED, flags: ["no_peanuts", "halal", "no_eggs"] });
  });

  it("a rule taken off in the editor goes away, one added on another phone stays", async () => {
    const server = account(SAVED);
    await pull(server);
    const { base, state } = await open();
    server.moveTo({ ...server.row()!, rev: 5, diet_prefs: { ...SAVED, flags: ["no_peanuts", "halal", "no_shellfish"] } });
    await pull(server);
    await persistCompletedOnboarding(base, edit(state,
      { type: "toggle_flag", flag: "halal" }, { type: "set_prefs_text", value: "" }, { type: "set_cooking_effort", value: null }));
    await sync(server);
    expect(server.row()?.diet_prefs).toEqual({ flags: ["no_peanuts", "no_shellfish"], text: "", water: SAVED.water, taste: SAVED.taste });
  });

  it("all rules can still be taken off", async () => {
    const server = account(SAVED);
    await pull(server);
    const { base, state } = await open();
    await persistCompletedOnboarding(base, edit(state, { type: "toggle_flag", flag: "halal" }, { type: "toggle_flag", flag: "no_peanuts" }));
    await sync(server);
    expect(server.row()?.diet_prefs).toEqual({ ...SAVED, flags: [] });
    expect(loadStore().settings.dietPrefs?.flags).toEqual([]);
  });

  it("stay on the phone when setup is skipped", async () => {
    const server = account(SAVED), { base } = await open();
    await pull(server);
    await persistSkippedOnboarding(base);
    expect(loadStore().settings.dietPrefs).toEqual(SAVED);
  });

  it("a second save takes off what the first one added, and still not what arrived", async () => {
    const server = account(SAVED), { base, state } = await open(), { result } = renderHook(() => useOnboardingPersistence());
    await pull(server);
    const first = edit(state, { type: "toggle_flag", flag: "no_eggs" });
    const save = (key: string, next: OnboardingState) => act(() => result.current.persistCompleted(
      key, base, next, undefined, undefined, {}, undefined, null, { deferStamp: true }));
    await save("first", first);
    expect(loadStore().settings.dietPrefs?.flags).toEqual(["no_peanuts", "halal", "no_eggs"]);
    await save("second", onboardingReducer(first, { type: "toggle_flag", flag: "no_eggs" }));
    await sync(server);
    expect(server.row()?.diet_prefs).toEqual(SAVED);
  });

  it("stay on the phone when they arrive just before setup is marked as done", async () => {
    const server = account(SAVED), { base, state } = await open();
    const { stamp } = await persistCompletedOnboarding(base, edit(state), undefined, undefined, {}, undefined, null, { deferStamp: true });
    await sync(server);
    const shown: unknown[] = [];
    setOnSave(() => shown.push(loadStore().settings.dietPrefs?.flags));
    await stamp!();
    setOnSave(null);
    expect(shown.length).toBeGreaterThan(0);
    for (const flags of shown) expect(flags).toEqual(SAVED.flags);
    expect(server.row()?.diet_prefs).toEqual(SAVED);
  });

  it("an older name of a rule is saved under its current one", async () => {
    const server = account({ ...SAVED, flags: ["no_nuts", "halal"] });
    await pull(server);
    const { base, state } = await open();
    await persistCompletedOnboarding(base, edit(state));
    expect(loadStore().settings.dietPrefs?.flags).toEqual(expect.arrayContaining(SAVED.flags));
    await sync(server);
    expect(server.row()?.diet_prefs).toEqual({ ...SAVED, flags: ["halal", "no_peanuts"] });
  });

  it("a rule switched on and off again goes away, also when it arrived in between", async () => {
    const server = account(SAVED), { base, state } = await open();
    const on = edit(state, { type: "toggle_flag", flag: "halal" });
    await pull(server);
    await persistCompletedOnboarding(base, onboardingReducer(on, { type: "toggle_flag", flag: "halal" }));
    expect(loadStore().settings.dietPrefs?.flags).toEqual(["no_peanuts"]);
    await sync(server);
    expect(server.row()?.diet_prefs).toEqual({ ...SAVED, flags: ["no_peanuts"] });
  });

  it("stay when a value that is not a rule is stored next to them", async () => {
    const server = account({ ...SAVED, flags: ["vegan", 3] }), { base, state } = await open();
    await pull(server);
    await persistCompletedOnboarding(base, edit(state, { type: "toggle_flag", flag: "no_pork" }));
    expect(loadStore().settings.dietPrefs?.flags).toEqual(["vegan", "no_pork"]);
    await sync(server);
    expect(server.row()?.diet_prefs).toEqual({ ...SAVED, flags: ["vegan", "no_pork"] });
  });

  it.each(["setup", "skip"])("stay on the phone when the account row cannot be read at %s", async (path) => {
    const server = account(SAVED), { base, state } = await open();
    await pull(server);
    mirror.broken = true;
    if (path === "skip") await persistSkippedOnboarding(base);
    else {
      const { stamp } = await persistCompletedOnboarding(base, edit(state, { type: "toggle_flag", flag: "no_eggs" }),
        undefined, undefined, {}, undefined, null, { deferStamp: true });
      await stamp!();
    }
    expect(loadStore().settings.dietPrefs?.flags).toEqual(path === "skip" ? SAVED.flags : [...SAVED.flags, "no_eggs"]);
  });

  it("belong to one account only", async () => {
    const [a, b] = [account(SAVED), account({ flags: ["no_shellfish"] })];
    h = await resetTestAccount(USER_A);
    const one = await open();
    await pull(a);
    await persistCompletedOnboarding(one.base, edit(one.state));
    h = await resetTestAccount(USER_B);
    const two = await open();
    await pull(b);
    await persistCompletedOnboarding(two.base, edit(two.state, { type: "toggle_flag", flag: "vegan" }));
    await sync(b);
    h = await resetTestAccount(USER_A);
    await sync(a);
    expect([a.row()?.diet_prefs, b.row()?.diet_prefs]).toEqual([SAVED, { flags: ["no_shellfish", "vegan"] }]);
  });

  it("of one account do not join another account's save when its row cannot be read", async () => {
    const a = account(SAVED);
    h = await resetTestAccount(USER_A);
    await pull(a);
    h = await resetTestAccount(USER_B);
    const two = await open();
    mirror.broken = true;
    await persistCompletedOnboarding(two.base, edit(two.state, { type: "toggle_flag", flag: "no_eggs" }));
    const flags = loadStore().settings.dietPrefs?.flags;
    expect(flags).toContain("no_eggs");
    for (const rule of SAVED.flags) expect(flags).not.toContain(rule);
  });
});

describe("a profile changed on another phone while the editor is open", () => {
  const MINE = { height_cm: 165, sex: "female", birth_year: 1996, weight_kg: 60, weight_unit: "kg",
    activity_level: "moderate", goal: "maintain", goal_rate_bp_week: 0, cuisines: ["italian"] };
  const THEIRS = { height_cm: 170, activity_level: "active", goal: "lose_fat", goal_rate_bp_week: -50, cuisines: ["japanese"] };
  const finished = (extra: object) => {
    const server = account(SAVED);
    server.moveTo({ ...server.row()!, ...extra });
    return server;
  };
  const openSynced = async (server: Server) => { await pull(server); return open(); };
  const save = (base: Awaited<ReturnType<typeof open>>["base"], state: OnboardingState, planned = base) =>
    persistCompletedOnboarding(planned, state, undefined, undefined, {}, undefined, null, { opened: base });

  it("keeps what was not changed here, and works out the target from it", async () => {
    const server = finished(MINE), { base, state } = await openSynced(server);
    server.moveTo({ ...server.row()!, ...THEIRS, rev: 5 });
    await pull(server);
    await save(base, onboardingReducer(state, { type: "edit_body", key: "birthYear", value: "1990" }));
    expect(targets.write.mock.lastCall).toEqual([expect.objectContaining({
      settings: expect.objectContaining({ heightCm: 170, activityLevel: "active", goal: "lose_fat", birthYear: 1990 }) })]);
    await sync(server);
    expect(server.row()).toMatchObject({ ...THEIRS, birth_year: 1990, weight_kg: 60 });
  });

  it("still saves what was changed here", async () => {
    const server = finished(MINE), { base, state } = await openSynced(server);
    server.moveTo({ ...server.row()!, ...THEIRS, rev: 5 });
    await pull(server);
    await save(base, onboardingReducer(state, { type: "edit_body", key: "heightCm", value: "160" }),
      { ...base, cuisines: ["korean"] });
    await sync(server);
    expect(server.row()).toMatchObject({ ...THEIRS, height_cm: 160, cuisines: ["korean"] });
  });

  it("keeps a change that this phone has not seen yet when the save is sent later", async () => {
    const server = finished(MINE), { base, state } = await openSynced(server);
    server.moveTo({ ...server.row()!, ...THEIRS, rev: 5 });
    await save(base, onboardingReducer(state, { type: "edit_body", key: "heightCm", value: "160" }));
    await sync(server);
    expect(server.row()).toMatchObject({ ...THEIRS, height_cm: 160 });
  });

  it("takes nothing from a row that only a partial writer filled since the editor opened", async () => {
    saveStore({ ...defaultStore(), settings: { ...defaultStore().settings, heightCm: 165, sex: "female", birthYear: 1996,
      weightKg: 60, activityLevel: "moderate", goal: "maintain", goalRateBpWeek: 0, onboardedAt: "2026-09-01T08:00:00.000Z" } });
    const { base, state } = await open();
    await captureTimeZone(h, "America/New_York");
    await save(base, onboardingReducer(state, { type: "edit_body", key: "heightCm", value: "160" }));
    expect(loadStore().settings).toMatchObject({ heightCm: 160, birthYear: 1996, activityLevel: "moderate", goal: "maintain" });
  });

  it.each([
    ["a skip on another phone only stamped it", { onboarded_at: "2026-09-02T08:00:00.000Z" }],
    ["another phone's row has no body fat or meal count", { ...MINE, ...THEIRS, body_fat_pct: null, meals_per_day: null,
      onboarded_at: "2026-09-02T08:00:00.000Z" }],
  ])("saves what the editor shows when %s", async (_name, row) => {
    saveStore({ ...defaultStore(), settings: { ...defaultStore().settings, heightCm: 165, heightUnit: "cm", sex: "female",
      birthYear: 1996, weightKg: 60, weightUnit: "kg", bodyFatPct: 22, mealsPerDay: 4, activityLevel: "moderate",
      goal: "maintain", goalRateBpWeek: 0, onboardedAt: "2026-09-01T08:00:00.000Z" } });
    const { base, state } = await open();
    const server = casServer({ ...FRESH_SETTINGS, rev: 5, ...row });
    await pull(server);
    await save(base, onboardingReducer(state, { type: "edit_body", key: "heightCm", value: "160" }));
    expect(loadStore().settings).toMatchObject({ heightCm: 160, heightUnit: "cm", weightUnit: "kg", birthYear: 1996,
      bodyFatPct: 22, mealsPerDay: 4, activityLevel: "moderate", goal: "maintain" });
  });

  it("takes nothing from another account", async () => {
    h = await resetTestAccount(USER_A);
    await pull(finished(THEIRS));
    h = await resetTestAccount(USER_B);
    const server = finished(MINE), { base, state } = await openSynced(server);
    await save(base, state);
    await sync(server);
    expect(server.row()).toMatchObject(MINE);
  });
});

describe("dietAsEdited", () => {
  it("reads an older name of a rule as that rule, and keeps a rule it does not know", () => {
    const old = { flags: ["no_nuts", "a_newer_rule"] };
    expect(dietAsEdited(old, { flags: ["no_peanuts"], text: "" }, old)).toEqual({ flags: ["no_peanuts", "a_newer_rule"] });
    expect(dietAsEdited(old, { flags: [], text: "" }, old)).toEqual({ flags: ["a_newer_rule"] });
    expect(dietAsEdited(null, { flags: ["no_peanuts"], text: "" }, old)).toEqual({ flags: ["no_peanuts", "a_newer_rule"] });
  });

  it("keeps the whole diet the editor loaded when the phone has no saved row, and none of it when the account has none", () => {
    const edited = { flags: ["no_peanuts", "halal", "vegan"], text: SAVED.text, lifestyle: SAVED.lifestyle, water: SAVED.water, taste: SAVED.taste } as const;
    expect(dietAsEdited(SAVED as never, edited as never, undefined)).toEqual({ ...SAVED, flags: ["no_peanuts", "halal", "vegan"] });
    expect(dietAsEdited(SAVED as never, edited as never, null)).toEqual({ flags: ["no_peanuts", "halal", "vegan"] });
  });
});
