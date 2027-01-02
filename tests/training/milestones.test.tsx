// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import {
  DEFAULT_MILESTONE_PREFS, detectMilestone, dismissMilestone, isQuietHours,
  patchMilestonePrefs, readMilestonePrefs, saveMilestonePrefs,
} from "@/lib/training/milestones";
import FinishMoment from "@/components/training/studio/FinishMoment";
import type { TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import type { Calendar } from "@/lib/training/week-calendar";

vi.mock("@/lib/training/prior-client", () => ({ readRecord: vi.fn(async () => null) }));

const summary = (id: string, endedAt = "2027-02-10T11:00:00Z"): TrainingSummary => ({
  id,
  kind: "lift",
  title: "Upper A",
  startedAt: "2027-02-10T10:00:00Z",
  endedAt,
  tz: "America/Los_Angeles",
  minutes: 45,
  distanceM: null,
});

const localSession = (id: string, overrides?: Partial<LocalTrainingSession>): LocalTrainingSession => {
  const session: LocalTrainingSession["session"] = {
    id,
    rev: 1,
    origin: "web",
    kind: "lift",
    status: "finished",
    startedAt: "2027-02-10T10:00:00Z",
    endedAt: "2027-02-10T10:45:00Z",
    tz: "America/Los_Angeles",
    pauses: [],
    detailsRev: 1,
    details: { title: "Upper A", notes: "Felt great, 172 lb, 65 ms HRV", rpe: null, activeKcal: null, distanceM: null },
    sets: [],
    rest: null,
    history: [],
  };
  return {
    sync: "synced",
    conflicts: [],
    blocked: null,
    recorded: session,
    landed: true,
    session,
    ...overrides,
  };
};

const calendar: Calendar = {
  today: "2027-02-10",
  knownFrom: "2027-01-01",
  program: null,
  slots: [],
  endurance: [],
  runs: [],
  schedule: null,
  trained: [],
  distanceUnit: "mi",
};

afterEach(() => {
  cleanup();
  unbindAccount();
  localStorage.clear();
  vi.useRealTimers();
});

describe("proactive coaching milestones", () => {
  it("detects exact reachable thresholds, excludes refused sessions, and never leaks health/weight/med notes", () => {
    const noon = new Date(2027, 1, 10, 12, 0);
    const five = Array.from({ length: 5 }, (_, i) => summary(`s${i}`));
    const m = detectMilestone([], five, DEFAULT_MILESTONE_PREFS, noon);
    expect(m?.id).toBe("workouts:5");
    expect(m?.shareDraft).not.toMatch(/kg|lb|kcal|hrv|sleep|weight|mg|dose|med/i);

    // Non-threshold count (6) does not repeat the 5-workout milestone
    const six = Array.from({ length: 6 }, (_, i) => summary(`s${i}`));
    expect(detectMilestone([], six, { ...DEFAULT_MILESTONE_PREFS, frequency: "all" }, noon)).toBeNull();

    // Permanently refused local session must not count toward milestone
    const refused = localSession("refused-1", { blocked: "workout_taken" });
    expect(detectMilestone([refused], five.slice(0, 4), DEFAULT_MILESTONE_PREFS, noon)).toBeNull();
  });

  it("enforces overnight quiet hours, frequency caps, and merges concurrent preference patches", () => {
    expect(isQuietHours(22, DEFAULT_MILESTONE_PREFS)).toBe(true);
    expect(isQuietHours(6, DEFAULT_MILESTONE_PREFS)).toBe(true);
    expect(isQuietHours(12, DEFAULT_MILESTONE_PREFS)).toBe(false);

    const h = bindAccount("acct-mile-1");
    markAccountReady(h);
    const five = Array.from({ length: 5 }, (_, i) => summary(`s${i}`));
    const late = new Date(2027, 1, 10, 22, 30);
    const noon = new Date(2027, 1, 10, 12, 0);
    expect(detectMilestone([], five, DEFAULT_MILESTONE_PREFS, late)).toBeNull();
    expect(detectMilestone([], five, { ...DEFAULT_MILESTONE_PREFS, frequency: "off" }, noon)).toBeNull();
    expect(detectMilestone([], five, { ...DEFAULT_MILESTONE_PREFS, frequency: "weekly", lastShownDate: "2027-02-08" }, noon)).toBeNull();

    // Dismissing in one write then updating quiet hours preserves the dismissal.
    dismissMilestone(h, "workouts:5");
    const patched = patchMilestonePrefs(h, { quietStartHour: 20 });
    expect(patched?.dismissedIds).toContain("workouts:5");
    expect(patched?.quietStartHour).toBe(20);
    expect(saveMilestonePrefs(h, readMilestonePrefs(h))?.dismissedIds).toContain("workouts:5");
  });

  it("records weekly display in FinishMoment, keeps settings reachable when Off, and moves focus on Dismiss", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 1, 10, 12, 0));
    const h = bindAccount("acct-mile-ui");
    markAccountReady(h);
    const held = localSession("s4");
    const recent = Array.from({ length: 5 }, (_, i) => summary(`s${i}`));

    const view = render(
      <FinishMoment h={h} held={held} sessions={[held]} recent={recent} c={calendar} arrived onClose={() => {}} />,
    );
    // Milestone shown & weekly lastShownDate persisted
    expect(screen.getByRole("region", { name: "Milestone" })).toBeTruthy();
    expect(readMilestonePrefs(h).lastShownDate).toBe("2027-02-10");
    // Private share draft never includes workout notes ("172 lb, 65 ms HRV")
    expect(document.body.textContent).not.toContain("172 lb");
    expect(document.body.textContent).not.toContain("HRV");

    // Switching frequency to Off hides milestone card but keeps settings control accessible
    fireEvent.change(screen.getByLabelText("Frequency"), { target: { value: "off" } });
    expect(screen.queryByRole("region", { name: "Milestone" })).toBeNull();
    expect(screen.getByLabelText("Frequency")).toBeTruthy();

    // Switching back to "all" restores milestone and Dismiss moves focus to finish heading
    fireEvent.change(screen.getByLabelText("Frequency"), { target: { value: "all" } });
    expect(screen.getByRole("region", { name: "Milestone" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("region", { name: "Milestone" })).toBeNull();
    expect(document.activeElement?.tagName).toBe("H2");
    view.unmount();

    // Re-rendering with default weekly frequency is suppressed because lastShownDate was saved
    patchMilestonePrefs(h, { frequency: "weekly", dismissedIds: [] });
    render(<FinishMoment h={h} held={held} sessions={[held]} recent={recent} c={calendar} arrived onClose={() => {}} />);
    expect(screen.queryByRole("region", { name: "Milestone" })).toBeNull();
  });
});
