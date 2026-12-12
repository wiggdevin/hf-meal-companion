// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
/**
 * The onboarding v2 shell (BRIEF.md §4/§6): one scroller, one declared AI scope, the dock
 * morphing between beats with no page transition, and lane 5's own wiring — the real safety and
 * foods cards (branched on `foodAccess.status`), the reward plate, and the "Use this plan" write
 * path (UI-NEEDS ONB2-WIRE).
 *
 * GPT-6 Sol review (2026-10-07, two rounds, lane 2) added most of the beat-sequencing cases here:
 * a real default exit instead of a silent no-op, a reward confirm that actually finishes instead
 * of looping on itself and is honestly labelled when it has nothing real to save, a safety beat
 * that only advances on "No, none of these" or a confirmed rule review, and a leave that only navigates
 * once the account's sync gate actually holds. Lane 5 (2026-10-07) replaced the lane-2 placeholder
 * assertions for safety/foods/reward with the real wired content, and added the write-path cases.
 * The stream's beat change is sequential (`AnimatePresence mode="wait"`), so a test after a
 * beat-changing click awaits the new beat's own content.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionConfig } from "motion/react";
import { defaultSettings } from "@/lib/store";
import { saveOnboardingDraft } from "./v2/draft-store";
import ConversationalOnboarding, { ONBOARDING_SCOPE } from "./ConversationalOnboarding";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const loadOnboardingSettings = vi.fn(async () => defaultSettings());
const persistSkippedOnboarding = vi.fn(async (_base: unknown) => defaultSettings());
const persistCompletedOnboarding = vi.fn(
  async (_settings: unknown, _state: unknown, _safety?: unknown) =>
    ({ settings: defaultSettings(), constraintsSaved: true }));
const mirroredOnboardedAt = vi.fn(async (): Promise<string | null> => "2026-10-07T00:00:00.000Z");
const retryOnboardingConstraints = vi.fn(async (_flags: unknown) => true);
vi.mock("@/lib/profile/onboarding-client", () => ({
  loadOnboardingSettings: () => loadOnboardingSettings(),
  persistSkippedOnboarding: (base: unknown) => persistSkippedOnboarding(base),
  persistCompletedOnboarding: (settings: unknown, state: unknown, _now?: unknown, _deps?: unknown,
    safety?: unknown) => persistCompletedOnboarding(settings, state, safety),
  mirroredOnboardedAt: () => mirroredOnboardedAt(),
  retryOnboardingConstraints: (flags: unknown) => retryOnboardingConstraints(flags),
  ONBOARDING_SYNC_WARNING: "Your setup could not be saved to your account — check your connection and try again",
  CONSTRAINT_SAVE_WARNING: "Your allergen rules could not be saved — retry from Foods › Avoids",
}));
const flushOutboxNow = vi.fn(async () => true);
vi.mock("@/lib/sync/client", () => ({ flushOutboxNow: () => flushOutboxNow() }));
vi.mock("@/lib/device/account", () => ({
  accountHandle: vi.fn(() => ({ userId: "u1" })),
  currentAccountOrNull: vi.fn(() => ({ userId: "u1", epoch: 1 })),
  // Matches the real module's own contract ("fires at once when an account is already ready").
  onAccountReady: (fn: (h: { userId: string; epoch: number }) => void) => {
    fn({ userId: "u1", epoch: 1 });
    return () => {};
  },
  onAccountGone: () => () => {},
  // The extract client's model leg: unreachable in tests, so typed answers use the local reading.
  accountFetch: vi.fn(async () => { throw new Error("offline in tests"); }),
  accountJson: vi.fn(),
  rethrowAccountChanged: vi.fn(),
}));

const foodAccess = vi.hoisted(() => ({
  status: "unavailable" as "checking" | "pilot" | "legacy" | "review" | "unavailable",
}));
const starterFixture = vi.hoisted(() => ({
  choices: null as readonly { id: string; role: string }[] | null,
  marks: {} as Record<string, string>,
  error: null as string | null,
}));
const starterSpies = vi.hoisted(() => ({
  mark: vi.fn(), retry: vi.fn(), reread: vi.fn(async () => starterFixture.choices),
}));
vi.mock("@/components/Onboarding/useOnboardingFoodAccess", () => ({
  useOnboardingFoodAccess: () => ({ status: foodAccess.status, retry: vi.fn(),
    revalidate: vi.fn(async () => foodAccess.status) }),
}));
vi.mock("@/components/Onboarding/useStarterStep", () => ({
  useStarterStep: () => ({
    choices: starterFixture.choices, marks: starterFixture.marks, error: starterFixture.error,
    mark: starterSpies.mark, retry: starterSpies.retry, reread: starterSpies.reread,
  }),
}));
const persistStarterSelection = vi.fn(async (_marks: unknown, _choices: unknown) => 0);
/** `saveOnboardingPlan` (lib/onboarding/save-plan.ts, tested in its own suite) stood in by its
 *  contract: it calls the shell's `persistPlan`/`retryConstraints` deps, writes the foods, drains. */
type SaveDeps = {
  persistPlan: (settings: unknown, state: unknown, now?: unknown, deps?: unknown, safety?: unknown)
    => Promise<{ constraintsSaved: boolean; profileWritten?: false }>;
  retryConstraints: (flags: unknown) => Promise<boolean>;
};
const saveOnboardingPlan = vi.fn(async (input: {
  settings: unknown; onboardingState: { flags: unknown }; starter?: { marks: unknown } | null;
  safety?: unknown;
}, deps: SaveDeps) => {
  const written = await deps.persistPlan(input.settings, input.onboardingState, undefined, undefined, input.safety);
  // G7: a failed safety-condition write saved nothing; the real save-plan offers the step again.
  if (written.profileWritten === false) return { ok: false as const, error: "Your health answers could not be saved" };
  if (!written.constraintsSaved && !await deps.retryConstraints(input.onboardingState.flags)) {
    return { ok: false as const, error: "Your allergen rules could not be saved — retry from Foods › Avoids" };
  }
  if (input.starter) await persistStarterSelection(input.starter.marks, []);
  if (!await flushOutboxNow() || await mirroredOnboardedAt() === null) {
    return { ok: false as const, error: "Your setup could not be saved to your account — check your connection and try again" };
  }
  return { ok: true as const };
});
/** Followups #18: every event the shell queues, as queued. */
const telemetryEvents = vi.hoisted(() => ({ list: [] as Record<string, unknown>[] }));
vi.mock("@/lib/profile/onboarding-events-client", () => ({
  queueOnboardingEvent: (event: Record<string, unknown>) => { telemetryEvents.list.push(event); },
  flushOnboardingEvents: async () => {},
}));
/** The account's stored pace holds (stored-eligibility.ts): none unless a test sets them. */
const storedHolds = vi.hoisted(() => ({
  value: { holds: [] as string[], minor: false },
  status: "ready" as "loading" | "ready" | "failed",
  /** What a re-read answers (the routing awaits it while the first read is not ready). */
  refresh: null as null | (() => Promise<{ holds: string[]; minor: boolean } | null>),
}));
vi.mock("@/components/Onboarding/v2/stored-eligibility", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Onboarding/v2/stored-eligibility")>()),
  useStoredEligibility: () => ({
    eligibility: storedHolds.status === "ready" ? storedHolds.value : null,
    status: storedHolds.status,
    refresh: storedHolds.refresh ?? (async () => storedHolds.value),
  }),
}));
vi.mock("@/lib/onboarding/save-plan", () => ({
  saveOnboardingPlan: (input: never, deps: never) => saveOnboardingPlan(input, deps),
  RATE_NOT_ELIGIBLE_ERROR: "Your saved health answers keep your calories about where you burn, so there's no pace to set. Tap Use this plan again.",
}));

beforeEach(() => {
  telemetryEvents.list = [];
  storedHolds.value = { holds: [], minor: false };
  storedHolds.status = "ready";
  storedHolds.refresh = null;
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  foodAccess.status = "unavailable";
  starterFixture.choices = null;
  starterFixture.marks = {};
  starterFixture.error = null;
  starterSpies.reread.mockImplementation(async () => starterFixture.choices);
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

/** Answers every required question the facts beat asks after the goal, one at a time, in US
 *  units (age, sex, height typed as feet and inches, weight in lb). "That's me" only appears once all of them are
 *  confirmed (GPT-6 Sol round-1 BLOCK; live QA 2026-10-07). */
async function fillRemainingRequiredFacts(age = "34"): Promise<void> {
  fireEvent.change(await screen.findByLabelText("Age"), { target: { value: age } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: "Prefer not to say" }));
  fireEvent.change(await screen.findByLabelText("Height"), { target: { value: "5 5" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.change(await screen.findByLabelText("Weight"), { target: { value: "132" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("button", { name: "That’s me" });
}

/** The question-set beats between "That's me" and the foods beat (QUESTION-SET-v2.md §6): the
 *  week (skipped), the safety round ("No, none of these"), the pace (the pre-selected chip), and
 *  "Your day" (accepted as pre-filled), then the three preference questions answered "None of
 *  these". Awaits each sequential stream swap. */
async function passPlanBeats(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
  fireEvent.click(await screen.findByRole("button", { name: "No, none of these" }));
  await screen.findByTestId("pace-beat");
  fireEvent.click(screen.getByRole("button", { name: /^(Use |Next)/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Looks right" }));
  await passPrefsBeats();
}

/** Practices, stay-away foods and cuisines, each answered with the "None of these" tile. */
async function passPrefsBeats(): Promise<void> {
  await screen.findByText("Any food rules you keep?");
  fireEvent.click(screen.getByRole("button", { name: "None of these" }));
  await screen.findByText("Any foods you’d rather skip?");
  fireEvent.click(screen.getByRole("button", { name: "None of these" }));
  await screen.findByText("Which cuisines do you love?");
  fireEvent.click(screen.getByRole("button", { name: "None of these" }));
}

/** A pilot account whose rules allow two foods per group, none marked yet: "Pick for me"
 *  can fill a usable plan (the mocked hook's `mark` is a spy, so the marks stay empty and the
 *  reward beat is NOT ready unless a test marks them itself). */
function pickableFoods(): void {
  foodAccess.status = "pilot";
  starterFixture.choices = [
    { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
    { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
    { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
  ];
}

/** Walks the default flow to the reward beat, awaiting each sequential stream swap. */
async function reachReward(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Lose weight" })); // -> facts
  await fillRemainingRequiredFacts();
  fireEvent.click(screen.getByRole("button", { name: "That’s me" })); // -> week
  await passPlanBeats(); // -> foods
  await screen.findByRole("button", { name: "Pick for me" });
  fireEvent.click(screen.getByRole("button", { name: "Pick for me" })); // -> reward
  // Every required body fact was answered above, so the preview-target computation already has
  // what it needs — the reward card renders "ready", not "preparing".
  await screen.findByTestId("reward-plate-ready");
}

describe("ConversationalOnboarding", () => {
  it("declares one page-level AI scope for the whole flow", () => {
    expect(ONBOARDING_SCOPE).toEqual({ kind: "page", page: "onboarding" });
    const { container } = render(<ConversationalOnboarding />);
    const shell = container.querySelector('[data-onboarding-v2="true"]');
    expect(shell?.getAttribute("data-scope-kind")).toBe("page");
    expect(shell?.getAttribute("data-scope-page")).toBe("onboarding");
  });

  it("draws no companion while COMPANION_UI_ENABLED is off: no mascot, no guide line, no"
    + " Sprout in the copy, and the greeting still reads as High Frequency", () => {
    const { container } = render(<ConversationalOnboarding />);
    screen.getByText(/Hey\. I’m High Frequency\./);
    expect(container.querySelector("[data-pose]")).toBeNull();
    expect(container.querySelector("[data-sprout-guide-size]")).toBeNull();
    expect(container.querySelector("img:not([data-hf-logo])")).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/Sprout/);
  });

  it("stands on the porcelain ground, not the dark .matte scope", () => {
    const { container } = render(<ConversationalOnboarding />);
    const shell = container.querySelector('[data-onboarding-v2="true"]');
    expect(shell?.classList.contains("matte")).toBe(false);
  });

  it("opens on the goal question, no progress bar, no header", () => {
    render(<ConversationalOnboarding />);
    screen.getByText(/What’s your main goal right now\?/);
    expect(screen.queryByRole("progressbar")).toBeNull();
    // Live QA 2026-10-07: the dock is a working text composer, never an empty box.
    screen.getByRole("textbox", { name: "Tell High Frequency" });
  });

  it("never renders the dock as an empty box on any beat: each beat's dock has a real control,"
    + " or there is no dock at all", async () => {
    const { container } = render(<ConversationalOnboarding />);
    const dockControls = () => {
      const dock = container.querySelector('[data-onboarding-dock="true"]');
      if (!dock) return null;
      return dock.querySelectorAll("[data-dock-live] button, [data-dock-live] textarea").length;
    };
    expect(dockControls()).toBeGreaterThan(0); // opener: the composer
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await screen.findByText("How old are you?");
    // facts: the question's own box takes the typing; the dock is voice only, and this device
    // (jsdom) has no voice, so there is no dock at all — never two boxes for one answer.
    expect(dockControls()).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Age"));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await screen.findByTestId("week-beat");
    await vi.waitFor(() => expect(dockControls()).toBeNull()); // week: no dock, its own buttons
    fireEvent.click(screen.getByRole("button", { name: "Skip this" }));
    await screen.findByTestId("safety-round");
    expect(dockControls()).toBeNull(); // safety: no dock
    expect(container.querySelector('[data-empty="true"]')).toBeNull();
  });

  it("a typed answer moves the flow forward with no tap (read on the phone, no model call)", async () => {
    render(<ConversationalOnboarding />);
    const box = screen.getByRole("textbox", { name: "Tell High Frequency" });
    fireEvent.change(box, { target: { value: "lose fat, 34 years old" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    // goal and age are read; the facts beat asks the next question.
    await screen.findByRole("button", { name: "Prefer not to say" });
    expect(screen.getByTestId("facts-recap").textContent).toMatch(/34/);
    expect(screen.getByTestId("facts-recap").textContent).toMatch(/lose fat/);
    // While a question is open, its own box takes the answer in its US unit (a spoken answer in
    // the dock is the voice test's case).
    fireEvent.click(screen.getByRole("button", { name: "Female" }));
    fireEvent.change(await screen.findByLabelText("Height"), { target: { value: "5 10" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByLabelText("Weight");
    expect(screen.getByTestId("facts-recap").textContent).toMatch(/5\u203210\u2033/);
    expect(screen.queryByRole("textbox", { name: "Tell High Frequency" })).toBeNull();
  });

  it("a typed health or allergy detail is never read: it opens the safety card, and the facts"
    + " questions follow it", async () => {
    render(<ConversationalOnboarding />);
    fireEvent.change(screen.getByRole("textbox", { name: "Tell High Frequency" }), { target: { value: "I have a peanut allergy" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByTestId("safety-round");
    screen.getByText(/health or allergy detail/);
    fireEvent.click(screen.getByRole("button", { name: "No, none of these" }));
    // Nothing was answered yet, so the facts beat comes next (not foods).
    await screen.findByText("How old are you?");
  });

  it("advances to the real facts sentence after a goal is picked, with that goal already"
    + " filled in at high confidence (a direct tap is never a guess)", async () => {
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Build muscle" }));
    // The stream swap is sequential (AnimatePresence mode="wait"), so this is awaited.
    await screen.findByText("How old are you?");
    expect(screen.getByTestId("facts-recap").textContent).toBe("You want to build muscle.");
    // "That's me" waits until every required fact is confirmed.
    expect(screen.queryByRole("button", { name: "That’s me" })).toBeNull();
  });

  it("renders a lane slot in place of its placeholder once one is supplied", async () => {
    render(<ConversationalOnboarding slots={{ factsSentence: <p>You&apos;re 34, born 1992.</p> }} />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await screen.findByText("You're 34, born 1992.");
    expect(screen.queryByText(/facts sentence \(lane L3\)/)).toBeNull();
  });

  it("calls a supplied Skip for now at every beat", () => {
    const onSkip = vi.fn();
    render(<ConversationalOnboarding onSkip={onSkip} />);
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("asks once before skipping after an answer, and Keep going stays (UI audit 2026-10-18)", async () => {
    const onSkip = vi.fn();
    render(<ConversationalOnboarding onSkip={onSkip} />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await screen.findByRole("button", { name: "Skip for now" });
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(onSkip).not.toHaveBeenCalled();
    expect(screen.getByText("Skip setup? Your answers won’t be saved.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep going" }));
    expect(screen.queryByText("Skip setup? Your answers won’t be saved.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("without a supplied onSkip, Skip for now still really leaves (Sol review: no silent no-op)", async () => {
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await vi.waitFor(() => expect(persistSkippedOnboarding).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  it("a leave only navigates once the sync gate actually holds, and offers a retry on failure"
    + " (Sol review round 2: a bare finally used to navigate even on a failed sync)", async () => {
    mirroredOnboardedAt.mockResolvedValueOnce(null);
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await screen.findByRole("alert");
    expect(replace).not.toHaveBeenCalled();
    // Retry succeeds once the mirror resolves normally again — leaving() is not stuck "in flight".
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  it("renders the real allergy/condition card before any food UI, and advances only on"
    + " its recognised 'No, none of these' answer, reporting every key tapped", async () => {
    const onAllergyAnswer = vi.fn();
    render(<ConversationalOnboarding onAllergyAnswer={onAllergyAnswer} />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" })); // -> facts
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" })); // -> week
    fireEvent.click(await screen.findByRole("button", { name: "Skip this" })); // -> safety
    await screen.findByTestId("safety-round");
    screen.getByText(/does anything here apply to you/);
    // Neither the pace screen nor any food UI shows before the safety round is answered.
    expect(screen.queryByTestId("pace-beat")).toBeNull();
    expect(screen.queryByText(/Checking your food rules/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "No, none of these" }));
    expect(onAllergyAnswer).toHaveBeenCalledWith("none");
    await screen.findByTestId("pace-beat");
    fireEvent.click(screen.getByRole("button", { name: /^(Use |Next)/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Looks right" }));
    await passPrefsBeats();
    // Advanced past safety: the foods beat's own notice is showing (the fixture's "unavailable"
    // status: a failed check says so and offers Retry, never an endless "Checking…") — awaited
    // directly, since the dock's own escape chip switches mode a beat ahead of the stream's
    // sequential swap and would resolve this `findBy` too early otherwise.
    await screen.findByText(/Couldn’t check your food rules/);
    expect(screen.queryByText(/Checking your food rules/)).toBeNull();
    screen.getByRole("button", { name: "Retry" });
    screen.getByRole("button", { name: "Pick for me" });
  });

  it("the foods beat renders the pilot top-pick chips, not the falling game, for a pilot account", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [{ id: "chicken-breast-roasted", role: "protein" }];
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    await screen.findByTestId("foods-top-pick-chips");
  });

  it("the foods beat renders the falling-food game for a legacy account", async () => {
    foodAccess.status = "legacy";
    starterFixture.choices = [{ id: "chicken-breast-roasted", role: "protein" }];
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    await screen.findByTestId("falling-food-pile");
  });

  it("'Pick for me' marks the default starter foods before advancing to the reward beat", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [
      { id: "chicken-breast-roasted", role: "protein", default: true },
      { id: "turkey-breast-roasted", role: "protein", default: true },
      { id: "white-rice-cooked", role: "carb", default: true },
      { id: "brown-rice-cooked", role: "carb", default: true },
      { id: "olive-oil", role: "fat", default: true },
      { id: "avocado-oil", role: "fat", default: true },
    ] as never;
    render(<ConversationalOnboarding />);
    await reachReward();
    expect(starterSpies.mark).toHaveBeenCalledWith("chicken-breast-roasted", "eats");
  });

  // W062: a person whose food rules leave one food per group must still be able to finish. The
  // floor drops to what a group has, and the hint says so in plain words.
  it("'Pick for me' with one allowed food per group picks it, says why, and moves on", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [
      { id: "chicken-breast-roasted", role: "protein", default: true },
      { id: "white-rice-cooked", role: "carb", default: true },
      { id: "olive-oil", role: "fat", default: true },
    ] as never;
    starterSpies.mark.mockImplementation((id: string, value: string) => {
      starterFixture.marks = { ...starterFixture.marks, [id]: value };
    });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    const hint = await screen.findByTestId("foods-pick-hint");
    expect(hint.textContent).toMatch(/only 1 proteins?, so that's all you need/);
    fireEvent.click(await screen.findByRole("button", { name: "Pick for me" }));
    expect(starterSpies.mark).toHaveBeenCalledWith("chicken-breast-roasted", "eats");
    expect(screen.queryByTestId("plan-notice")).toBeNull();
    expect(persistSkippedOnboarding).not.toHaveBeenCalled();
    starterSpies.mark.mockReset();
  });

  // GPT-6 Sol WARN (onb2-p0): pick-for-me re-selected a food the person had just tapped off.
  it("'Pick for me' never re-picks a food the person tapped off", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [
      { id: "chicken-breast-roasted", role: "protein", default: true },
      { id: "turkey-breast-roasted", role: "protein", default: true },
      { id: "salmon-wild-sockeye-cooked", role: "protein" },
      { id: "white-rice-cooked", role: "carb", default: true },
      { id: "brown-rice-cooked", role: "carb", default: true },
      { id: "olive-oil", role: "fat", default: true },
      { id: "avocado-oil", role: "fat", default: true },
    ] as never;
    starterFixture.marks = { "chicken-breast-roasted": "eats" };
    // This test's hook keeps the marks it is given, so the tap-off really leaves "neutral".
    starterSpies.mark.mockImplementation((id: string, value: string) => {
      starterFixture.marks = { ...starterFixture.marks, [id]: value };
    });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: /^Love Chicken breast/ }));
    expect(starterSpies.mark).toHaveBeenCalledWith("chicken-breast-roasted", "neutral");
    starterSpies.mark.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Pick for me" }));
    expect(starterSpies.mark).not.toHaveBeenCalledWith("chicken-breast-roasted", "eats");
    expect(starterSpies.mark).toHaveBeenCalledWith("turkey-breast-roasted", "eats");
    expect(starterSpies.mark).toHaveBeenCalledWith("salmon-wild-sockeye-cooked", "eats");
    starterSpies.mark.mockReset();
  });

  it("the reward beat's confirm finishes instead of looping on itself once onComplete is"
    + " supplied (Sol review)", async () => {
    pickableFoods();
    const onComplete = vi.fn();
    render(<ConversationalOnboarding onComplete={onComplete} />);
    await reachReward();
    fireEvent.click(screen.getByRole("button", { name: "Use this plan" }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  // GPT-6 Sol BLOCK (onb2-p0): "Use this plan" used to call the skip path whenever the plan was
  // not ready, marking the account onboarded without saving the plan.
  it("'Use this plan' on a plan that is not ready never skips: it explains, offers the fix and"
    + " stays", async () => {
    pickableFoods(); // the marks stay empty: the reward beat is reached but not ready
    render(<ConversationalOnboarding />);
    await reachReward();
    fireEvent.click(screen.getByRole("button", { name: "Use this plan" }));
    const notice = await screen.findByTestId("plan-notice");
    expect(notice.textContent).toMatch(/Pick the foods your rules allow in each group/);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(persistSkippedOnboarding).not.toHaveBeenCalled();
    expect(saveOnboardingPlan).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    screen.getByTestId("reward-plate-ready");
    screen.getByRole("button", { name: "Skip for now" }); // the only skip, unchanged
    fireEvent.click(within(notice).getByRole("button", { name: "Choose more foods" }));
    await screen.findByRole("button", { name: "Pick for me" });
  });

  /** Walks to the Foods beat and stops there (no pick). */
  async function reachFoods(): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await passPlanBeats();
  }

  it("a pilot account whose food rules are still loading waits; it never reads as 'nothing to suggest'", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = null;
    render(<ConversationalOnboarding />);
    await reachFoods();
    await screen.findByText("Checking your food rules…");
    expect(screen.queryByRole("button", { name: /^Done/ })).toBeNull();
    expect(screen.queryByText(/nothing to pick/i)).toBeNull();
  });

  it("a pilot account whose food rules failed to load shows the error and a retry, and cannot finish", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = null;
    starterFixture.error = "Couldn’t verify your food rules. Try again.";
    render(<ConversationalOnboarding />);
    await reachFoods();
    await screen.findByTestId("foods-rules-unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(starterSpies.retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /^Done/ })).toBeNull();
    expect(saveOnboardingPlan).not.toHaveBeenCalled();
  });

  it("an account whose rules leave no starter finishes without picking: one counter says so, the reward shows the"
    + " starter-free state and the save runs", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [];
    render(<ConversationalOnboarding />);
    await reachFoods();
    const hint = await screen.findByText(/Nothing fits your food rules.*finish and add foods later/);
    expect(hint.getAttribute("role")).toBe("status");
    expect(hint.getAttribute("aria-live")).toBe("polite");
    expect(screen.getAllByTestId("foods-pick-hint")).toHaveLength(1);
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    await screen.findByTestId("reward-plate-starter-free");
    fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
    await vi.waitFor(() => expect(saveOnboardingPlan).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  it("a starter_rules refusal returns to Foods with the named reason, holds the save guard through the reread,"
    + " and never reaches Today", async () => {
    pickableFoods();
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    await screen.findByTestId("reward-plate-ready");
    let finishReread: (choices: typeof starterFixture.choices) => void = () => {};
    starterSpies.reread.mockImplementationOnce(() => new Promise((resolve) => { finishReread = resolve; }));
    saveOnboardingPlan.mockImplementationOnce(async () => ({ ok: false as const, code: "starter_rules" as const,
      error: "Peanut butter doesn't fit your food rules. Go back to Foods, take it off, and pick again." }) as never);
    const use = await screen.findByRole("button", { name: "Use this plan" });
    fireEvent.click(use);
    await vi.waitFor(() => expect(starterSpies.reread).toHaveBeenCalled());
    // The reread is still in flight: a second tap must not start a second save on the stale list.
    const again = screen.queryByRole("button", { name: "Use this plan" });
    if (again) fireEvent.click(again);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(saveOnboardingPlan).toHaveBeenCalledTimes(1);
    finishReread(starterFixture.choices);
    await screen.findByText(/Peanut butter doesn't fit your food rules/);
    await screen.findByRole("button", { name: "Done · 6 loved" }); // back on Foods
    expect(replace).not.toHaveBeenCalled();
    expect(saveOnboardingPlan).toHaveBeenCalledTimes(1);
  });

  it("'Use this plan' really writes once every required fact and a ready pilot food selection"
    + " exist — real goal/sex/body facts (seeded the same way a resumed draft would), the real"
    + " write path, no onComplete override", async () => {
    foodAccess.status = "pilot";
    // GPT-6 Sol round-2 BLOCK fix: pilot's `planReady` now requires `starterSelectionReady` too
    // (≥2 per role, not just a non-null list) — a single choice no longer satisfies it.
    starterFixture.choices = [
      { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
      { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
      { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
    ];
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    await saveOnboardingDraft({ beat: "opener",
      settings: { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60 } });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    fireEvent.click(await screen.findByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    // Every group already has its two, so the dock offers Done (with the count), not pick-for-me.
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    const confirm = await screen.findByRole("button", { name: "Use this plan" });
    fireEvent.click(confirm);
    // Full-stage saving state until navigation (live QA 2026-10-07, defect 6).
    await screen.findByTestId("onboarding-saving");
    screen.getByText("Building your plan…");
    await vi.waitFor(() => expect(persistCompletedOnboarding).toHaveBeenCalledTimes(1));
    // GPT-6 Sol round-2 BLOCK: pilot's loved foods used to be silently discarded — the write only
    // ever ran for "legacy". A pilot completion must persist them too.
    await vi.waitFor(() => expect(persistStarterSelection).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  it("retries only the constraints write, not the whole profile write, after a"
    + " constraints-only failure (GPT-6 Sol round-2 BLOCK)", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [
      { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
      { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
      { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
    ];
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    persistCompletedOnboarding.mockResolvedValueOnce({ settings: defaultSettings(), constraintsSaved: false });
    retryOnboardingConstraints.mockClear();
    retryOnboardingConstraints.mockResolvedValueOnce(false); // first retry still fails
    retryOnboardingConstraints.mockResolvedValueOnce(true); // second retry succeeds
    await saveOnboardingDraft({ beat: "opener",
      settings: { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60 } });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    fireEvent.click(await screen.findByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
    // The first attempt fails on constraints (profile already written); a retry must not call
    // persistCompletedOnboarding a second time, and must retry constraints narrowly.
    await screen.findByRole("alert");
    // A failed save is a retry state: the confirm says so (owner: "things didn't save").
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(persistCompletedOnboarding).toHaveBeenCalledTimes(1);
    expect(retryOnboardingConstraints).toHaveBeenCalledTimes(2);
  });

  // Final Sol review r3 BLOCK: a failed safety-condition write wrote nothing, so Try again must
  // run the whole save again (it used to skip to a constraints retry that could never pass).
  it("retries the whole save after a failed safety-condition write", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [
      { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
      { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
      { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
    ];
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    persistCompletedOnboarding.mockResolvedValueOnce(
      { settings: defaultSettings(), constraintsSaved: false, profileWritten: false } as never);
    retryOnboardingConstraints.mockClear();
    await saveOnboardingDraft({ beat: "opener",
      settings: { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60 } });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    fireEvent.click(await screen.findByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(persistCompletedOnboarding).toHaveBeenCalledTimes(2);
    expect(retryOnboardingConstraints).not.toHaveBeenCalled();
  });

  // GPT-6 Sol BLOCK (onb2-p0): a target POST that committed but whose answer was lost used to be
  // retried under a NEW request id, so the server wrote a second revision.
  it("sends one target request id per save: a retry after a failure reuses it, from the draft",
    async () => {
    pickableFoods();
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    saveOnboardingPlan.mockResolvedValueOnce({ ok: false, error: "Couldn't reach the server" } as never);
    await saveOnboardingDraft({ beat: "opener",
      settings: { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60 } });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    fireEvent.click(await screen.findByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
    await screen.findByRole("alert");
    expect(replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    const ids = saveOnboardingPlan.mock.calls.map(([input]) => (input as { targetRequestId?: string }).targetRequestId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).toBe(ids[0]);
  });

  // W062 BLOCK 1: a rules refusal names the food and rule, sends the person back to Foods, and the
  // retry after they change picks saves (never a dead-end "Try again" that repeats the error).
  it("a starter_rules refusal returns to Foods with the specific line, and a later Done saves", async () => {
    pickableFoods();
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    const line = "Chicken breast, roasted doesn't fit your halal rule. Go back to Foods, take it off, and pick again.";
    saveOnboardingPlan.mockResolvedValueOnce({ ok: false, code: "starter_rules", error: line } as never);
    await saveOnboardingDraft({ beat: "opener",
      settings: { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60 } });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    fireEvent.click(await screen.findByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
    expect((await screen.findByRole("alert")).textContent).toBe(line);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(starterSpies.reread).toHaveBeenCalled();
    // Back on Foods: the next Done and Use this plan go through.
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  it("ONB2-RULE-REREAD: Foods 'Done' re-reads account rules before advancing to the reward beat"
    + " (Sol r6 BLOCK on onb2-l4-r2)", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [
      { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
      { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
      { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
    ];
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    starterSpies.reread.mockClear();
    await saveOnboardingDraft({ beat: "opener",
      settings: { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60 } });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    fireEvent.click(await screen.findByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    // The reread happens before the beat advances to the reward card, not after.
    await vi.waitFor(() => expect(starterSpies.reread).toHaveBeenCalledTimes(1));
    await screen.findByRole("button", { name: "Use this plan" });
  });

  it("ONB2-RULE-REREAD: a rule saved just before Foods 'Done' drops the floor below two per role"
    + " — the tap stays on Foods with one clean error, never the reward beat", async () => {
    foodAccess.status = "pilot";
    starterFixture.choices = [
      { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
      { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
      { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
    ];
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    // The fresh read drops p2 for another protein the person never picked, so the group is
    // still short of its two (the floor only falls when a group HAS fewer than two foods).
    starterSpies.reread.mockImplementation(async () => [
      { id: "p1", role: "protein" }, { id: "p3", role: "protein" },
      { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
      { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
    ]);
    await saveOnboardingDraft({ beat: "opener",
      settings: { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60 } });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    fireEvent.click(await screen.findByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Use this plan" })).toBeNull();
  });

  it("asks each missing fact as one plain question in US units, then offers That's me", async () => {
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" })); // -> facts, goal filled
    await screen.findByText("How old are you?");
    expect(screen.queryByText(/add this|and now\?|how old\?|\(cm\)|\(kg\)/)).toBeNull();
    await fillRemainingRequiredFacts();
    expect(screen.getByTestId("facts-recap").textContent)
      .toBe("You\u2019re 34, sex not given, 5\u20325\u2033, 132 lb, and want to lose fat.");
    // A tap on a value asks that question again.
    fireEvent.click(screen.getByRole("button", { name: /Your weight: 132 lb/ }));
    await screen.findByLabelText("Weight");
  });

  it("collapses the beat change to an instant swap under reduced motion", async () => {
    render(<MotionConfig reducedMotion="always"><ConversationalOnboarding /></MotionConfig>);
    fireEvent.click(screen.getByRole("button", { name: "Keep my weight" }));
    await screen.findByText("How old are you?");
  });

  describe("question set v2 routing", () => {
    /** Goal, then the body facts, then "That's me". */
    async function toWeek(goal = "Lose weight", age = "34") {
      fireEvent.click(screen.getByRole("button", { name: goal }));
      await fillRemainingRequiredFacts(age);
      fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    }

    it("a lose user sees pace chips in lb a week, Steady pre-selected, after the safety round", async () => {
      render(<ConversationalOnboarding />);
      await toWeek();
      fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
      fireEvent.click(await screen.findByRole("button", { name: "No, none of these" }));
      await screen.findByTestId("pace-beat");
      screen.getByText("How fast do you want to lose?");
      const pace = screen.queryByRole("radiogroup", { name: "Pace" });
      const chips = pace ? within(pace).getAllByRole("radio") : [];
      // One chip left is a statement with Next; otherwise 2–3 chips, each in lb a week.
      if (chips.length > 0) {
        for (const chip of chips) expect(chip.textContent).toMatch(/lb a week/);
        expect(chips.find((chip) => chip.getAttribute("aria-checked") === "true")?.textContent).toMatch(/Steady|Gentle|Faster/);
      } else {
        screen.getByText(/lb a week/);
      }
    });

    it("a pregnant user never sees the pace screen; the plan card says why", async () => {
      pickableFoods();
      render(<ConversationalOnboarding />);
      await toWeek();
      fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
      await screen.findByTestId("safety-round");
      fireEvent.click(screen.getByRole("button", { name: "Pregnant or breastfeeding" }));
      fireEvent.click(await screen.findByRole("radio", { name: "Pregnant" }));
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      await screen.findByTestId("your-day-beat");
      expect(screen.queryByTestId("pace-beat")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Looks right" }));
      await passPrefsBeats();
      fireEvent.click(await screen.findByRole("button", { name: "Pick for me" }));
      const notes = await screen.findByTestId("plan-notes");
      expect(notes.textContent).toMatch(/don't add pregnancy or breastfeeding needs/);
      expect(notes.textContent).toMatch(/won't set a loss or gain pace/);
    });

    it("an account with a STORED hold that taps none this round never sees the pace screen " +
      "(final Sol review BLOCK)", async () => {
      storedHolds.value = { holds: ["kidney"], minor: false };
      pickableFoods();
      render(<ConversationalOnboarding />);
      await toWeek();
      fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
      fireEvent.click(await screen.findByRole("button", { name: "No, none of these" }));
      await screen.findByTestId("your-day-beat");
      expect(screen.queryByTestId("pace-beat")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Looks right" }));
      await passPrefsBeats();
      fireEvent.click(await screen.findByRole("button", { name: "Pick for me" }));
      const notes = await screen.findByTestId("plan-notes");
      expect(notes.textContent).toMatch(/won't set a loss or gain pace/);
      expect(notes.textContent).toMatch(/kidney disease/);
    });

    it("a stored hold read still in flight is awaited before the pace is offered (final Sol r2 BLOCK)", async () => {
      storedHolds.status = "loading";
      storedHolds.refresh = async () => ({ holds: ["kidney"], minor: false });
      pickableFoods();
      render(<ConversationalOnboarding />);
      await toWeek();
      fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
      fireEvent.click(await screen.findByRole("button", { name: "No, none of these" }));
      await screen.findByTestId("your-day-beat");
      expect(screen.queryByTestId("pace-beat")).toBeNull();
    });

    it("a failed stored hold read keeps the person on the step with a retry line", async () => {
      storedHolds.status = "failed";
      storedHolds.refresh = async () => null;
      render(<ConversationalOnboarding />);
      await toWeek();
      fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
      fireEvent.click(await screen.findByRole("button", { name: "No, none of these" }));
      expect((await screen.findByRole("alert")).textContent).toMatch(/saved health answers/);
      expect(screen.queryByTestId("pace-beat")).toBeNull();
    });

    it("onboarding events carry step and question names and durations, never an answer " +
      "(followups #18)", async () => {
      pickableFoods();
      starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
      render(<ConversationalOnboarding />);
      await toWeek("Lose weight", "34");
      await passPlanBeats();
      fireEvent.click(await screen.findByRole("button", { name: /^Done/ }));
      fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
      await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
      const kinds = telemetryEvents.list.map((event) => event.kind);
      expect(kinds).toContain("step_entered");
      expect(kinds).toContain("question_left");
      expect(kinds).not.toContain("pilot_arm_assigned");
      expect(telemetryEvents.list.at(-1)).toEqual({ kind: "step_entered", step: "done" });
      for (const event of telemetryEvents.list) {
        expect(Object.keys(event).every((key) => ["kind", "step", "question", "durationMs"].includes(key))).toBe(true);
      }
      // Every value but the duration (a number of ms, which may happen to contain any digits).
      const wire = JSON.stringify(telemetryEvents.list.map(({ durationMs: _ms, ...rest }) => rest));
      for (const answer of ["34", "lose_fat", "Lose weight", "female", "p1", "\"US\""]) {
        expect(wire).not.toContain(answer);
      }
    });

    it("a minor stops: no week, no plan, and leaving saves no profile", async () => {
      render(<ConversationalOnboarding />);
      await toWeek("Lose weight", "16");
      await screen.findByTestId("minor-stop");
      screen.getByText(/plans are built for adults 18 and over/);
      expect(screen.queryByTestId("week-beat")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Look around" }));
      await vi.waitFor(() => expect(persistSkippedOnboarding).toHaveBeenCalledTimes(1));
      expect(persistCompletedOnboarding).not.toHaveBeenCalled();
      expect(saveOnboardingPlan).not.toHaveBeenCalled();
    });

    it("the plan card names every skipped default, with a Change link back to its beat", async () => {
      pickableFoods();
      render(<ConversationalOnboarding />);
      await reachReward();
      const notes = screen.getByTestId("plan-notes");
      expect(notes.textContent).toMatch(/No workout days/);
      expect(notes.textContent).toMatch(/Activity: Sedentary/);
      expect(notes.textContent).toMatch(/meals a day, set from your calories/);
      expect(notes.textContent).toMatch(/First meal at \d{1,2}:\d\d (AM|PM)/);
      fireEvent.click(within(notes).getByRole("button", { name: /Change: No workout days/ }));
      await screen.findByTestId("week-beat");
    });

    it("a server refusal under 18 (422 adult_only) shows the friendly stop, not an error", async () => {
      foodAccess.status = "pilot";
      starterFixture.choices = [
        { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
        { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
        { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
      ];
      starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
      saveOnboardingPlan.mockResolvedValueOnce({ ok: false, error: "adult", code: "adult_only" } as never);
      render(<ConversationalOnboarding />);
      await toWeek();
      await passPlanBeats();
      fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
      fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
      await screen.findByTestId("minor-stop");
      expect(replace).not.toHaveBeenCalled();
    });

    it("a held pace from the server (409 rate_not_eligible) is explained, and the next tap saves", async () => {
      foodAccess.status = "pilot";
      starterFixture.choices = [
        { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
        { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
        { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
      ];
      starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
      saveOnboardingPlan.mockResolvedValueOnce({ ok: false, error: "held", code: "rate_not_eligible" } as never);
      render(<ConversationalOnboarding />);
      await toWeek();
      await passPlanBeats();
      fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
      await screen.findByTestId("reward-plate-ready");
      fireEvent.click(screen.getByRole("button", { name: "Use this plan" }));
      expect((await screen.findByRole("alert")).textContent).toMatch(/keep your calories about where you burn/);
      expect((await screen.findByTestId("plan-notes")).textContent).toMatch(/keep calories about where you burn/);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    });

    it("sends the safety round with the plan, so conditions are written before the target", async () => {
      foodAccess.status = "pilot";
      starterFixture.choices = [
        { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
        { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
        { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
      ];
      starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
      render(<ConversationalOnboarding />);
      await toWeek("Keep my weight");
      fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
      await screen.findByTestId("safety-round");
      fireEvent.click(screen.getByRole("button", { name: "A diet a clinician set for me" }));
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.click(await screen.findByRole("button", { name: "Looks right" }));
      await passPrefsBeats();
      fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
      fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
      await vi.waitFor(() => expect(persistCompletedOnboarding).toHaveBeenCalledTimes(1));
      expect(persistCompletedOnboarding.mock.calls[0][2]).toEqual(
        { pregnancy: null, clinicianDiet: true, conditionText: null });
      const state = persistCompletedOnboarding.mock.calls[0][1] as { countryCode?: string; activityLevel: string };
      expect(state.countryCode).toBe("US");
      expect(state.activityLevel).toBe("sedentary");
    });

    it("asks practices, stay-away foods and cuisines before the food pick, typed or tapped, and saves them " +
      "to the existing rule flags, taste dislikes and cuisines (owner 2026-10-08)", async () => {
      foodAccess.status = "pilot";
      starterFixture.choices = [
        { id: "p1", role: "protein" }, { id: "p2", role: "protein" },
        { id: "c1", role: "carb" }, { id: "c2", role: "carb" },
        { id: "f1", role: "fat" }, { id: "f2", role: "fat" },
      ];
      starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
      render(<ConversationalOnboarding />);
      await toWeek("Keep my weight");
      fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
      fireEvent.click(await screen.findByRole("button", { name: "No, none of these" }));
      fireEvent.click(await screen.findByRole("button", { name: "Looks right" }));
      // Typed: read on the phone as the person types.
      await screen.findByText("Any food rules you keep?");
      fireEvent.change(screen.getByLabelText("Food rules"), { target: { value: "halal, no beef" } });
      screen.getByText("Got it: Halal · No beef");
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      await screen.findByText("Any foods you’d rather skip?");
      fireEvent.change(screen.getByLabelText("Foods to skip"), { target: { value: "mushrooms, okra" } });
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      // Tapped: the shared tile grid.
      await screen.findByText("Which cuisines do you love?");
      fireEvent.click(screen.getByRole("button", { name: "Just pick from the list" }));
      fireEvent.click(screen.getByRole("button", { name: "Italian" }));
      fireEvent.click(screen.getByRole("button", { name: "Korean" }));
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      fireEvent.click(await screen.findByRole("button", { name: "Done · 6 loved" }));
      fireEvent.click(await screen.findByRole("button", { name: "Use this plan" }));
      await vi.waitFor(() => expect(persistCompletedOnboarding).toHaveBeenCalledTimes(1));
      const [saved, state] = persistCompletedOnboarding.mock.calls[0] as unknown as [
        { cuisines?: string[]; dietPrefs?: { taste?: { dislikes?: string[] } } }, { flags: string[] }];
      expect(state.flags).toEqual(expect.arrayContaining(["halal", "no_beef"]));
      expect(saved.cuisines).toEqual(["italian", "korean"]);
      expect(saved.dietPrefs?.taste?.dislikes).toEqual(["f:mushrooms", "f:okra"]);
    });
  });
});

describe("lane 2: navigation and edits", () => {
  it("Back sits in the top bar after the opener and returns to the beat shown before", async () => {
    render(<ConversationalOnboarding />);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull(); // opener: none
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await screen.findByText("How old are you?");
    expect(screen.getByTestId("onboarding-top").contains(screen.getByRole("button", { name: "Back" }))).toBe(true);
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await screen.findByTestId("week-beat");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("button", { name: "That’s me" }); // facts, answers kept
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("button", { name: "Keep my weight" }); // opener
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Back" })).toBeNull());
  });

  it("Back is held while the health round's rules are being re-read", async () => {
    pickableFoods();
    let release: (choices: unknown) => void = () => {};
    starterSpies.reread.mockImplementationOnce(() => new Promise((resolve) => { release = resolve as typeof release; }));
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
    await screen.findByTestId("safety-round");
    fireEvent.click(screen.getByRole("button", { name: "Food allergy" }));
    fireEvent.click(screen.getByRole("button", { name: "Add food rules" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await vi.waitFor(() => expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true));
    await act(async () => { release(starterFixture.choices); });
    await screen.findByTestId("pace-beat");
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("each arriving beat scrolls the stream to the top only once the last beat has gone", async () => {
    const seen: boolean[] = [];
    const original = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = function scrollTo() {
      seen.push(screen.queryByText("How old are you?") !== null && screen.queryByRole("button", { name: "Keep my weight" }) === null);
    } as typeof HTMLElement.prototype.scrollTo;
    try {
      render(<ConversationalOnboarding />);
      expect(seen).toEqual([]); // the first beat shown never scrolls
      fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
      await screen.findByText("How old are you?");
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
      expect(seen.every(Boolean)).toBe(true);
    } finally {
      HTMLElement.prototype.scrollTo = original;
    }
  });

  it("a rule edited in the health round routes on the fresh stored read, not the render's stale one", async () => {
    pickableFoods();
    // The first read says "no holds"; the round's editor saved a kidney profile, which only the
    // re-read sees. The pace must not be offered.
    storedHolds.refresh = async () => ({ holds: ["kidney"], minor: false });
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
    await screen.findByTestId("safety-round");
    fireEvent.click(screen.getByRole("button", { name: "Food allergy" }));
    fireEvent.click(screen.getByRole("button", { name: "Add food rules" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByTestId("your-day-beat");
    expect(screen.queryByTestId("pace-beat")).toBeNull();
  });

  it("a rule editor opened before a Back still re-reads the rules when the round is answered later", async () => {
    pickableFoods();
    const refresh = vi.fn(async () => ({ holds: [] as string[], minor: false }));
    storedHolds.refresh = refresh;
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
    await screen.findByTestId("safety-round");
    fireEvent.click(screen.getByRole("button", { name: "Food allergy" }));
    fireEvent.click(screen.getByRole("button", { name: "Add food rules" }));
    // Back to the week, then forward again: the round remounts and knows nothing of the editor.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
    await screen.findByTestId("safety-round");
    starterSpies.reread.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "No, none of these" }));
    await screen.findByTestId("pace-beat");
    expect(starterSpies.reread).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalled();
  });

  it("a failed stored re-read after a rule edit stops on the round with a line, never walks on", async () => {
    pickableFoods();
    storedHolds.refresh = async () => null;
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
    await screen.findByTestId("safety-round");
    fireEvent.click(screen.getByRole("button", { name: "Food allergy" }));
    fireEvent.click(screen.getByRole("button", { name: "Add food rules" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await vi.waitFor(() => expect(screen.getAllByRole("alert").some((alert) => /health answers/.test(alert.textContent ?? ""))).toBe(true));
    expect(screen.getByTestId("safety-round")).toBeTruthy();
    expect(screen.queryByTestId("pace-beat")).toBeNull();
    expect(screen.queryByTestId("your-day-beat")).toBeNull();
  });

  it("a failed food-rule check offers Retry, which checks again", async () => {
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    await screen.findByText(/Couldn’t check your food rules/);
    starterSpies.retry.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(starterSpies.retry).toHaveBeenCalledOnce();
  });

  it("a health detail typed into a food-rule question links to the health round", async () => {
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip this" }));
    fireEvent.click(await screen.findByRole("button", { name: "No, none of these" }));
    await screen.findByTestId("pace-beat");
    fireEvent.click(screen.getByRole("button", { name: /^(Use |Next)/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Looks right" }));
    fireEvent.change(await screen.findByLabelText("Food rules"), { target: { value: "I have a peanut allergy" } });
    fireEvent.click(screen.getByRole("button", { name: "Review health & allergies" }));
    await screen.findByTestId("safety-round");
  });

  it("the plan card lists the answers with a Change link; a food-rule change asks the foods again", async () => {
    pickableFoods();
    starterFixture.marks = { p1: "eats", p2: "eats", c1: "eats", c2: "eats", f1: "eats", f2: "eats" };
    render(<ConversationalOnboarding />);
    fireEvent.click(screen.getByRole("button", { name: "Lose weight" }));
    await fillRemainingRequiredFacts();
    fireEvent.click(screen.getByRole("button", { name: "That’s me" }));
    await passPlanBeats();
    fireEvent.click(await screen.findByRole("button", { name: /^Done/ }));
    await screen.findByTestId("reward-plate-ready");
    const edits = screen.getByTestId("reward-answer-edits");
    expect(within(edits).getByText("Food rules")).toBeTruthy();
    expect(within(edits).getByText("Cuisines")).toBeTruthy();
    expect(within(edits).getByText("Your day")).toBeTruthy();
    // A day change goes straight back to the card (the foods do not depend on it).
    fireEvent.click(within(edits).getByRole("button", { name: "Change your day" }));
    fireEvent.click(await screen.findByRole("button", { name: "Looks right" }));
    await screen.findByTestId("reward-plate-ready");
    // A food-rule change can change what is safe: the foods beat is asked again before the card.
    fireEvent.click(within(screen.getByTestId("reward-answer-edits")).getByRole("button", { name: "Change food rules" }));
    await screen.findByLabelText("Food rules");
    fireEvent.click(screen.getByRole("button", { name: "None of these" }));
    starterSpies.reread.mockClear();
    fireEvent.click(await screen.findByRole("button", { name: /^Done/ }));
    expect(screen.queryByTestId("reward-plate-ready")).toBeNull();
    await screen.findByTestId("reward-plate-ready");
    // Done re-read the rules before the card trusted the foods.
    expect(starterSpies.reread).toHaveBeenCalled();
  });
});
