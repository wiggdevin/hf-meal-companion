// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-emergency";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionConfig } from "motion/react";
import { accountFetch, accountJson } from "@/lib/device/account";
import { defaultSettings } from "@/lib/store";
import { saveOnboardingDraft } from "./v2/draft-store";
import ConversationalOnboarding, { ONBOARDING_SCOPE } from "./ConversationalOnboarding";
import {
  ALL_EATS_MARKS, PICKABLE_CHOICES, btn, fTid, fill, fillRemainingRequiredFacts,
  findBtn, findFill, findTap, passPlanBeats, passPrefsBeats, qBtn, qTid, tap, tid,
} from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const m = vi.hoisted(() => ({
  replace: vi.fn(), load: vi.fn(), skip: vi.fn(), complete: vi.fn(), mirrored: vi.fn(), retryC: vi.fn(),
  flush: vi.fn(), saveStarter: vi.fn(), savePlan: vi.fn(), mark: vi.fn(), retry: vi.fn(), reread: vi.fn(),
  events: [] as Record<string, unknown>[], options: undefined as unknown,
  access: "unavailable" as "checking" | "pilot" | "legacy" | "review" | "unavailable",
  choices: null as readonly { id: string; role: string }[] | null,
  marks: {} as Record<string, string>, error: null as string | null,
  holds: { holds: [] as string[], minor: false }, holdsStatus: "ready" as "loading" | "ready" | "failed",
  refresh: null as null | (() => Promise<{ holds: string[]; minor: boolean } | null>),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: m.replace }) }));
vi.mock("@/lib/sync/client", () => ({ flushOutboxNow: () => m.flush() }));
vi.mock("@/lib/profile/onboarding-client", () => ({
  loadOnboardingSettings: () => m.load(), persistSkippedOnboarding: (b: unknown) => m.skip(b),
  persistCompletedOnboarding: (s: unknown, st: unknown, _n?: unknown, _d?: unknown, sf?: unknown, _r?: unknown, _h?: unknown, o?: unknown) => {
    m.options = o; return m.complete(s, st, sf);
  },
  mirroredOnboardedAt: () => m.mirrored(), retryOnboardingConstraints: (f: unknown) => m.retryC(f),
  ONBOARDING_SYNC_WARNING: "Your setup could not be saved to your account — check your connection and try again",
  CONSTRAINT_SAVE_WARNING: "Your allergen rules could not be saved — retry from Foods › Avoids",
}));
vi.mock("@/lib/device/account", () => ({
  accountHandle: vi.fn(() => ({ userId: "u1" })), currentAccountOrNull: vi.fn(() => ({ userId: "u1", epoch: 1 })),
  onAccountReady: (fn: (h: { userId: string; epoch: number }) => void) => { fn({ userId: "u1", epoch: 1 }); return () => {}; },
  onAccountGone: () => () => {}, accountFetch: vi.fn(async () => { throw new Error("offline in tests"); }),
  accountJson: vi.fn(), rethrowAccountChanged: vi.fn(),
}));
vi.mock("@/components/Onboarding/useOnboardingFoodAccess", () => ({
  useOnboardingFoodAccess: () => ({ status: m.access, retry: vi.fn(), revalidate: vi.fn(async () => m.access) }),
}));
vi.mock("@/components/Onboarding/useStarterStep", () => ({
  useStarterStep: () => ({ choices: m.choices, marks: m.marks, error: m.error, mark: m.mark, retry: m.retry, reread: m.reread }),
}));
vi.mock("@/lib/profile/onboarding-events-client", () => ({
  queueOnboardingEvent: (e: Record<string, unknown>) => { m.events.push(e); }, flushOnboardingEvents: async () => {},
}));
vi.mock("@/components/Onboarding/v2/stored-eligibility", async (o) => ({
  ...(await o<typeof import("@/components/Onboarding/v2/stored-eligibility")>()),
  useStoredEligibility: () => ({
    eligibility: m.holdsStatus === "ready" ? m.holds : null,
    status: m.holdsStatus, refresh: m.refresh ?? (async () => m.holds),
  }),
}));
vi.mock("@/lib/onboarding/save-plan", () => ({
  saveOnboardingPlan: (i: never, d: never) => m.savePlan(i, d),
  RATE_NOT_ELIGIBLE_ERROR:
    "Your saved health answers keep your calories about where you burn, so there's no pace to set. Tap Use this plan again.",
}));

type SaveIn = { settings: unknown; onboardingState: { flags: unknown }; starter?: { marks: unknown } | null; safety?: unknown };
type SaveDeps = {
  persistPlan: (s: unknown, st: unknown, n?: unknown, d?: unknown, sf?: unknown) =>
    Promise<{ constraintsSaved: boolean; profileWritten?: false }>;
  retryConstraints: (flags: unknown) => Promise<boolean>;
};
async function defaultSavePlan(input: SaveIn, deps: SaveDeps) {
  const w = await deps.persistPlan(input.settings, input.onboardingState, undefined, undefined, input.safety);
  if (w.profileWritten === false) return { ok: false as const, error: "Your health answers could not be saved" };
  if (!w.constraintsSaved && !await deps.retryConstraints(input.onboardingState.flags)) {
    return { ok: false as const, error: "Your allergen rules could not be saved — retry from Foods › Avoids" };
  }
  if (input.starter) await m.saveStarter(input.starter.marks, []);
  if (!await m.flush() || await m.mirrored() === null) {
    return { ok: false as const, error: "Your setup could not be saved to your account — check your connection and try again" };
  }
  return { ok: true as const };
}
const resetIdb = () => { (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); };
function resetState() {
  resetIdb();
  Object.assign(m, {
    events: [], holds: { holds: [], minor: false }, holdsStatus: "ready", refresh: null,
    access: "unavailable", choices: null, marks: {}, error: null,
  });
  m.replace.mockReset(); m.mark.mockReset(); m.retry.mockReset();
  m.load.mockReset().mockImplementation(async () => defaultSettings());
  m.skip.mockReset().mockImplementation(async () => defaultSettings());
  m.complete.mockReset().mockImplementation(async () => ({ settings: defaultSettings(), constraintsSaved: true }));
  m.mirrored.mockReset().mockResolvedValue("2026-10-07T00:00:00.000Z");
  m.retryC.mockReset().mockResolvedValue(true); m.flush.mockReset().mockResolvedValue(true);
  m.saveStarter.mockReset().mockResolvedValue(0); m.savePlan.mockReset().mockImplementation(defaultSavePlan);
  m.reread.mockReset().mockImplementation(async () => m.choices);
}
const nextCase = () => { cleanup(); resetState(); };
beforeEach(resetState);
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const pickable = () => { m.access = "pilot"; m.choices = PICKABLE_CHOICES; };
const readyPilot = () => { pickable(); m.marks = { ...ALL_EATS_MARKS }; };
const trackMarks = () => m.mark.mockImplementation((id: string, v: string) => { m.marks = { ...m.marks, [id]: v }; });
const row = (id: string, role: string, d = false) => ({ id, role, ...(d ? { default: true } : {}) });
const seed = () => saveOnboardingDraft({ beat: "opener", settings: { sex: "female", birthYear: 1992, heightCm: 165, weightKg: 60 } });
const typeBox = (v: string) => fireEvent.change(screen.getByRole("textbox", { name: "Tell JADOS" }), { target: { value: v } });
const mount = (props: Parameters<typeof ConversationalOnboarding>[0] = {}) => render(<ConversationalOnboarding {...props} />);
const toWeek = async (goal = "Lose weight", age = "34") => { tap(goal); await fillRemainingRequiredFacts(age); tap("That’s me"); };
const toSafety = async (g = "Lose weight", age = "34") => { await toWeek(g, age); await findTap("Skip this"); await fTid("safety-round"); };
const openEditor = async () => { await toSafety(); tap("Food allergy"); tap("Add food rules"); };
const toFoods = async () => { await toWeek(); await passPlanBeats(); };
const toReward = async () => { await toFoods(); await findTap("Pick for me"); await fTid("reward-plate-ready"); };
const doneAndUse = async (goal = "Lose weight", use = true) => {
  await toWeek(goal); await passPlanBeats(); await findTap(/^Done/); if (use) await findTap("Use this plan");
};
const fromDraft = async (use = true) => {
  await seed(); mount(); tap("Lose weight"); await findTap("That’s me");
  await passPlanBeats(); await findTap("Done · 6 loved"); if (use) await findTap("Use this plan");
};
const DEFAULT_SET = [
  row("chicken-breast-roasted", "protein", true), row("turkey-breast-roasted", "protein", true),
  row("white-rice-cooked", "carb", true), row("brown-rice-cooked", "carb", true),
  row("olive-oil", "fat", true), row("avocado-oil", "fat", true),
];

describe("ConversationalOnboarding", () => {
  it("opens with page scope, no companion, porcelain ground, and working composer", () => {
    expect(ONBOARDING_SCOPE).toEqual({ kind: "page", page: "onboarding" });
    const { container } = mount();
    const shell = container.querySelector('[data-onboarding-v2="true"]');
    expect([shell?.getAttribute("data-scope-kind"), shell?.getAttribute("data-scope-page")]).toEqual(["page", "onboarding"]);
    expect(shell?.classList.contains("matte")).toBe(false);
    screen.getByText(/Hey\. I’m JADOS\./); screen.getByText(/What’s your main goal right now\?/);
    expect(screen.queryByRole("progressbar")).toBeNull(); screen.getByRole("textbox", { name: "Tell JADOS" });
    for (const sel of ["[data-pose]", "[data-sprout-guide-size]", "img:not([data-hf-logo])"]) {
      expect(container.querySelector(sel)).toBeNull();
    }
    expect(container.textContent ?? "").not.toMatch(/Sprout/);
  });

  it("never renders an empty dock; routes typed answers locally and health text to safety", async () => {
    const { container } = mount();
    const dockN = () => {
      const d = container.querySelector('[data-onboarding-dock="true"]');
      return d ? d.querySelectorAll("[data-dock-live] button, [data-dock-live] textarea").length : null;
    };
    expect(dockN()).toBeGreaterThan(0);
    tap("Lose weight"); await screen.findByText("How old are you?");
    expect([dockN(), document.activeElement]).toEqual([null, screen.getByLabelText("Age")]);
    await fillRemainingRequiredFacts(); tap("That’s me"); await fTid("week-beat");
    await vi.waitFor(() => expect(dockN()).toBeNull());
    tap("Skip this"); await fTid("safety-round");
    expect([dockN(), container.querySelector('[data-empty="true"]')]).toEqual([null, null]);
    nextCase(); mount(); typeBox("lose fat, 34 years old"); tap("Send");
    await findBtn("Prefer not to say");
    expect(tid("facts-recap").textContent).toMatch(/34/); expect(tid("facts-recap").textContent).toMatch(/lose fat/);
    tap("Female"); await findFill("Height", "5 10"); tap("Next"); await screen.findByLabelText("Weight");
    expect(tid("facts-recap").textContent).toMatch(/5\u203210\u2033/);
    expect(screen.queryByRole("textbox", { name: "Tell JADOS" })).toBeNull();
    nextCase(); mount(); typeBox("I have a peanut allergy"); tap("Send");
    await fTid("safety-round"); screen.getByText(/health or allergy detail/);
    tap("No, none of these"); await screen.findByText("How old are you?");
  });

  it("answers a typed medicine emergency with the fixed words, and stays where it is", async () => {
    mount(); typeBox("I took too much insulin"); tap("Send");
    expect((await screen.findByRole("alert")).textContent).toBe(MEDICINE_EMERGENCY_REPLY);
    expect(screen.queryByTestId("safety-round")).toBeNull();
  });

  it("confirms picked goal, renders supplied slot, and handles Skip (direct/confirm/sync-gated)", async () => {
    mount(); tap("Build muscle"); await screen.findByText("How old are you?");
    expect([tid("facts-recap").textContent, qBtn("That’s me")]).toEqual(["You want to build muscle.", null]);
    nextCase(); mount({ slots: { factsSentence: <p>You&apos;re 34, born 1992.</p> } });
    tap("Lose weight"); await screen.findByText("You're 34, born 1992.");
    expect(screen.queryByText(/facts sentence \(lane L3\)/)).toBeNull();
    nextCase(); const onSkip = vi.fn(); mount({ onSkip }); tap("Skip for now"); expect(onSkip).toHaveBeenCalledTimes(1);
    nextCase(); const onSkip2 = vi.fn(); mount({ onSkip: onSkip2 }); tap("Lose weight"); await findTap("Skip for now");
    expect(onSkip2).not.toHaveBeenCalled(); screen.getByText("Skip setup? Your answers won’t be saved.");
    tap("Keep going"); expect(screen.queryByText("Skip setup? Your answers won’t be saved.")).toBeNull();
    tap("Skip for now"); tap("Skip setup"); expect(onSkip2).toHaveBeenCalledTimes(1);
    nextCase(); m.mirrored.mockResolvedValueOnce(null); mount(); tap("Skip for now");
    await screen.findByRole("alert"); expect(m.replace).not.toHaveBeenCalled();
    tap("Skip for now");
    await vi.waitFor(() => expect(m.skip).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
  });

  it("gates food UI behind safety round and renders pilot/legacy food surfaces", async () => {
    const onAllergyAnswer = vi.fn(); mount({ onAllergyAnswer }); await toSafety();
    screen.getByText(/does anything here apply to you/);
    expect([qTid("pace-beat"), screen.queryByText(/Checking your food rules/)]).toEqual([null, null]);
    tap("No, none of these"); expect(onAllergyAnswer).toHaveBeenCalledWith("none");
    await fTid("pace-beat"); tap(/^(Use |Next)/); await findTap("Looks right"); await passPrefsBeats();
    await screen.findByText(/Couldn’t check your food rules/);
    expect(screen.queryByText(/Checking your food rules/)).toBeNull(); btn("Retry"); btn("Pick for me");
    for (const [status, id] of [["pilot", "foods-top-pick-chips"], ["legacy", "falling-food-pile"]] as const) {
      nextCase(); m.access = status; m.choices = [row("chicken-breast-roasted", "protein")];
      mount(); await toFoods(); await fTid(id);
    }
  });

  it("'Pick for me' marks defaults, handles 1-per-group rules, and never re-picks a tap-off", async () => {
    m.access = "pilot"; m.choices = DEFAULT_SET; mount(); await toReward();
    expect(m.mark).toHaveBeenCalledWith("chicken-breast-roasted", "eats");
    nextCase(); m.access = "pilot";
    m.choices = [row("chicken-breast-roasted", "protein", true), row("white-rice-cooked", "carb", true), row("olive-oil", "fat", true)];
    trackMarks(); mount(); await toFoods();
    expect((await fTid("foods-pick-hint")).textContent).toMatch(/only 1 proteins?, so that's all you need/);
    await findTap("Pick for me");
    expect(m.mark).toHaveBeenCalledWith("chicken-breast-roasted", "eats");
    expect([qTid("plan-notice"), m.skip.mock.calls.length]).toEqual([null, 0]);
    nextCase(); m.access = "pilot";
    m.choices = [...DEFAULT_SET, row("salmon-wild-sockeye-cooked", "protein")];
    m.marks = { "chicken-breast-roasted": "eats" }; trackMarks(); mount(); await toFoods();
    await findTap(/^Love Chicken breast/); expect(m.mark).toHaveBeenCalledWith("chicken-breast-roasted", "neutral");
    m.mark.mockClear(); tap("Pick for me");
    expect(m.mark).not.toHaveBeenCalledWith("chicken-breast-roasted", "eats");
    expect(m.mark).toHaveBeenCalledWith("turkey-breast-roasted", "eats");
    expect(m.mark).toHaveBeenCalledWith("salmon-wild-sockeye-cooked", "eats");
  });

  it("reward confirm calls onComplete, and never skips when plan isn't ready", async () => {
    pickable(); const onComplete = vi.fn(); mount({ onComplete }); await toReward(); tap("Use this plan");
    expect(onComplete).toHaveBeenCalledTimes(1);
    nextCase(); pickable(); mount(); await toReward(); tap("Use this plan");
    const notice = await fTid("plan-notice");
    expect(notice.textContent).toMatch(/Pick the foods your rules allow in each group/);
    await new Promise((r) => setTimeout(r, 20));
    expect([m.skip.mock.calls.length, m.savePlan.mock.calls.length, m.replace.mock.calls.length]).toEqual([0, 0, 0]);
    tid("reward-plate-ready"); btn("Skip for now");
    fireEvent.click(within(notice).getByRole("button", { name: "Choose more foods" }));
    await findBtn("Pick for me");
  });

  it.each([
    [null, null, "loading"], [null, "Couldn’t verify your food rules. Try again.", "error"], [[], null, "empty"],
  ] as const)("pilot rules %j / %j (%s)", async (choices, error, kind) => {
    m.access = "pilot"; m.choices = choices; m.error = error; mount(); await toFoods();
    if (kind === "loading") {
      await screen.findByText("Checking your food rules…");
      expect([qBtn(/^Done/), screen.queryByText(/nothing to pick/i)]).toEqual([null, null]);
    } else if (kind === "error") {
      await fTid("foods-rules-unavailable"); tap("Try again");
      expect([m.retry.mock.calls.length, qBtn(/^Done/), m.savePlan.mock.calls.length]).toEqual([1, null, 0]);
    } else {
      const hint = await screen.findByText(/Nothing fits your food rules.*finish and add foods later/);
      expect([hint.getAttribute("role"), hint.getAttribute("aria-live")]).toEqual(["status", "polite"]);
      expect(screen.getAllByTestId("foods-pick-hint")).toHaveLength(1);
      await findTap("Done"); await fTid("reward-plate-starter-free"); await findTap("Use this plan");
      await vi.waitFor(() => expect(m.savePlan).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
    }
  });

  it("starter_rules refusal returns to Foods and holds the save guard through reread", async () => {
    readyPilot(); mount(); await doneAndUse("Lose weight", false); await fTid("reward-plate-ready");
    let finishReread: (c: typeof m.choices) => void = () => {};
    m.reread.mockImplementationOnce(() => new Promise((r) => { finishReread = r; }));
    m.savePlan.mockImplementationOnce(async () => ({
      ok: false as const, code: "starter_rules" as const,
      error: "Peanut butter doesn't fit your food rules. Go back to Foods, take it off, and pick again.",
    }) as never);
    await findTap("Use this plan"); await vi.waitFor(() => expect(m.reread).toHaveBeenCalled());
    const again = qBtn("Use this plan"); if (again) fireEvent.click(again);
    await new Promise((r) => setTimeout(r, 20)); expect(m.savePlan).toHaveBeenCalledTimes(1);
    finishReread(m.choices);
    await screen.findByText(/Peanut butter doesn't fit your food rules/); await findBtn("Done · 6 loved");
    expect([m.replace.mock.calls.length, m.savePlan.mock.calls.length]).toEqual([0, 1]);
  });

  it("saves resumed draft with saving stage, retries granularly, reuses request id, and rereads on Done", async () => {
    readyPilot(); await fromDraft();
    await fTid("onboarding-saving"); screen.getByText("Building your plan…");
    await vi.waitFor(() => expect(m.complete).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(m.saveStarter).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
    for (const [kind, resp, cc, rc] of [
      ["constraints", { settings: defaultSettings(), constraintsSaved: false }, 1, 2],
      ["profile", { settings: defaultSettings(), constraintsSaved: false, profileWritten: false }, 2, 0],
    ] as const) {
      nextCase(); readyPilot(); m.complete.mockResolvedValueOnce(resp as never);
      if (kind === "constraints") m.retryC.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      await fromDraft(); await screen.findByRole("alert"); tap("Try again");
      await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
      expect([m.complete.mock.calls.length, m.retryC.mock.calls.length]).toEqual([cc, rc]);
    }
    nextCase(); readyPilot(); m.savePlan.mockResolvedValueOnce({ ok: false, error: "Couldn't reach the server" } as never);
    await fromDraft(); await screen.findByRole("alert"); expect(m.replace).not.toHaveBeenCalled();
    tap("Try again"); await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
    const ids = m.savePlan.mock.calls.map(([i]) => (i as { targetRequestId?: string }).targetRequestId);
    expect(ids).toHaveLength(2); expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/); expect(ids[1]).toBe(ids[0]);
    nextCase(); readyPilot();
    const line = "Chicken breast, roasted doesn't fit your halal rule. Go back to Foods, take it off, and pick again.";
    m.savePlan.mockResolvedValueOnce({ ok: false, code: "starter_rules", error: line } as never);
    await fromDraft(); expect((await screen.findByRole("alert")).textContent).toBe(line);
    expect(qBtn("Try again")).toBeNull(); expect(m.reread).toHaveBeenCalled();
    await findTap("Done · 6 loved"); await findTap("Use this plan");
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
    nextCase(); readyPilot(); m.reread.mockClear(); await fromDraft(false);
    await vi.waitFor(() => expect(m.reread).toHaveBeenCalledTimes(1)); await findBtn("Use this plan");
    nextCase(); readyPilot();
    m.reread.mockImplementation(async () => [
      row("p1", "protein"), row("p3", "protein"), row("c1", "carb"), row("c2", "carb"), row("f1", "fat"), row("f2", "fat"),
    ]);
    await fromDraft(false); await screen.findByRole("alert"); expect(qBtn("Use this plan")).toBeNull();
  });

  it("asks missing facts in US units, allows tap-to-edit, and honours reduced motion", async () => {
    mount(); tap("Lose weight"); await screen.findByText("How old are you?");
    expect(screen.queryByText(/add this|and now\?|how old\?|\(cm\)|\(kg\)/)).toBeNull();
    await fillRemainingRequiredFacts();
    expect(tid("facts-recap").textContent).toBe("You\u2019re 34, sex not given, 5\u20325\u2033, 132 lb, and want to lose fat.");
    tap(/Your weight: 132 lb/); await screen.findByLabelText("Weight");
    nextCase(); render(<MotionConfig reducedMotion="always"><ConversationalOnboarding /></MotionConfig>);
    tap("Keep my weight"); await screen.findByText("How old are you?");
  });

  describe("question set v2 routing", () => {
    it("shows pace chips, skips pace for pregnancy/stored holds, awaits in-flight read, blocks on fail", async () => {
      mount(); await toSafety(); tap("No, none of these");
      await fTid("pace-beat"); screen.getByText("How fast do you want to lose?");
      const pace = screen.queryByRole("radiogroup", { name: "Pace" });
      const chips = pace ? within(pace).getAllByRole("radio") : [];
      if (chips.length > 0) {
        for (const c of chips) expect(c.textContent).toMatch(/lb a week/);
        expect(chips.find((c) => c.getAttribute("aria-checked") === "true")?.textContent).toMatch(/Steady|Gentle|Faster/);
      } else screen.getByText(/lb a week/);
      nextCase(); pickable(); mount(); await toSafety();
      tap("Pregnant or breastfeeding"); fireEvent.click(await screen.findByRole("radio", { name: "Pregnant" }));
      tap("Continue"); await fTid("your-day-beat"); expect(qTid("pace-beat")).toBeNull();
      tap("Looks right"); await passPrefsBeats(); await findTap("Pick for me");
      const pn = (await fTid("plan-notes")).textContent;
      expect(pn).toMatch(/don't add pregnancy or breastfeeding needs/); expect(pn).toMatch(/won't set a loss or gain pace/);
      nextCase(); m.holds = { holds: ["kidney"], minor: false }; pickable(); mount(); await toSafety();
      tap("No, none of these"); await fTid("your-day-beat"); expect(qTid("pace-beat")).toBeNull();
      tap("Looks right"); await passPrefsBeats(); await findTap("Pick for me");
      const kn = (await fTid("plan-notes")).textContent;
      expect(kn).toMatch(/won't set a loss or gain pace/); expect(kn).toMatch(/kidney disease/);
      nextCase(); m.holdsStatus = "loading"; m.refresh = async () => ({ holds: ["kidney"], minor: false });
      pickable(); mount(); await toSafety(); tap("No, none of these");
      await fTid("your-day-beat"); expect(qTid("pace-beat")).toBeNull();
      nextCase(); m.holdsStatus = "failed"; m.refresh = async () => null;
      mount(); await toSafety(); tap("No, none of these");
      expect((await screen.findByRole("alert")).textContent).toMatch(/saved health answers/);
      expect(qTid("pace-beat")).toBeNull();
    });

    it("logs durations only, stops minors, names defaults, handles 422/409, and saves safety + prefs", async () => {
      readyPilot(); mount(); await doneAndUse(); await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
      const kinds = m.events.map((e) => e.kind);
      expect(kinds).toContain("step_entered"); expect(kinds).toContain("question_left");
      expect(kinds).not.toContain("pilot_arm_assigned");
      expect(m.events.at(-1)).toEqual({ kind: "step_entered", step: "done" });
      for (const e of m.events) expect(Object.keys(e).every((k) => ["kind", "step", "question", "durationMs"].includes(k))).toBe(true);
      const wire = JSON.stringify(m.events.map(({ durationMs: _ms, ...rest }) => rest));
      for (const ans of ["34", "lose_fat", "Lose weight", "female", "p1", '"US"']) expect(wire).not.toContain(ans);
      nextCase(); mount(); await toWeek("Lose weight", "16");
      await fTid("minor-stop"); screen.getByText(/plans are built for adults 18 and over/);
      expect(qTid("week-beat")).toBeNull(); tap("Look around");
      await vi.waitFor(() => expect(m.skip).toHaveBeenCalledTimes(1));
      expect([m.complete.mock.calls.length, m.savePlan.mock.calls.length]).toEqual([0, 0]);
      nextCase(); pickable(); mount(); await toReward();
      const notes = tid("plan-notes");
      for (const re of [/No workout days/, /Activity: Sedentary/, /meals a day, set from your calories/,
        /First meal at \d{1,2}:\d\d (AM|PM)/]) expect(notes.textContent).toMatch(re);
      fireEvent.click(within(notes).getByRole("button", { name: /Change: No workout days/ })); await fTid("week-beat");
      nextCase(); readyPilot(); m.savePlan.mockResolvedValueOnce({ ok: false, error: "adult", code: "adult_only" } as never);
      mount(); await doneAndUse(); await fTid("minor-stop"); expect(m.replace).not.toHaveBeenCalled();
      nextCase(); readyPilot(); m.savePlan.mockResolvedValueOnce({ ok: false, error: "held", code: "rate_not_eligible" } as never);
      mount(); await doneAndUse("Lose weight", false); await fTid("reward-plate-ready"); tap("Use this plan");
      expect((await screen.findByRole("alert")).textContent).toMatch(/keep your calories about where you burn/);
      expect((await fTid("plan-notes")).textContent).toMatch(/keep calories about where you burn/);
      tap("Try again"); await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
      nextCase(); readyPilot(); mount(); await toSafety("Keep my weight");
      tap("A diet a clinician set for me"); tap("Continue");
      await findTap("Looks right"); await passPrefsBeats(); await findTap("Done · 6 loved"); await findTap("Use this plan");
      await vi.waitFor(() => expect(m.complete).toHaveBeenCalledTimes(1));
      expect(m.complete.mock.calls[0][2]).toEqual({ pregnancy: null, clinicianDiet: true, conditionText: null });
      expect(m.complete.mock.calls[0][1]).toMatchObject({ countryCode: "US", activityLevel: "sedentary" });
      nextCase(); readyPilot(); mount(); await toSafety("Keep my weight");
      tap("No, none of these"); await findTap("Looks right");
      await screen.findByText("Any food rules you keep?"); fill("Food rules", "halal, no beef");
      screen.getByText("Got it: Halal · No beef"); tap("Next");
      await screen.findByText("Any foods you’d rather skip?"); fill("Foods to skip", "mushrooms, okra"); tap("Next");
      await screen.findByText("Which cuisines do you love?"); tap("Just pick from the list");
      tap("Italian"); tap("Korean"); tap("Next"); await findTap("Done · 6 loved"); await findTap("Use this plan");
      await vi.waitFor(() => expect(m.complete).toHaveBeenCalledTimes(1));
      const [saved, state] = m.complete.mock.calls[0] as [{ cuisines?: string[]; dietPrefs?: { taste?: { dislikes?: string[] } } },
        { flags: string[] }];
      expect(state.flags).toEqual(expect.arrayContaining(["halal", "no_beef"]));
      expect(saved.cuisines).toEqual(["italian", "korean"]);
      expect(saved.dietPrefs?.taste?.dislikes).toEqual(["f:mushrooms", "f:okra"]);
    });
  });
});

describe("saved food rules", () => {
  it.each([
    ["no", "keeps them when the member has nothing to add", ["halal", "no_peanuts", "vegetarian"]],
    ["skip", "keeps them when the step is skipped in words", ["halal", "no_peanuts", "vegetarian"]],
    ["no beef", "adds the new one", ["halal", "no_beef", "no_peanuts", "vegetarian"]],
    ["no restrictions", "takes them off when the member says there are none", ["no_peanuts"]],
    ["I eat everything", "takes them off when the member eats everything", ["no_peanuts"]],
    [null, "takes off what the member clears", ["no_peanuts"]],
  ])("answer %s: %s", async (answer, _name, flags) => {
    readyPilot(); m.load.mockImplementation(async () => ({ ...defaultSettings(), dietPrefs: { flags: ["halal", "no_peanuts"] } }));
    mount(); await findBtn("Keep my weight");
    vi.mocked(accountFetch).mockResolvedValueOnce(Response.json({}));
    vi.mocked(accountJson).mockResolvedValueOnce({ status: "ok", facts: { goal: "maintain", dietFlags: ["vegetarian"], confidence: { goal: 1, dietFlags: 0.9 } } });
    typeBox("I enjoy quick meals"); tap("Send");
    await fillRemainingRequiredFacts(); tap("That’s me"); await findTap("Skip this"); await findTap("No, none of these");
    await findTap("Looks right"); await screen.findByText("Any food rules you keep?");
    screen.getByText("Chosen: Vegetarian · Halal");
    if (answer === null) { tap("Clear choices"); tap("None of these"); } else { fill("Food rules", answer); tap("Next"); }
    for (const q of ["Any foods you’d rather skip?", "Which cuisines do you love?"]) { await screen.findByText(q); tap("None of these"); }
    await findTap("Done · 6 loved"); await findTap("Use this plan");
    await vi.waitFor(() => expect(m.complete).toHaveBeenCalledTimes(1));
    expect([...(m.complete.mock.calls[0][1] as { flags: string[] }).flags].sort()).toEqual(flags);
    expect(m.options).toEqual({ loadedDiet: { flags: ["halal", "no_peanuts"] } });
  });
});

describe("lane 2: navigation and edits", () => {
  it("handles Back (including held during reread) and scrolls arriving beats after exit", async () => {
    mount(); expect(qBtn("Back")).toBeNull(); tap("Lose weight"); await screen.findByText("How old are you?");
    expect(tid("onboarding-top").contains(btn("Back"))).toBe(true);
    await fillRemainingRequiredFacts(); tap("That’s me"); await fTid("week-beat");
    tap("Back"); await findBtn("That’s me"); tap("Back"); await findBtn("Keep my weight");
    await vi.waitFor(() => expect(qBtn("Back")).toBeNull());
    nextCase(); pickable(); let release: (c: unknown) => void = () => {};
    m.reread.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    mount(); await openEditor(); tap("Continue");
    await vi.waitFor(() => expect(btn("Back").disabled).toBe(true));
    await act(async () => { release(m.choices); });
    await fTid("pace-beat"); expect(btn("Back").disabled).toBe(false);
    nextCase(); const seen: boolean[] = []; const orig = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = function scrollTo() {
      seen.push(screen.queryByText("How old are you?") !== null && qBtn("Keep my weight") === null);
    } as typeof HTMLElement.prototype.scrollTo;
    try {
      mount(); expect(seen).toEqual([]); tap("Lose weight"); await screen.findByText("How old are you?");
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0)); expect(seen.every(Boolean)).toBe(true);
    } finally { HTMLElement.prototype.scrollTo = orig; }
  });

  it("re-reads fresh holds after rule edits, retries check, links health text, and re-asks foods", async () => {
    pickable(); m.refresh = async () => ({ holds: ["kidney"], minor: false });
    mount(); await openEditor(); tap("Continue"); await fTid("your-day-beat"); expect(qTid("pace-beat")).toBeNull();
    nextCase(); pickable(); const refresh = vi.fn(async () => ({ holds: [] as string[], minor: false }));
    m.refresh = refresh; mount(); await openEditor(); tap("Back"); await findTap("Skip this"); await fTid("safety-round");
    m.reread.mockClear(); tap("No, none of these"); await fTid("pace-beat");
    expect(m.reread).toHaveBeenCalledOnce(); expect(refresh).toHaveBeenCalled();
    nextCase(); pickable(); m.refresh = async () => null; mount(); await openEditor(); tap("Continue");
    await vi.waitFor(() => expect(screen.getAllByRole("alert").some((a) => /health answers/.test(a.textContent ?? ""))).toBe(true));
    expect([Boolean(tid("safety-round")), qTid("pace-beat"), qTid("your-day-beat")]).toEqual([true, null, null]);
    nextCase(); mount(); await toFoods(); await screen.findByText(/Couldn’t check your food rules/);
    m.retry.mockClear(); tap("Retry"); expect(m.retry).toHaveBeenCalledOnce();
    nextCase(); mount(); await toSafety(); tap("No, none of these"); await fTid("pace-beat");
    tap(/^(Use |Next)/); await findTap("Looks right");
    await findFill("Food rules", "I have a peanut allergy"); tap("Review health & allergies"); await fTid("safety-round");
    nextCase(); readyPilot(); mount(); await doneAndUse("Lose weight", false); await fTid("reward-plate-ready");
    const edits = tid("reward-answer-edits");
    for (const label of ["Food rules", "Cuisines", "Your day"]) expect(within(edits).getByText(label)).toBeTruthy();
    fireEvent.click(within(edits).getByRole("button", { name: "Change your day" }));
    await findTap("Looks right"); await fTid("reward-plate-ready");
    fireEvent.click(within(tid("reward-answer-edits")).getByRole("button", { name: "Change food rules" }));
    await screen.findByLabelText("Food rules"); tap("None of these");
    m.reread.mockClear(); await findTap(/^Done/);
    expect(qTid("reward-plate-ready")).toBeNull(); await fTid("reward-plate-ready");
    expect(m.reread).toHaveBeenCalled();
  });
});

describe("chat setup follow-ups", () => {
  it("stores cuisines that changed after a failed save", async () => {
    readyPilot(); m.flush.mockResolvedValueOnce(false); await fromDraft(false); await fTid("reward-plate-ready");
    tap("Use this plan"); await screen.findByRole("alert");
    fireEvent.click(within(tid("reward-answer-edits")).getByRole("button", { name: "Change cuisines" }));
    await findTap("Just pick from the list"); tap("Italian"); tap("Next");
    await fTid("reward-plate-ready"); await findTap(/^(Use this plan|Try again)$/);
    await vi.waitFor(() => expect(m.replace).toHaveBeenCalledWith("/"));
    expect(m.complete).toHaveBeenCalledTimes(2);
    expect((m.complete.mock.calls[1][0] as { cuisines?: string[] }).cuisines).toEqual(["italian"]);
    const ids = m.savePlan.mock.calls.map(([i]) => (i as { targetRequestId?: string }).targetRequestId);
    expect(ids[1]).toBe(ids[0]);
  });

  it("shows activity in the recap as text, since the week step owns it", async () => {
    await saveOnboardingDraft({ beat: "facts", settings: { sex: "female", birthYear: 1992, activityLevel: "moderate" } });
    mount(); tap("Lose weight");
    await vi.waitFor(() => expect(tid("facts-recap").textContent).toMatch(/moderately active/));
    expect(qBtn(/Your activity/)).toBeNull();
  });

  it("moves keyboard focus to the sex question after the age answer", async () => {
    mount(); tap("Lose weight"); await findFill("Age", "34"); btn("Next").focus(); tap("Next");
    const heading = await screen.findByRole("heading", { name: /male, female/ });
    await vi.waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("moves keyboard focus to the confirm button after the last answer", async () => {
    mount(); tap("Lose weight"); await findFill("Age", "34"); tap("Next"); await findTap("Female");
    await findFill("Height", "5 5"); tap("Next"); fill("Weight", "132"); btn("Next").focus(); tap("Next");
    const done = await findBtn("That’s me");
    await vi.waitFor(() => expect(document.activeElement).toBe(done));
  });
});
