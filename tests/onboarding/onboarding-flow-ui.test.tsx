// @vitest-environment jsdom
// Combined OnboardingFlow UI tests: drain, device offer, legacy safety (A087/A088/A092/A093),
// footer copy (A3), cuisine pilot (W5), rule hand-off hint (W5b), and JA-011 sign-out.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, currentAccountOrNull, markAccountReady, unbindAccount } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import type { TargetEligibility } from "@/lib/profile/rate-eligibility";
import { resetTestAccount } from "@/tests/helpers/account";

const h = vi.hoisted(() => ({
  nav: { replace: vi.fn() }, sync: { flushOutboxNow: vi.fn(async () => true) },
  mirror: { AT: "2026-09-20T12:00:00.000Z", fn: vi.fn<() => Promise<string | null>>(async () => "2026-09-20T12:00:00.000Z") },
  persist: {
    done: vi.fn<(...a: unknown[]) => Promise<unknown>>(), skip: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
    retryRules: vi.fn<(...a: never[]) => Promise<boolean>>(async () => true),
  },
  starter: {
    choices: [
      ...["p1", "p2", "p3", "p4", "p5", "p6"].map((id) => ({ id, role: "protein" })),
      { id: "c1", role: "carb" }, { id: "c2", role: "carb" }, { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
    ],
    useNull: false, marks: {} as Record<string, string>, changes: {} as Record<string, string>, settled: false, hook: vi.fn(), retry: vi.fn(), saveUnticked: vi.fn(async () => {}), persistSel: vi.fn(async () => 6),
    reread: vi.fn<() => Promise<unknown[]>>(async () => []),
  },
  access: {
    status: "legacy" as "legacy" | "pilot" | "review" | "unavailable",
    revalidate: vi.fn<() => Promise<"legacy" | "pilot" | "review" | "unavailable">>(),
  },
  stored: {
    value: { status: "ready", eligibility: { holds: [], minor: false } } as {
      status: "loading" | "ready" | "failed"; eligibility: TargetEligibility | null;
    },
    refresh: vi.fn<() => Promise<TargetEligibility | null>>(async () => null),
  },
  pilot: { read: vi.fn<() => Promise<boolean>>(async () => false) },
  so: {
    here: vi.fn<(a: unknown, id: string) => Promise<"none" | "leaving" | "blocked">>(),
    notice: vi.fn<(id: string) => Promise<string | null>>(), auth: { signOut: vi.fn(), getSession: vi.fn() },
  },
  realPicker: true,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: h.nav.replace }) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: h.so.auth }) }));
vi.mock("@/lib/device/sign-out", () => ({ signOutHere: h.so.here, signOutNotice: h.so.notice }));
vi.mock("@/lib/profile/profile-pilot-client", () => ({ readProfilePilot: h.pilot.read }));
vi.mock("@/lib/foods/starter-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/foods/starter-client")>()), persistStarterSelection: h.starter.persistSel,
}));
vi.mock("@/components/Onboarding/useStarterStep", () => ({
  useStarterStep: (_state: unknown, _enabled: boolean, options: unknown) => (h.starter.hook(options), {
    choices: h.starter.useNull ? null : h.starter.choices, marks: h.starter.marks, changes: h.starter.changes, settled: h.starter.settled,
    mark: vi.fn(), saveUnticked: h.starter.saveUnticked, retry: h.starter.retry, reread: h.starter.reread, error: null,
  }),
}));
vi.mock("@/components/Onboarding/useOnboardingFoodAccess", () => ({
  useOnboardingFoodAccess: () => ({ status: h.access.status, retry: vi.fn(), revalidate: h.access.revalidate }),
}));
vi.mock("@/components/Onboarding/DietaryProfilePicker", async (orig) => {
  const real = await orig<typeof import("@/components/Onboarding/DietaryProfilePicker")>();
  return {
    ...real, default: (props: React.ComponentProps<typeof real.default>) => h.realPicker
      ? <real.default {...props} />
      : <button type="button" onClick={() => props?.onRulesChanged?.()}>Save a dietary profile</button>,
  };
});
vi.mock("@/components/Onboarding/v2/stored-eligibility", async (orig) => ({
  ...(await orig<typeof import("@/components/Onboarding/v2/stored-eligibility")>()),
  useStoredEligibility: () => ({ ...h.stored.value, refresh: h.stored.refresh }),
}));
vi.mock("@/lib/sync/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/sync/client")>()), flushOutboxNow: h.sync.flushOutboxNow,
}));
vi.mock("@/lib/profile/onboarding-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/profile/onboarding-client")>()),
  persistCompletedOnboarding: h.persist.done, persistSkippedOnboarding: h.persist.skip,
  mirroredOnboardedAt: h.mirror.fn, retryOnboardingConstraints: h.persist.retryRules,
  loadOnboardingSettings: vi.fn(async () => defaultSettings()),
}));

import OnboardingFlow, { SAFETY_SAVE_WARNING, isBodyStepComplete, readLegacyDraft } from "@/components/Onboarding/OnboardingFlow";
import { PlanStep } from "@/components/Onboarding/OnboardingSteps";
import { legacyEligibility } from "@/components/Onboarding/legacy-eligibility";
import DeviceStep from "@/components/Onboarding/DeviceStep";
import ConversationalOnboarding from "@/components/Onboarding/ConversationalOnboarding";
import FirstRun from "@/components/jados/FirstRun";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { loadOnboardingSettings, ONBOARDING_SYNC_WARNING } from "@/lib/profile/onboarding-client";
import { buildCompletedSettings, createOnboardingState, onboardingReducer } from "@/lib/profile/onboarding-state";
import { todayIso } from "@/lib/settings/date";
import { defaultSettings, loadStore, saveStore, updateDay } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { allEatsMarks, answeredProfile } from "./_helpers";

const USER_ID = "12345678-aaaa-4000-8111-123456789012";
const UNSYNCED_MSG = "1 change is not synced yet. It stays on this phone and sends when you sign in again.";
const profile = (extra: Partial<Settings> = {}) => answeredProfile({ weightKg: 70, goal: "lose_fat", goalRateBpWeek: -50, ...extra });
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const qBtn = (name: string) => screen.queryByRole("button", { name });
const click = (name: string) => fireEvent.click(btn(name));
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
const stepLine = () => screen.getByText(/^Step \d+ of \d+$/).textContent;
const openFlow = (props: Partial<React.ComponentProps<typeof OnboardingFlow>> = {}, s = answeredProfile()) =>
  render(<OnboardingFlow initial={5} initialSettings={s} returnTo="/" {...props} />);
const waitAlert = (text: string) => waitFor(() => expect(screen.getByRole("alert").textContent).toContain(text));
const waitNav = (to = "/") => waitFor(() => expect(h.nav.replace).toHaveBeenCalledWith(to));
const waitDev = () => waitFor(() => expect(screen.getByRole("heading", { name: "Connect a device" })).toBeTruthy());
const qDev = () => screen.queryByRole("heading", { name: "Connect a device" });
const next = async () => { const b = heading(); click("Next"); await waitFor(() => expect(heading()).not.toBe(b)); };
const pickPregnant = () => {
  click("Pregnant or breastfeeding"); fireEvent.click(screen.getByRole("radio", { name: "Pregnant" })); click("Continue");
};
function expectKidneyHold(base = profile()) {
  const held = buildCompletedSettings(base, createOnboardingState(base), new Date(), { holds: ["kidney"], minor: false })
    .activeTargetProfile!;
  const free = buildCompletedSettings(base, createOnboardingState(base), new Date()).activeTargetProfile!;
  expect([held.training.protein < free.training.protein, held.rest.kcal > free.rest.kcal]).toEqual([true, true]);
  expect(screen.getAllByText(`${held.rest.kcal.toLocaleString()} kcal`).length).toBeGreaterThan(0);
  expect(screen.getAllByText(new RegExp(`^${held.training.protein} g protein`)).length).toBeGreaterThan(0);
  return free;
}
function expectQuietSignOut(el: HTMLElement, primary?: HTMLElement) {
  const cls = el.className.split(/\s+/);
  expect([el.tagName, (el as HTMLButtonElement).type, el.getAttribute("tabindex") !== "-1"]).toEqual(["BUTTON", "button", true]);
  expect(cls).toEqual(expect.arrayContaining(["btn", "btn-ghost", "btn-sm", "min-h-11", "min-w-11"]));
  if (!primary) return;
  expect(cls).not.toContain("mainAction"); expect(cls).not.toContain("btn-primary");
  expect(primary.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(el.closest(".matte")).not.toBeNull();
}

beforeEach(async () => {
  window.localStorage.clear(); await resetTestAccount();
  h.nav.replace.mockReset(); h.sync.flushOutboxNow.mockReset().mockResolvedValue(true);
  h.mirror.fn.mockReset().mockResolvedValue(h.mirror.AT);
  h.persist.done.mockReset().mockImplementation(async (base) => ({ settings: base, constraintsSaved: true }));
  h.persist.skip.mockReset().mockImplementation(async (base) => base);
  h.persist.retryRules.mockReset().mockResolvedValue(true);
  h.starter.useNull = false; h.starter.marks = allEatsMarks(); h.starter.changes = {}; h.starter.settled = false; h.starter.hook.mockClear(); h.starter.saveUnticked.mockClear(); h.starter.retry.mockReset();
  h.starter.persistSel.mockClear(); h.starter.reread.mockReset().mockResolvedValue(h.starter.choices);
  h.access.status = "legacy"; h.access.revalidate.mockReset().mockImplementation(async () => h.access.status);
  h.stored.value = { status: "ready", eligibility: { holds: [], minor: false } };
  h.stored.refresh.mockReset().mockImplementation(async () => null);
  h.pilot.read.mockReset().mockResolvedValue(false);
  h.so.here.mockReset().mockResolvedValue("leaving"); h.so.notice.mockReset().mockResolvedValue(null);
  h.realPicker = true;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("saving a finished profile", () => {
  it("tells the save what the editor opened with, so only changes are written", async () => {
    const opened = { ...answeredProfile(), onboardedAt: "2026-01-02T00:00:00.000Z" };
    render(<OnboardingFlow initial={5} initialSettings={opened} returnTo="/settings" offerDevice={false} />);
    click("Use this plan");
    await waitFor(() => expect(h.persist.done).toHaveBeenCalled());
    expect(h.persist.done.mock.lastCall?.[7]).toMatchObject({ opened });
  });
  const left = { profile: { avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null }, rev: 4, rules: ["peanut"] };
  const SAYS = "Your allergy list still blocks peanuts.";
  it("stays to say that the allergy list still blocks a food, and goes on with a tap", async () => {
    h.persist.done.mockImplementation(async (base) => ({ settings: base, constraintsSaved: true, left }));
    for (const answer of ["Keep it: peanuts", "Continue"]) {
      const v = openFlow({ returnTo: "/settings", offerDevice: false });
      click("Use this plan"); await screen.findByText(SAYS);
      expect(h.nav.replace).not.toHaveBeenCalled();
      await waitFor(() => expect(btn("Continue").disabled).toBe(false));
      click(answer); await waitNav("/settings");
      v.unmount(); h.nav.replace.mockClear();
    }
  });
  it("asks also when the rules only save on the second try", async () => {
    h.persist.done.mockImplementation(async (base) => ({ settings: base, constraintsSaved: false, choicesOff: ["no_peanuts"] }));
    h.persist.retryRules.mockImplementation(async (_on: unknown, _off: unknown, onLeft: (l: typeof left) => void) => { onLeft(left); return true; });
    openFlow({ returnTo: "/settings", offerDevice: false });
    click("Use this plan"); await waitFor(() => expect(btn("Continue").disabled).toBe(false));
    expect(screen.queryByText(SAYS)).toBeNull();
    click("Continue"); await screen.findByText(SAYS);
    expect([h.persist.retryRules.mock.lastCall?.[1], h.nav.replace.mock.calls.length]).toEqual([["no_peanuts"], 0]);
  });
});

describe("completion drain, zero-food pilot, and device offer", () => {
  it("finishes zero-food pilot plan and retries drain without rereading access", async () => {
    h.access.status = "pilot"; h.starter.marks = {};
    const v = openFlow({ initial: 4 });
    expect(screen.getByText(/You can discover recipes right away/)).toBeTruthy();
    expect([screen.queryByText(/pilot|Eats/i), screen.queryByText("Find a starter food"), btn("Next").disabled])
      .toEqual([null, null, false]);
    click("Next");
    expect(screen.getByText(/You can discover recipes after setup/)).toBeTruthy();
    expect(btn("Use this plan").disabled).toBe(false);
    click("Use this plan"); await waitNav();
    expect([h.access.revalidate, h.persist.done, h.starter.persistSel, h.sync.flushOutboxNow].map((f) => f.mock.calls.length))
      .toEqual([1, 1, 0, 1]);
    v.unmount();

    h.nav.replace.mockReset(); h.access.revalidate.mockClear(); h.persist.done.mockClear();
    h.sync.flushOutboxNow.mockReset().mockResolvedValueOnce(false).mockResolvedValue(true);
    openFlow(); click("Use this plan"); await waitAlert(ONBOARDING_SYNC_WARNING);
    click("Continue"); await waitNav();
    expect([h.access.revalidate, h.persist.done, h.starter.persistSel, h.sync.flushOutboxNow].map((f) => f.mock.calls.length))
      .toEqual([1, 1, 0, 2]);
  });

  it.each([["legacy", 4, "Go back to Foods"], ["unavailable", 5, "verify your food rules"]] as const)(
    "blocks zero-food completion when access re-read is %s", async (reval, initial, text) => {
      h.access.status = "pilot"; h.starter.marks = {}; h.access.revalidate.mockResolvedValue(reval);
      openFlow({ initial }); if (initial === 4) click("Next"); click("Use this plan");
      await waitAlert(text);
      expect([h.persist.done, h.starter.persistSel, h.sync.flushOutboxNow].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    });

  it("gates Use this plan on pilot resolution, carbs/fats, and protein count", async () => {
    h.access.status = "unavailable"; h.starter.marks = {};
    let v = openFlow(); expect(btn("Use this plan").disabled).toBe(true); expect(h.persist.done).not.toHaveBeenCalled(); v.unmount();

    h.access.status = "legacy"; h.starter.marks = allEatsMarks(); delete h.starter.marks.c2;
    v = openFlow({}, answeredProfile({ mealsPerDay: 2 }));
    expect(screen.getByText(/choose at least two proteins, two carbs and two fats/)).toBeTruthy();
    expect(btn("Use this plan").disabled).toBe(true); expect(h.persist.done).not.toHaveBeenCalled(); v.unmount();

    h.starter.marks = allEatsMarks(); for (const id of ["p3", "p4", "p5", "p6"]) delete h.starter.marks[id];
    openFlow({}, answeredProfile({ mealsPerDay: 3 }));
    expect(screen.getByText(/2 of 3 distinct proteins/)).toBeTruthy();
    expect(btn("Use this plan").disabled).toBe(true); expect(h.persist.done).not.toHaveBeenCalled();
    click("Decrease Meals per day"); expect(btn("Use this plan").disabled).toBe(false);
    click("Use this plan"); await waitNav(); expect(h.persist.done).toHaveBeenCalledOnce();
  });

  it("adds no food that an established account did not pick, and does not ask it for a first set", async () => {
    const own = answeredProfile({ onboardedAt: h.mirror.AT, dietPrefs: { text: "I love salmon", flags: [] } });
    h.starter.marks = { p1: "eats" }; h.starter.settled = true;
    let v = openFlow({ initial: 4 }, own);
    expect(h.starter.hook).toHaveBeenLastCalledWith(expect.objectContaining({ savedText: "I love salmon" }));
    expect(screen.getAllByText(/None of your saved foods is on this list/).length).toBeGreaterThan(0);
    expect([screen.queryByText(/starting suggestions|at least two/), btn("Next").disabled]).toEqual([null, false]); click("Next");
    expect([screen.queryByText(/distinct proteins|Back to Foods/), btn("Use this plan").disabled]).toEqual([null, false]);
    click("Use this plan"); await waitNav();
    expect([h.persist.done.mock.calls.length, h.starter.persistSel.mock.calls.length, h.starter.saveUnticked.mock.calls.length]).toEqual([1, 0, 1]); v.unmount();

    h.nav.replace.mockReset(); h.starter.marks = { p1: "eats", p2: "eats", c1: "avoid" }; h.starter.changes = { p2: "eats", c1: "avoid" };
    v = openFlow({}, own); click("Use this plan"); await waitNav();
    expect(h.starter.persistSel).toHaveBeenCalledWith({ p2: "eats", c1: "avoid" }, [{ id: "p2", role: "protein" }], undefined, "reviewed", []); v.unmount();

    h.starter.reread.mockResolvedValueOnce(h.starter.choices.filter((c) => c.id !== "p2"));
    v = openFlow({}, own); click("Use this plan"); await waitAlert("A rule just changed"); v.unmount();
    h.starter.settled = false;
    openFlow({ initial: 4 }); expect(screen.getByText(/starting suggestions/)).toBeTruthy(); expect(btn("Next").disabled).toBe(true);
    expect(h.starter.hook).toHaveBeenLastCalledWith(expect.objectContaining({ savedText: undefined }));
  });

  it.each(["drain", "rules", "mirror"] as const)("retries %s without duplicating writes", async (mode) => {
    if (mode === "drain") h.sync.flushOutboxNow.mockResolvedValueOnce(false).mockResolvedValue(true);
    if (mode === "rules") {
      h.persist.done.mockResolvedValueOnce({ settings: answeredProfile(), constraintsSaved: false });
      h.persist.retryRules.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    }
    if (mode === "mirror") h.mirror.fn.mockResolvedValueOnce(null).mockResolvedValue(h.mirror.AT);
    openFlow(); click("Use this plan");
    await waitAlert(mode === "rules" ? "allergy rules" : ONBOARDING_SYNC_WARNING);
    // The plan is written: a change made now would be shown and then lost.
    for (const name of ["Decrease Meals per day", "Increase Protein", "Reset to suggested"]) expect(btn(name).matches(":disabled")).toBe(true);
    expect(h.nav.replace).not.toHaveBeenCalled(); click("Continue");
    if (mode === "rules") {
      await waitFor(() => expect(h.persist.retryRules).toHaveBeenCalledTimes(1));
      expect(h.nav.replace).not.toHaveBeenCalled(); click("Continue");
    }
    await waitNav(); expect(h.persist.done).toHaveBeenCalledTimes(1);
    if (mode !== "rules") expect(h.sync.flushOutboxNow).toHaveBeenCalledTimes(2);
  });

  it.each([["a new rule", []], ["one rule in place of another", ["no_pork"]]])("chooses the foods again when %s reaches the phone while the plan is saving", async (_name, early) => {
    const before = loadStore();
    saveStore({ ...before, settings: { ...before.settings, dietPrefs: { text: "", flags: early } } });
    h.starter.marks = Object.fromEntries(h.starter.choices.map((c) => [c.id, "eats"]));
    h.starter.reread.mockImplementation(async () =>
      h.starter.choices.filter((c) => c.id !== "p1" || !loadStore().settings.dietPrefs?.flags.includes("no_eggs")));
    h.persist.done.mockImplementationOnce(async () => {
      const settings = { ...before.settings, dietPrefs: { text: "", flags: ["no_eggs"] } };
      saveStore({ ...before, settings });
      return { settings, constraintsSaved: true };
    });
    openFlow(); const planHeading = heading(); click("Use this plan"); await waitAlert("A rule just changed");
    expect(h.starter.persistSel).not.toHaveBeenCalled();
    // The plan is written, so Back is off: the person is put on Foods to take the food out, and can then finish.
    expect(heading()).not.toBe(planHeading);
    h.starter.marks = Object.fromEntries(Object.entries(h.starter.marks).filter(([id]) => id !== "p1"));
    await next(); click("Continue"); await waitNav();
    expect([h.starter.persistSel.mock.calls.length, h.persist.done.mock.calls.length]).toEqual([1, 1]);
    saveStore(before); h.starter.marks = {};
  });

  it("does not finish before the marks that were taken off are saved, and saves the plan once", async () => {
    h.starter.saveUnticked.mockRejectedValueOnce(new Error("offline"));
    openFlow(); click("Use this plan");
    await waitFor(() => expect(qBtn("Continue")).toBeTruthy());
    expect([h.starter.saveUnticked.mock.calls.length, h.nav.replace.mock.calls.length, h.sync.flushOutboxNow.mock.calls.length]).toEqual([1, 0, 0]);
    click("Continue"); await waitNav();
    expect([h.starter.saveUnticked.mock.calls.length, h.persist.done.mock.calls.length]).toEqual([2, 1]);
  });

  it("puts focus back on Skip for now when skipping fails", async () => {
    h.sync.flushOutboxNow.mockResolvedValue(false);
    openFlow(); click("Skip for now"); btn("Skip setup").focus(); click("Skip setup");
    await waitAlert(ONBOARDING_SYNC_WARNING);
    await waitFor(() => expect(document.activeElement).toBe(btn("Skip for now")));
  });

  it("drains before navigating/skipping, confirms Skip setup, and retries drain without re-writing skip", async () => {
    const order: string[] = []; let accepted = true;
    h.sync.flushOutboxNow.mockImplementation(async () => { order.push("drain"); return accepted; });
    h.nav.replace.mockImplementation(() => { order.push("navigate"); });
    const v = openFlow(); click("Use this plan"); await waitNav(); expect(order).toEqual(["drain", "navigate"]); v.unmount();

    order.length = 0; h.nav.replace.mockClear(); openFlow(); btn("Skip for now").focus(); click("Skip for now");
    const question = screen.getByText("Skip setup? Your answers won’t be saved.");
    expect([document.activeElement, btn("Keep going").getAttribute("aria-describedby")]).toEqual([btn("Keep going"), question.id]);
    click("Keep going"); expect(document.activeElement).toBe(btn("Skip for now")); click("Skip for now");
    fireEvent.keyDown(btn("Keep going"), { key: "Escape" }); expect(document.activeElement).toBe(btn("Skip for now")); click("Skip for now");
    expect(h.nav.replace).not.toHaveBeenCalled(); click("Skip setup"); await waitNav();
    expect(order).toEqual(["drain", "navigate"]);

    order.length = 0; accepted = false; h.nav.replace.mockClear(); click("Skip for now");
    await waitAlert(ONBOARDING_SYNC_WARNING);
    expect([order, btn("Skip for now").disabled, h.persist.skip.mock.calls.length, h.sync.flushOutboxNow.mock.calls.length])
      .toEqual([["drain"], false, 1, 3]);
    expect(h.nav.replace).not.toHaveBeenCalled();
  });

  it("shows the plan for the latest weigh-in, not for an older profile weight", async () => {
    const plan = () => screen.getByText(/^Estimated from your body/).parentElement!.textContent;
    const base = answeredProfile({ onboardedAt: h.mirror.AT, weightKg: 90 });
    let v = openFlow({ onFinished: vi.fn() }, base); const older = plan(); v.unmount();
    updateDay(todayIso(), { weightLb: 154 });
    v = openFlow({ onFinished: vi.fn() }, base); const shown = plan(); v.unmount();
    updateDay(todayIso(), { weightLb: undefined });
    v = openFlow({ onFinished: vi.fn() }, { ...base, weightKg: 154 / 2.2046226218 }); expect(shown).toEqual(plan()); v.unmount();
    expect(shown).not.toEqual(older);
    // The number of meals, and so of proteins the plan asks for, comes from the same weigh-in.
    h.starter.marks = allEatsMarks(); for (const id of ["p4", "p5", "p6"]) delete h.starter.marks[id];
    const light = { ...base, mealsPerDay: undefined };
    v = openFlow({ onFinished: vi.fn() }, light); expect(btn("Use this plan").disabled).toBe(true); v.unmount();
    updateDay(todayIso(), { weightLb: 110 });
    openFlow({ onFinished: vi.fn() }, light); expect(btn("Use this plan").disabled).toBe(false);
  });

  it("keeps saved diet rules when the preferences step is passed without a change", async () => {
    openFlow({ initial: 3, onFinished: vi.fn() }, answeredProfile({
      onboardedAt: h.mirror.AT, dietPrefs: { text: "quick easy meals, no pork", flags: ["no_pork", "no_beef", "halal"] },
    }));
    await next(); await next();
    click("Use this plan");
    await waitFor(() => expect(h.persist.done).toHaveBeenCalled());
    expect(h.persist.done.mock.calls[0][1]).toMatchObject({ flags: ["no_pork", "no_beef", "halal"] });
  });

  it("keeps rules saved in Settings after the setup draft was written", async () => {
    unbindAccount(); markAccountReady(bindAccount(USER_ID)); const handle = currentAccountOrNull()!;
    const setup = profile({ dietPrefs: { flags: [] } });
    // The draft holds none of the rules: they were saved later.
    writeAccountItem(handle, "onboarding-legacy-draft", JSON.stringify({ savedAt: Date.now(), state: { ...createOnboardingState(setup), step: 2 } }));
    vi.mocked(loadOnboardingSettings).mockResolvedValueOnce({ ...setup, dietPrefs: { flags: ["halal", "no_peanuts"] } });
    render(<OnboardingFlow returnTo="/" />);
    await waitFor(() => expect(qBtn("No, none of these")).toBeTruthy()); click("No, none of these");
    for (let i = 0; i < 6 && !qBtn("Use this plan"); i += 1) await next();
    click("Use this plan");
    await waitFor(() => expect(h.persist.done).toHaveBeenCalled());
    expect((h.persist.done.mock.calls[0][1] as { flags: string[] }).flags.sort()).toEqual(["halal", "no_peanuts"]);
    window.localStorage.clear();
  });

  it("gates device offer on drain, focuses heading, supports Apple Health & Oura, and closes cleanly", async () => {
    let v = openFlow({ deviceCapability: { enabled: true, ouraConfigured: false } }); click("Use this plan");
    await waitFor(() => {
      const hd = screen.getByRole("heading", { name: "Connect a device" });
      expect(hd).toBeTruthy(); expect(document.activeElement).toBe(hd);
    });
    expect([h.nav.replace.mock.calls.length, Boolean(qBtn("Set up Apple Health")), qBtn("Connect Oura")]).toEqual([0, true, null]);
    expect(screen.getByText(/cannot request Health access directly/)).toBeTruthy();
    click("Set up Apple Health");
    const dlg = await screen.findByRole("dialog", { name: "Apple Health setup" });
    expect(screen.getByText(/Most reliable \(Health Auto Export, paid app\)/)).toBeTruthy();
    fireEvent.click(within(dlg).getAllByRole("button", { name: "Close" })[0]);
    expect(qDev()).toBeTruthy(); click("Skip for now"); expect(h.nav.replace).toHaveBeenCalledWith("/"); v.unmount();

    h.sync.flushOutboxNow.mockResolvedValueOnce(false);
    v = openFlow({ deviceCapability: { enabled: true, ouraConfigured: true } }); click("Use this plan");
    await waitAlert(ONBOARDING_SYNC_WARNING); expect(qDev()).toBeNull(); v.unmount();

    v = openFlow({ deviceCapability: { enabled: true, ouraConfigured: true } }); click("Use this plan");
    await waitFor(() => expect(qBtn("Connect Oura")).toBeTruthy()); v.unmount();

    h.nav.replace.mockClear();
    v = openFlow({ deviceCapability: { enabled: false, ouraConfigured: true } }); click("Use this plan");
    await waitNav(); expect(qDev()).toBeNull(); v.unmount();

    const caps = { coach: true, scan: false, captureMethods: [], device: { enabled: true, ouraConfigured: true } };
    v = render(<CapabilitiesProvider value={{ ...caps, device: { enabled: true, ouraConfigured: false } }}>
      <OnboardingFlow initial={5} initialSettings={answeredProfile()} returnTo="/settings" />
    </CapabilitiesProvider>);
    h.nav.replace.mockClear(); click("Use this plan"); await waitDev(); expect(h.nav.replace).not.toHaveBeenCalled(); v.unmount();

    v = render(<CapabilitiesProvider value={caps}>
      <OnboardingFlow initial={5} initialSettings={answeredProfile()} returnTo="/settings" offerDevice={false} />
    </CapabilitiesProvider>);
    click("Use this plan"); await waitNav("/settings"); expect(qDev()).toBeNull(); v.unmount();

    h.persist.skip.mockClear(); h.persist.done.mockClear(); h.sync.flushOutboxNow.mockClear(); h.nav.replace.mockClear();
    const onFinished = vi.fn();
    v = openFlow({ initial: 0, returnTo: "/settings", onFinished }, defaultSettings());
    fireEvent.click(within(screen.getByRole("dialog", { name: "Profile setup" })).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onFinished).toHaveBeenCalledTimes(1));
    expect([h.persist.skip, h.persist.done, h.sync.flushOutboxNow, h.nav.replace].map((f) => f.mock.calls.length))
      .toEqual([0, 0, 0, 0]);
    v.unmount();

    const onClose = vi.fn(); v = openFlow({ initial: 2, returnTo: "/settings", onFinished: vi.fn(), onClose });
    const dialog = screen.getByRole("dialog", { name: "Profile setup" });
    const nested = document.createElement("div"); nested.setAttribute("role", "dialog");
    const inner = document.createElement("button"); nested.appendChild(inner); dialog.appendChild(nested);
    fireEvent.keyDown(inner, { key: "Escape" }); expect(onClose).not.toHaveBeenCalled();
    nested.remove(); fireEvent.keyDown(dialog, { key: "Escape" }); await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    v.unmount();

    v = openFlow(); expect(screen.queryByRole("dialog", { name: "Profile setup" })).toBeNull();
    click("Close"); expect(h.persist.skip).not.toHaveBeenCalled(); click("Skip setup"); await waitNav();
    expect([h.persist.skip.mock.calls.length, h.persist.done.mock.calls.length]).toEqual([1, 0]); v.unmount();
    h.nav.replace.mockClear(); openFlow({ deviceCapability: { enabled: true, ouraConfigured: false } });
    click("Use this plan"); await waitDev(); click("Close"); expect(h.nav.replace).toHaveBeenCalledWith("/");
  });
});

describe("legacy safety (A093, A092, A087, A088) and footer copy (A3)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 9, 10, 12, 0));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    h.access.status = "pilot"; h.realPicker = false;
  });

  it("stops under-18 birth year, stored minor, and 422 adult_only; checks turning-18 full DOB", async () => {
    let v = openFlow({}, profile({ birthYear: 2012 }));
    expect(screen.getByTestId("minor-stop").textContent).toContain("adults 18 and over");
    expect(qBtn("Use this plan")).toBeNull(); click("Look around"); await waitNav();
    expect([h.persist.skip.mock.calls.length, h.persist.done.mock.calls.length]).toEqual([1, 0]); v.unmount();

    v = openFlow({ initial: 0 }, profile({ birthYear: 2012 })); click("Next");
    expect(screen.getByTestId("minor-stop")).toBeTruthy(); click("I typed my age wrong");
    expect([screen.queryByTestId("minor-stop"), heading()]).toEqual([null, "Body"]); v.unmount();

    h.stored.value = { status: "ready", eligibility: { holds: [], minor: true } };
    v = openFlow({}, profile()); expect(screen.getByTestId("minor-stop")).toBeTruthy(); v.unmount();

    h.stored.value = { status: "ready", eligibility: { holds: [], minor: false } }; h.nav.replace.mockReset();
    const { TargetSaveRefusedError } = await import("@/lib/targets/client");
    h.persist.done.mockRejectedValueOnce(new TargetSaveRefusedError(422, "adult_only"));
    v = openFlow({}, profile({ goal: "maintain", goalRateBpWeek: 0 })); click("Use this plan");
    await waitFor(() => expect(screen.getByTestId("minor-stop")).toBeTruthy());
    expect(h.nav.replace).not.toHaveBeenCalled(); v.unmount();

    v = openFlow({ initial: 0 }, profile({ birthYear: 2008 })); expect(btn("Next").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "2008-12-01" } });
    expect(btn("Next").disabled).toBe(false); click("Next"); expect(screen.getByTestId("minor-stop")).toBeTruthy(); v.unmount();

    openFlow({ initial: 0 }, profile({ birthYear: 2008 }));
    fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "2008-03-01" } });
    click("Next"); expect([screen.queryByTestId("minor-stop"), heading()]).toEqual([null, "Activity"]);
    let st = createOnboardingState(profile({ birthYear: 1996 }));
    expect(isBodyStepComplete(st, "2026-10-10")).toBe(true);
    st = onboardingReducer(st, { type: "edit_body", key: "birthYear", value: "2008" });
    expect(isBodyStepComplete(st, "2026-10-10")).toBe(false);
    st = onboardingReducer(st, { type: "set_birth_date", value: "2008-03-01" });
    expect([isBodyStepComplete(st, "2026-10-10"), onboardingReducer(st, { type: "edit_body", key: "birthYear", value: "2007" }).birthDate])
      .toEqual([true, null]);
  });

  it("runs safety round before Goal, holds pace for pregnant, retries failed reads/writes, and checks A3 copy", async () => {
    let v = openFlow({ initial: 2 }, profile());
    expect([Boolean(screen.getByTestId("safety-round")), heading(), qBtn("Next")]).toEqual([true, "Health & allergies", null]);
    pickPregnant();
    expect([screen.queryByTestId("safety-round"), screen.queryByLabelText("Goal rate"), heading()]).toEqual([null, null, "Goal"]);
    expect([screen.getByText(/no pace to set/).getAttribute("role"), document.activeElement, btn("Next").disabled])
      .toEqual(["status", screen.getByRole("heading", { level: 1 }), false]);
    await next(); await next(); await next(); click("Use this plan");
    await waitFor(() => expect(h.persist.done).toHaveBeenCalledOnce());
    expect([h.persist.done.mock.calls[0][4], h.persist.done.mock.calls[0][6]])
      .toEqual([{ pregnancy: "pregnant", clinicianDiet: false, conditionText: null }, { holds: ["pregnancy"], minor: false }]);
    v.unmount();

    v = openFlow({ initial: 2 }, profile()); click("No, none of these");
    expect(screen.getByLabelText("Goal rate")).toBeTruthy(); v.unmount();

    const none = { picks: [], pregnancy: null, medicines: [], conditionText: "" };
    const ready = { status: "ready" as const, eligibility: { holds: [], minor: false } };
    expect(legacyEligibility(null, ready))
      .toMatchObject({ check: "unanswered", eligibility: { holds: ["clinician_diet"] }, known: { holds: [] } });
    expect(legacyEligibility(none, { status: "failed", eligibility: null }))
      .toMatchObject({ check: "unread", eligibility: { holds: ["clinician_diet"] } });
    expect(legacyEligibility(none, ready))
      .toEqual({ check: "answered", eligibility: { holds: [], minor: false }, known: { holds: [], minor: false } });
    expect(legacyEligibility(none, { status: "ready", eligibility: { holds: ["kidney"], minor: false } }))
      .toMatchObject({ check: "answered", eligibility: { holds: ["kidney"] } });

    const base = profile();
    v = render(<PlanStep state={createOnboardingState(base)} base={base}
      dispatch={() => {}} eligibility={{ holds: ["kidney"], minor: false }} />);
    expectKidneyHold(base); v.unmount();
    v = openFlow({}, base); expect(screen.getByText(/Answer the health questions to set a pace/)).toBeTruthy();
    click("Answer them"); expect(screen.getByTestId("safety-round")).toBeTruthy(); v.unmount();
    h.stored.value = { status: "failed", eligibility: null };
    v = openFlow({ initial: 2 }, base); click("No, none of these"); await next(); await next(); await next();
    expect(screen.getByText(/Couldn’t check your saved health answers/)).toBeTruthy();
    click("Retry"); expect(h.stored.refresh).toHaveBeenCalled(); v.unmount();

    const onClose = vi.fn();
    v = openFlow({ initial: 1, returnTo: "/settings", onFinished: vi.fn(), onClose }, profile());
    expect(qBtn("Skip for now")).toBeNull(); click("Cancel"); await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(h.persist.skip).not.toHaveBeenCalled(); v.unmount();
    v = openFlow({ initial: 1 }, profile()); expect([Boolean(qBtn("Skip for now")), qBtn("Cancel")]).toEqual([true, null]); v.unmount();
    openFlow({ initial: 4 }, profile());
    expect(document.body.textContent ?? "").toContain("Save ingredients you love as Favored whenever you like.");
    expect(document.body.textContent ?? "").not.toMatch(/Favorites/);
  });

  it("re-reads holds on rule/profile changes and retries the whole save when condition write fails", async () => {
    let v = openFlow({ initial: 2 }, profile()); click("Food allergy"); click("Add food rules"); click("Continue");
    expect([h.stored.refresh.mock.calls.length, h.starter.retry.mock.calls.length, heading()]).toEqual([1, 1, "Goal"]); v.unmount();

    h.stored.refresh.mockReset(); const kidney: TargetEligibility = { holds: ["kidney"], minor: false };
    v = openFlow({ initial: 2 }, profile()); click("No, none of these"); await next();
    expect(heading()).toBe("Dietary preferences");
    h.stored.refresh.mockImplementation(async () => { h.stored.value = { status: "ready", eligibility: kidney }; return kidney; });
    click("Save a dietary profile"); expect(h.stored.refresh).toHaveBeenCalledOnce();
    await next(); await next(); expect([heading(), h.stored.refresh.mock.calls.length]).toEqual(["Your plan", 2]);
    expect(screen.queryAllByText(`${expectKidneyHold().rest.kcal.toLocaleString()} kcal`)).toHaveLength(0); v.unmount();

    h.stored.value = { status: "ready", eligibility: { holds: [], minor: false } };
    h.stored.refresh.mockReset().mockImplementation(async () => null); h.nav.replace.mockReset();
    h.persist.done
      .mockImplementationOnce(async (b) => ({
        settings: b, constraintsSaved: false, error: "constraints_unavailable", profileWritten: false,
      }))
      .mockImplementation(async (b) => ({ settings: b, constraintsSaved: true }));
    openFlow({ initial: 2 }, profile()); pickPregnant(); await next(); await next(); await next(); click("Use this plan");
    await waitFor(() => expect(screen.getByText(SAFETY_SAVE_WARNING)).toBeTruthy());
    expect([h.nav.replace.mock.calls.length, btn("Back").disabled]).toEqual([0, false]);
    click("Use this plan"); await waitNav(); expect(h.persist.done).toHaveBeenCalledTimes(2);
    const [first, second] = h.persist.done.mock.calls;
    expect([second[1], second[4], second[6]])
      .toEqual([first[1], { pregnancy: "pregnant", clinicianDiet: false, conditionText: null }, { holds: ["pregnancy"], minor: false }]);
  });
});

describe("cuisine pilot (W5), rule hand-off hint (W5b), and JA-011 sign-out", () => {
  beforeEach(() => { h.starter.useNull = true; h.access.status = "pilot"; });
  const openReview = async () => {
    openFlow({ initial: 3 }); await act(async () => {}); await waitFor(() => expect(h.pilot.read).toHaveBeenCalled());
  };
  const ac = (l: string) => act(async () => { click(l); });
  const ta = () => screen.getByLabelText(/Anything you don.t eat/) as HTMLTextAreaElement;
  const hint = () => document.querySelector('[data-tone="attention"]');
  const blur = (text: string) => act(async () => { fireEvent.change(ta(), { target: { value: text } }); fireEvent.blur(ta()); });

  it("toggles cuisine step by pilot flag, saves vocabulary order when chosen, and tests W5b rule hand-off hints", async () => {
    await openReview(); expect(stepLine()).toBe("Step 4 of 6"); await ac("Next");
    expect([heading(), stepLine(), screen.queryByRole("group", { name: "Cuisines you like" })]).toEqual(["Foods", "Step 5 of 6", null]);
    cleanup(); h.pilot.read.mockResolvedValue(true);
    await openReview(); await waitFor(() => expect(stepLine()).toBe("Step 4 of 7"));
    await ac("Next"); expect([heading(), stepLine()]).toEqual(["Cuisines", "Step 5 of 7"]);
    await ac("Japanese"); await ac("Back"); expect(heading()).toBe("Dietary preferences");
    await ac("Next"); expect(btn("Japanese").getAttribute("aria-pressed")).toBe("true");
    await ac("Next"); expect([heading(), stepLine()]).toEqual(["Foods", "Step 6 of 7"]);
    await ac("Back"); expect(heading()).toBe("Cuisines"); cleanup();

    await openReview(); await waitFor(() => expect(stepLine()).toBe("Step 4 of 7"));
    await ac("Next"); await ac("Korean"); await ac("Italian"); await ac("Next"); await ac("Next"); await ac("Use this plan");
    await waitFor(() => expect(h.persist.done).toHaveBeenCalledOnce());
    expect((h.persist.done.mock.calls[0][0] as Settings).cuisines).toEqual(["italian", "korean"]);
    cleanup(); h.persist.done.mockClear();

    await openReview(); await waitFor(() => expect(stepLine()).toBe("Step 4 of 7"));
    await ac("Next"); await ac("Next"); await ac("Next"); await ac("Use this plan");
    await waitFor(() => expect(h.persist.done).toHaveBeenCalledOnce());
    expect(Object.prototype.hasOwnProperty.call(h.persist.done.mock.calls[0][0], "cuisines")).toBe(false);
    cleanup();

    await openReview(); expect(hint()).toBeNull();
    for (const text of ["I'm allergic to peanuts", "dairy gives me cramps"]) {
      await blur(text); await waitFor(() => expect(hint()?.textContent).toContain("food rule"));
      expect(hint()?.textContent?.toLowerCase()).not.toMatch(/diagnos/); expect(qBtn("Add it as a rule")).toBeTruthy();
    }
    await blur("I keep kosher"); await waitFor(() => btn("Add it as a rule"));
    const search = screen.getByPlaceholderText(/halal, peanut allergy/) as HTMLInputElement;
    const scrollSpy = vi.fn(); search.scrollIntoView = scrollSpy; click("Add it as a rule");
    expect([scrollSpy.mock.calls.length > 0, document.activeElement, heading()]).toEqual([true, search, "Dietary preferences"]);
    await blur("a".repeat(250)); await waitFor(() => expect(hint()?.textContent).toContain("plain likes and dislikes"));
    expect(qBtn("Add it as a rule")).toBeNull();
    await blur("I have celiac"); await waitFor(() => expect(hint()).not.toBeNull());
    await act(async () => { fireEvent.change(ta(), { target: { value: "I have celiac and" } }); }); expect(hint()).toBeNull();
  });

  it("offers quiet reachable Sign out across legacy steps, minor stop, DeviceStep, chat flow, and FirstRun", async () => {
    unbindAccount(); markAccountReady(bindAccount(USER_ID)); h.starter.useNull = false;
    try {
      for (const step of [0, 1, 2, 3, 4, 5]) {
        const v = openFlow({ initial: step }, profile()); expectQuietSignOut(btn("Sign out")); v.unmount();
      }
      let v = openFlow({ initial: 1 }, profile({ birthYear: 2015 })); expectQuietSignOut(btn("Sign out")); v.unmount();
      v = openFlow({ initial: 0, onFinished: vi.fn() }, profile()); expect(qBtn("Sign out")).toBeNull(); v.unmount();
      v = render(<DeviceStep capability={{ enabled: true, ouraConfigured: false }} returnTo="/" onFinish={vi.fn()} showSignOut />);
      expectQuietSignOut(btn("Sign out")); v.unmount();
      v = render(<ConversationalOnboarding />); expectQuietSignOut(btn("Sign out"));
      click("Keep my weight"); await waitFor(() => expect(qBtn("Back")).toBeTruthy()); expectQuietSignOut(btn("Sign out")); v.unmount();

      const handle = currentAccountOrNull()!; const fresh = createOnboardingState(defaultSettings());
      writeAccountItem(handle, "onboarding-legacy-draft", JSON.stringify({
        savedAt: Date.now(), state: { ...fresh, step: 1, body: { ...fresh.body, heightCm: "172" } },
      }));
      v = openFlow({ initial: 0 }, profile()); await act(async () => { click("Sign out"); });
      expect(h.so.notice).toHaveBeenCalledWith(USER_ID); expect(h.so.here).toHaveBeenCalledWith(h.so.auth, USER_ID);
      expect([readLegacyDraft(handle, fresh)?.body.heightCm,
        readLegacyDraft({ userId: "user-other", epoch: handle.epoch + 1 }, fresh)]).toEqual(["172", null]);
      v.unmount();

      h.so.here.mockClear(); h.so.notice.mockResolvedValueOnce(UNSYNCED_MSG);
      v = render(<ConversationalOnboarding />); await act(async () => { click("Sign out"); });
      expect(h.so.here).not.toHaveBeenCalled();
      expect(screen.getByText(/1 change is not synced yet/).getAttribute("role")).toBe("status");
      expect(btn("Sign out anyway").getAttribute("data-armed")).toBe("true");
      await act(async () => { click("Sign out anyway"); }); expect(h.so.here).toHaveBeenCalledWith(h.so.auth, USER_ID); v.unmount();

      let answer: (t: string | null) => void = () => undefined;
      h.so.notice.mockClear().mockReturnValueOnce(new Promise((r) => { answer = r; })); h.so.here.mockClear();
      v = openFlow({ initial: 0 }, profile()); fireEvent.click(btn("Sign out")); fireEvent.click(btn("Sign out"));
      expect(btn("Sign out").disabled).toBe(true); await waitFor(() => expect(h.so.notice).toHaveBeenCalledTimes(1));
      await act(async () => { answer(null); }); expect(h.so.here).toHaveBeenCalledTimes(1); v.unmount();

      h.so.here.mockClear(); h.so.notice.mockRejectedValueOnce(new Error("storage closed"));
      v = openFlow({ initial: 0 }, profile()); await act(async () => { click("Sign out"); });
      expect(await screen.findByText(/Sign out did not finish/)).toBeTruthy();
      expect([h.so.here.mock.calls.length, btn("Sign out anyway").disabled]).toEqual([0, false]); v.unmount();

      window.localStorage.clear(); v = render(<FirstRun><p>Profile step</p></FirstRun>);
      expectQuietSignOut(btn("Sign out"), btn("Get started")); click("Get started");
      expectQuietSignOut(btn("Sign out"), btn("Set my goal")); click("Back");
      expectQuietSignOut(btn("Sign out"), btn("Get started"));
      await act(async () => { click("Sign out"); });
      expect(h.so.notice).toHaveBeenCalledWith(USER_ID); expect(h.so.here).toHaveBeenCalledWith(h.so.auth, USER_ID); v.unmount();

      h.so.here.mockClear(); h.so.notice.mockResolvedValueOnce(UNSYNCED_MSG);
      window.localStorage.clear(); v = render(<FirstRun><p>Profile step</p></FirstRun>); click("Get started");
      await act(async () => { click("Sign out"); });
      const n = screen.getByText(/1 change is not synced yet/);
      expect([h.so.here.mock.calls.length, n.getAttribute("role"), n.closest(".matte") !== null]).toEqual([0, "status", true]);
      expect(btn("Sign out anyway").getAttribute("data-armed")).toBe("true");
      await act(async () => { click("Sign out anyway"); }); expect(h.so.here).toHaveBeenCalledWith(h.so.auth, USER_ID); v.unmount();

      h.so.notice.mockClear().mockReturnValueOnce(new Promise((r) => { answer = r; })); h.so.here.mockClear();
      render(<FirstRun><p>Profile step</p></FirstRun>); fireEvent.click(btn("Sign out")); fireEvent.click(btn("Sign out"));
      expect([btn("Sign out").disabled, btn("Get started").disabled]).toEqual([true, true]);
      await waitFor(() => expect(h.so.notice).toHaveBeenCalledTimes(1));
      await act(async () => { answer(null); }); expect(h.so.here).toHaveBeenCalledTimes(1);
    } finally { unbindAccount(); }
  });
});
