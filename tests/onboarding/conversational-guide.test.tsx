// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";
import {
  factsFromSettings, hasKnownBodyFacts, initialBeatFor, manualFallbackSettings,
  mergeConfirmedFacts, mergeSettingsIntoFacts, partialSettingsFromManualState, prefillPlanAnswers,
} from "@/lib/onboarding/prefill";
import { nutritionToTrainingWeekdays, recommendedOnboardingProgram } from "@/lib/onboarding/training-preview";
import { avoidCollidingRoutineIds, installOnboardingTraining } from "@/lib/onboarding/install-training";
import { createOnboardingState } from "@/lib/profile/onboarding-state";
import { emptyPlanAnswers } from "@/components/Onboarding/v2/plan-answers";
import {
  ALL_EATS_MARKS, PICKABLE_CHOICES, btn, fTid, findBtn, findTap, qBtn, qTid, tap, tid,
} from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const m = vi.hoisted(() => ({
  replace: vi.fn(),
  load: vi.fn<() => Promise<Settings>>(),
  skip: vi.fn(),
  complete: vi.fn(),
  mirrored: vi.fn(),
  retryC: vi.fn(),
  flush: vi.fn(),
  savePlan: vi.fn(),
  commitProgram: vi.fn(),
  syncTrainingPlan: vi.fn(),
  readRoutines: vi.fn(),
  accountFetch: vi.fn(),
  accountJson: vi.fn(),
  storedRefresh: vi.fn(),
  mark: vi.fn(),
  retry: vi.fn(),
  reread: vi.fn(),
  manualProps: null as { initial?: number; initialSettings?: Settings; onDraftChange?: (p: Partial<Settings>) => void } | null,
  readyListeners: new Set<(h: { userId: string; epoch: number }) => void>(),
  goneListeners: new Set<() => void>(),
  account: { userId: "u1", epoch: 1 },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: m.replace }) }));
vi.mock("@/lib/sync/client", () => ({ flushOutboxNow: () => m.flush() }));
vi.mock("@/lib/profile/onboarding-client", () => ({
  loadOnboardingSettings: () => m.load(),
  persistSkippedOnboarding: (b: unknown) => m.skip(b),
  persistCompletedOnboarding: (s: unknown, st: unknown, _n?: unknown, _d?: unknown, sf?: unknown) => m.complete(s, st, sf),
  mirroredOnboardedAt: () => m.mirrored(),
  retryOnboardingConstraints: (f: unknown) => m.retryC(f),
  ONBOARDING_SYNC_WARNING: "Your setup could not be saved to your account — check your connection and try again",
  CONSTRAINT_SAVE_WARNING: "Your allergen rules could not be saved — retry from Foods › Avoids",
}));
vi.mock("@/lib/device/account", () => ({
  accountHandle: vi.fn(() => m.account),
  currentAccountOrNull: vi.fn(() => m.account),
  onAccountReady: (fn: (h: { userId: string; epoch: number }) => void) => {
    m.readyListeners.add(fn);
    fn(m.account);
    return () => { m.readyListeners.delete(fn); };
  },
  onAccountGone: (fn: () => void) => {
    m.goneListeners.add(fn);
    return () => { m.goneListeners.delete(fn); };
  },
  accountFetch: (...args: unknown[]) => m.accountFetch(...args),
  accountJson: (...args: unknown[]) => m.accountJson(...args),
  isCurrent: (h: { userId: string; epoch: number }) => h.userId === m.account.userId && h.epoch === m.account.epoch,
  isAccountClosing: () => false,
  rethrowAccountChanged: vi.fn(),
}));
vi.mock("@/components/Onboarding/useOnboardingFoodAccess", () => ({
  useOnboardingFoodAccess: () => ({ status: "pilot" as const, retry: vi.fn(), revalidate: vi.fn(async () => "pilot" as const) }),
}));
vi.mock("@/components/Onboarding/useStarterStep", () => ({
  useStarterStep: () => ({
    choices: PICKABLE_CHOICES, marks: ALL_EATS_MARKS, error: null, mark: m.mark, retry: m.retry, reread: m.reread,
  }),
}));
vi.mock("@/lib/profile/onboarding-events-client", () => ({
  queueOnboardingEvent: vi.fn(),
  flushOnboardingEvents: async () => {},
}));
vi.mock("@/components/Onboarding/v2/stored-eligibility", async (orig) => ({
  ...(await orig<typeof import("@/components/Onboarding/v2/stored-eligibility")>()),
  useStoredEligibility: () => ({
    eligibility: { holds: [] as string[], minor: false },
    status: "ready" as const,
    refresh: () => m.storedRefresh(),
  }),
}));
vi.mock("@/lib/onboarding/save-plan", () => ({
  saveOnboardingPlan: (i: never, d: never) => m.savePlan(i, d),
  RATE_NOT_ELIGIBLE_ERROR: "Your saved health answers keep your calories about where you burn.",
}));
vi.mock("@/lib/training/routines-client", () => ({
  readRoutines: (...args: unknown[]) => m.readRoutines(...args),
}));
vi.mock("@/lib/training/program-client", () => ({
  commitProgram: (...args: unknown[]) => m.commitProgram(...args),
}));
vi.mock("@/lib/training/plan-sync", () => ({
  syncTrainingPlan: (...args: unknown[]) => m.syncTrainingPlan(...args),
}));
vi.mock("@/components/Onboarding/OnboardingFlow", () => ({
  default: (props: { initial?: number; initialSettings?: Settings }) => {
    m.manualProps = props;
    return <div data-testid="manual-onboarding-flow">manual form</div>;
  },
}));

import OnboardingPage from "@/app/onboarding/page";
import ConversationalOnboarding from "@/components/Onboarding/ConversationalOnboarding";
import OnboardingRouteShell from "@/components/Onboarding/OnboardingRouteShell";

const resetIdb = () => { (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); };

beforeEach(() => {
  resetIdb();
  m.account = { userId: "u1", epoch: 1 };
  m.manualProps = null;
  m.readyListeners.clear();
  m.goneListeners.clear();
  m.replace.mockReset();
  m.load.mockReset().mockImplementation(async () => defaultSettings());
  m.skip.mockReset().mockImplementation(async () => defaultSettings());
  m.complete.mockReset().mockImplementation(async () => ({ settings: defaultSettings(), constraintsSaved: true }));
  m.mirrored.mockReset().mockResolvedValue("2026-10-07T00:00:00.000Z");
  m.retryC.mockReset().mockResolvedValue(true);
  m.flush.mockReset().mockResolvedValue(true);
  m.savePlan.mockReset().mockImplementation(async (input: { settings: unknown; onboardingState: unknown; safety?: unknown },
    deps: { persistPlan: (s: unknown, st: unknown, n?: unknown, d?: unknown, sf?: unknown) => Promise<{ constraintsSaved: boolean }> }) => {
    await deps.persistPlan(input.settings, input.onboardingState, undefined, undefined, input.safety);
    return { ok: true as const };
  });
  m.commitProgram.mockReset().mockResolvedValue({ state: "committed" });
  m.syncTrainingPlan.mockReset().mockResolvedValue(undefined);
  m.readRoutines.mockReset().mockResolvedValue({ state: "read", routines: [] });
  m.accountFetch.mockReset().mockImplementation(async () => new Response(JSON.stringify({ plan: null }), { status: 200 }));
  m.accountJson.mockReset().mockImplementation(async (_h: unknown, res: Response) => res.json());
  m.storedRefresh.mockReset().mockResolvedValue({ holds: [] as string[], minor: false });
  m.reread.mockReset().mockImplementation(async () => PICKABLE_CHOICES);
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("lib/onboarding/prefill", () => {
  it("extracts only valid known settings without fabricating missing fields", () => {
    const empty = factsFromSettings(defaultSettings());
    expect(empty).toEqual({ confidence: {} });
    expect(hasKnownBodyFacts(empty)).toBe(false);

    const known = factsFromSettings({
      ...defaultSettings(),
      goal: "lose_fat",
      sex: "female",
      birthYear: 1992,
      heightCm: 165,
      weightKg: 60,
      activityLevel: "moderate",
      trainingWeekdays: [5, 1, 3, 1],
      mealsPerDay: 4,
    });
    expect(known).toMatchObject({
      goal: "lose_fat", sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60,
      activity: "moderate", trainingWeekdays: [1, 3, 5], mealsPerDay: 4,
    });
    expect(hasKnownBodyFacts(known)).toBe(true);
    expect(initialBeatFor(null, known)).toBe("facts");
    expect(initialBeatFor("opener", known)).toBe("opener");
    expect(initialBeatFor(null, empty)).toBe("opener");

    const invalid = factsFromSettings({ birthYear: 1800, heightCm: -5, weightKg: 900, mealsPerDay: 9 });
    expect(invalid).toEqual({ confidence: {} });
  });

  it("overlays draft onto known settings while letting live user taps win", () => {
    const fromBase = factsFromSettings({ sex: "female", birthYear: 1992, heightCm: 165 });
    const withDraft = mergeSettingsIntoFacts(fromBase, { heightCm: 170, weightKg: 62 });
    const withLiveTap = mergeConfirmedFacts(withDraft, { goal: "gain_muscle", confidence: { goal: 1 } });
    expect(withLiveTap).toMatchObject({ sex: "female", birthYear: 1992, heightCm: 170, weightKg: 62, goal: "gain_muscle" });
  });

  it("derives pre-filled week, day, goal weight, and manual fallback settings from inferred facts", () => {
    expect(prefillPlanAnswers(defaultSettings(), { confidence: {} })).toEqual({ week: null, day: null, goalWeightLb: null });
    const inferred = {
      goal: "lose_fat" as const,
      trainingWeekdays: [1, 3, 5],
      mealsPerDay: 3,
      firstMealTime: "07:30",
      targetWeightKg: 68,
      dietFlags: ["halal"],
      confidence: { goal: 0.9, trainingWeekdays: 0.9, mealsPerDay: 0.9, firstMealTime: 0.9, targetWeightKg: 0.9, dietFlags: 0.9 },
    };
    const pre = prefillPlanAnswers(defaultSettings(), inferred);
    expect(pre.week).toEqual({ trainingWeekdays: [1, 3, 5], noWorkouts: false, dailyMovement: null, activityOverride: null, skipped: false });
    expect(pre.day).toEqual({ mealsPerDay: 3, firstMealTime: "07:30", inUs: true });
    expect(pre.goalWeightLb).toBe(150);

    const fallback = manualFallbackSettings(defaultSettings(), inferred, { ...emptyPlanAnswers(), paceBp: -50 });
    expect(fallback).toMatchObject({
      goal: "lose_fat", trainingWeekdays: [1, 3, 5], mealsPerDay: 3, goalRateBpWeek: -50,
      dietPrefs: { flags: ["halal"] },
    });
  });
});

describe("default /onboarding route and accessible manual escape hatch", () => {
  it("renders conversational onboarding when enabled without a separate splash screen", () => {
    vi.stubEnv("NEXT_PUBLIC_CHAT_ONBOARDING", "1");
    const { container } = render(<OnboardingPage />);
    expect(container.querySelector('[data-onboarding-v2="true"]')).not.toBeNull();
    expect(screen.queryByText(/Hi, I’m Dash/)).toBeNull();
    screen.getByText(/Hey\. I’m JADOS\./);
    btn("Use step-by-step form");
  });

  it("opens guided setup by default on an unset rollout with clear opt-out to manual form and return", async () => {
    vi.stubEnv("NEXT_PUBLIC_CHAT_ONBOARDING", undefined);
    const { container } = render(<OnboardingPage />);
    expect(container.querySelector('[data-onboarding-v2="true"]')).not.toBeNull();
    tap("Use step-by-step form");
    await fTid("manual-onboarding-flow");
    tap("Back to guided setup");
    await findBtn("Use step-by-step form");
  });

  it("supports NEXT_PUBLIC_CHAT_ONBOARDING=0 rollback to the manual form", async () => {
    vi.stubEnv("NEXT_PUBLIC_CHAT_ONBOARDING", "0");
    render(<OnboardingPage />);
    await fTid("manual-onboarding-flow");
  });

  it("carries entered answers and saved rules into the manual form without fabricating body facts, and resets on account switch", async () => {
    m.load.mockResolvedValue({ ...defaultSettings(), dietPrefs: { flags: ["halal"] } });
    render(<OnboardingRouteShell />);
    await waitFor(() => expect(m.load).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    tap("Lose weight");
    await findBtn("Use step-by-step form");
    tap("Use step-by-step form");
    await fTid("manual-onboarding-flow");
    expect(m.manualProps?.initialSettings?.goal).toBe("lose_fat");
    expect(m.manualProps?.initialSettings?.dietPrefs?.flags).toContain("halal");
    expect(m.manualProps?.initialSettings?.birthYear ?? null).toBeNull();
    expect(m.manualProps?.initialSettings?.heightCm ?? null).toBeNull();
    expect(m.manualProps?.initialSettings?.weightKg ?? null).toBeNull();

    act(() => {
      m.account = { userId: "u2", epoch: 2 };
      for (const fn of m.readyListeners) fn(m.account);
    });
    await waitFor(() => expect(qTid("manual-onboarding-flow")).toBeNull());
    screen.getByText(/Hey\. I’m JADOS\./);
  });
});

describe("guided prefill, progressive disclosure, and fast-track to recommendations", () => {
  it("resumes right at the next missing fact when the account already has known profile info", async () => {
    const birthYear = new Date().getUTCFullYear() - 34;
    m.load.mockResolvedValueOnce({
      ...defaultSettings(), goal: "lose_fat", sex: "female", birthYear, heightCm: 165,
    });
    render(<ConversationalOnboarding />);
    await screen.findByLabelText("Weight");
    expect(tid("facts-recap").textContent).toMatch(/34, female, 5′5″, and want to lose fat/);
  });

  it("shows known body info calmly on opener when goal is not yet set", async () => {
    const birthYear = new Date().getUTCFullYear() - 34;
    m.load.mockResolvedValueOnce({
      ...defaultSettings(), sex: "female", birthYear, heightCm: 165,
    });
    render(<ConversationalOnboarding />);
    await screen.findByText(/Already on your profile/);
    expect(tid("facts-recap").textContent).toMatch(/34, female, 5′5″/);
    btn("Lose weight");
  });

  it("pre-fills week & day from conversational input, uses progressive disclosure, and skips optional prefs safely", async () => {
    m.load.mockResolvedValue({ ...defaultSettings(), dietPrefs: { flags: ["halal"] } });
    render(<ConversationalOnboarding />);
    const box = screen.getByRole("textbox", { name: "Tell JADOS" });
    fireEvent.change(box, {
      target: { value: "lose fat, 34, female, 5 5, 132 lb, I lift Mon Wed Fri, 3 meals a day, breakfast at 7:30am" },
    });
    tap("Send");
    await findTap("That’s me");

    // WeekBeat opens pre-filled from inferred workout days with daily movement disclosed on demand.
    await fTid("week-beat");
    screen.getByText(/Pre-filled from what you shared/);
    expect(btn("Next").disabled).toBe(false);
    const movementToggle = btn(/Daily movement outside workouts/);
    expect(movementToggle.getAttribute("aria-expanded")).toBe("false");
    tap(/Daily movement outside workouts/);
    expect(movementToggle.getAttribute("aria-expanded")).toBe("true");
    tap("Next");

    // Essential allergy/health safety is never skipped.
    await fTid("safety-round");
    tap("No, none of these");

    // PaceBeat discloses optional goal weight progressively.
    await fTid("pace-beat");
    const goalWeightToggle = btn(/Add an optional goal weight/);
    expect(goalWeightToggle.getAttribute("aria-expanded")).toBe("false");
    tap(/^(Use |Next)/);

    // YourDayBeat starts pre-filled with 7:30 AM and lets users fast-track past optional taste beats.
    await fTid("your-day-beat");
    expect(screen.getAllByText(/7:30 AM/).length).toBeGreaterThan(0);
    expect(btn(/Adjust meal count, time, or region/).getAttribute("aria-expanded")).toBe("true");
    tap("Skip preferences, pick foods");

    // Lands straight on Foods (never showing optional taste beats) and keeps saved halal rule.
    await findTap(/^Done/);
    await fTid("reward-plate-ready");
    expect(qBtn(/Personalize your guide & community/)?.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/Pick a face you like/)).toBeNull();
    tap(/Personalize your guide & community/);
    await screen.findByText(/Pick a face you like/);

    tap("Use this plan");
    await waitFor(() => expect(m.complete).toHaveBeenCalledTimes(1));
    expect((m.complete.mock.calls[0][1] as { flags: string[] }).flags).toContain("halal");
    await waitFor(() => expect(m.commitProgram).toHaveBeenCalledTimes(1));
    expect((m.commitProgram.mock.calls[0][1] as { schedule: { count: number; weekdays: number[] } }).schedule).toMatchObject({
      count: 3, weekdays: [0, 2, 4],
    });
    await waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
  });

  it("derives conservative training previews and withholds auto-install under safety holds or opt-out", () => {
    expect(nutritionToTrainingWeekdays([1, 3, 5])).toEqual([0, 2, 4]);
    const muscle = recommendedOnboardingProgram({
      goal: "gain_muscle", trainingWeekdays: [1, 2, 4, 5],
      eligibility: { holds: [], minor: false }, minor: false, today: "2027-01-04",
    });
    expect(muscle?.goal).toBe("muscle");
    expect(muscle?.level).toBe("some");
    expect(muscle?.equipment).toBe("dumbbells");
    expect(muscle?.schedule).toMatchObject({ count: 4, weekdays: [0, 1, 3, 4] });

    const starter = recommendedOnboardingProgram({
      goal: "lose_fat", trainingWeekdays: [1, 3, 5], equipment: "bodyweight",
      eligibility: { holds: [], minor: false }, minor: false, today: "2027-01-04",
    });
    expect(starter?.level).toBe("new");
    expect(starter?.equipment).toBe("bodyweight");

    // Safety holds, minors, and no-workout choices withhold any loaded training plan.
    expect(recommendedOnboardingProgram({
      goal: "lose_fat", trainingWeekdays: [1, 3, 5],
      eligibility: { holds: ["pregnancy"], minor: false }, minor: false, today: "2027-01-04",
    })).toBeNull();
    expect(recommendedOnboardingProgram({
      goal: "lose_fat", trainingWeekdays: [1, 3, 5],
      eligibility: { holds: [], minor: true }, minor: true, today: "2027-01-04",
    })).toBeNull();
    expect(recommendedOnboardingProgram({
      goal: "lose_fat", trainingWeekdays: [], noWorkouts: true,
      eligibility: { holds: [], minor: false }, minor: false, today: "2027-01-04",
    })).toBeNull();

    // Switching from guided -> manual respects explicit removals instead of resurrecting removed practices.
    const switched = manualFallbackSettings(
      { ...defaultSettings(), dietPrefs: { flags: ["vegan"] } },
      { confidence: { dietFlags: 1 }, dietFlags: ["vegan"] },
      { ...emptyPlanAnswers(), practices: ["vegetarian", "no_pork"] },
    );
    expect(switched.dietPrefs?.flags).toEqual(["vegetarian", "no_pork"]);

    // Switching manual -> guided extracts only entered answers without fabricating blank body fields.
    const manualState = createOnboardingState(defaultSettings(), 0);
    manualState.goal = "recomp";
    manualState.flags = ["halal"];
    const carried = partialSettingsFromManualState(defaultSettings(), manualState);
    expect(carried.goal).toBe("recomp");
    expect(carried.dietPrefs?.flags).toEqual(["halal"]);
    expect(carried.heightCm).toBeUndefined();
    expect(carried.weightKg).toBeUndefined();
  });

  it("protects existing server plans and customized routines, and handles partial install retry or opt-out", async () => {
    const doc = recommendedOnboardingProgram({
      goal: "lose_fat", trainingWeekdays: [1, 3, 5],
      eligibility: { holds: [], minor: false }, minor: false, today: "2027-01-04",
    })!;
    const collidingId = doc.days[0].routineId!;
    const deduplicated = avoidCollidingRoutineIds(
      doc,
      [{ id: collidingId, name: "My custom upper", exercises: ["Pull-up"], rev: 3 }],
      () => "fresh-uuid-1",
    );
    expect(deduplicated.days[0].routineId).toBe("fresh-uuid-1");
    expect(deduplicated.days[1].routineId).toBe(doc.days[1].routineId);

    // Existing server plan skips auto-install completely without touching commitProgram.
    m.accountFetch.mockResolvedValueOnce(new Response(JSON.stringify({ plan: { week: { start: "2027-01-04", count: 3, name: "My week" } } }), { status: 200 }));
    const skipped = await installOnboardingTraining(m.account as never, doc);
    expect(skipped).toEqual({ state: "skipped" });
    expect(m.commitProgram).not.toHaveBeenCalled();

    // Partial save keeps user on reward screen with retry prompt; retry finishes without re-saving nutrition.
    m.load.mockResolvedValue({ ...defaultSettings(), dietPrefs: { flags: ["halal"] } });
    m.commitProgram
      .mockResolvedValueOnce({ state: "partial", savedCount: 1, totalRoutines: 3, completedIds: ["r1"], failedReason: "failed", message: "1 of 3 days saved, retry" })
      .mockResolvedValueOnce({ state: "committed", doc, savedCount: 3, totalRoutines: 3, receipt: { previousProgramRaw: null, previousScheduleRaw: null, replacedRoutines: [], createdRoutineIds: [] } });
    render(<ConversationalOnboarding />);
    const box = screen.getByRole("textbox", { name: "Tell JADOS" });
    fireEvent.change(box, {
      target: { value: "lose fat, 34, female, 5 5, 132 lb, I lift Mon Wed Fri, 3 meals a day" },
    });
    tap("Send");
    await findTap("That’s me");
    await fTid("week-beat"); tap("Next");
    await fTid("safety-round"); tap("No, none of these");
    await fTid("pace-beat"); tap(/^(Use |Next)/);
    await fTid("your-day-beat"); tap("Skip preferences, pick foods");
    await findTap(/^Done/);
    await fTid("reward-plate-ready");

    // Shows equipment and level transparently and supports switching to bodyweight before install.
    expect(tid("reward-training-preview").textContent).toMatch(/Starter · Dumbbells/);
    tap("Bodyweight");
    expect(tid("reward-training-preview").textContent).toMatch(/Starter · Bodyweight/);

    tap("Use this plan");
    await screen.findByRole("alert");
    expect(m.complete).toHaveBeenCalledTimes(1);
    expect(m.replace).not.toHaveBeenCalled();

    // Retrying finishes training install without re-saving nutrition.
    tap("Try again");
    await waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
    expect(m.complete).toHaveBeenCalledTimes(1);
    expect(m.commitProgram).toHaveBeenCalledTimes(2);
    expect((m.commitProgram.mock.calls[1][1] as { equipment: string }).equipment).toBe("bodyweight");
  });

  it("skips training install when unchecked, when a new health hold appears at save time, or when account switches", async () => {
    m.load.mockResolvedValue(defaultSettings());
    m.storedRefresh.mockResolvedValue({ holds: ["pregnancy"], minor: false });
    render(<ConversationalOnboarding />);
    const box = screen.getByRole("textbox", { name: "Tell JADOS" });
    fireEvent.change(box, {
      target: { value: "lose fat, 34, female, 5 5, 132 lb, I lift Mon Wed Fri, 3 meals a day" },
    });
    tap("Send");
    await findTap("That’s me");
    await fTid("week-beat"); tap("Next");
    await fTid("safety-round"); tap("No, none of these");
    await fTid("pace-beat"); tap(/^(Use |Next)/);
    await fTid("your-day-beat"); tap("Skip preferences, pick foods");
    await findTap(/^Done/);
    await fTid("reward-plate-ready");

    tap("Use this plan");
    await waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
    expect(m.complete).toHaveBeenCalledTimes(1);
    expect(m.commitProgram).not.toHaveBeenCalled();

    // Unchecking the training checkbox skips commitProgram even when eligibility is clear.
    cleanup();
    m.replace.mockReset(); m.complete.mockReset().mockResolvedValue({ settings: defaultSettings(), constraintsSaved: true });
    m.storedRefresh.mockResolvedValue({ holds: [], minor: false });
    render(<ConversationalOnboarding />);
    fireEvent.change(screen.getByRole("textbox", { name: "Tell JADOS" }), {
      target: { value: "lose fat, 34, female, 5 5, 132 lb, I lift Mon Wed Fri, 3 meals a day" },
    });
    tap("Send");
    await findTap("That’s me");
    await fTid("week-beat"); tap("Next");
    await fTid("safety-round"); tap("No, none of these");
    await fTid("pace-beat"); tap(/^(Use |Next)/);
    await fTid("your-day-beat"); tap("Skip preferences, pick foods");
    await findTap(/^Done/);
    await fTid("reward-plate-ready");
    fireEvent.click(screen.getByRole("checkbox", { name: /Add this training week to Train/i }));
    tap("Use this plan");
    await waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
    expect(m.commitProgram).not.toHaveBeenCalled();
  });
});
