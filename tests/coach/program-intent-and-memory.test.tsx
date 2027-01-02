// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isProgramBuilderIntent } from "@/lib/coach/program-intent";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { useDockDictation } from "@/components/Onboarding/dock/useDockDictation";
import { MIC_UNAVAILABLE_COPY } from "@/components/DictateMic";

vi.mock("next/navigation", () => ({ usePathname: () => "/coach" }));
vi.mock("@/components/coach/use-dock-composer-state", () => ({
  useDockComposerState: () => ({ expression: "idle" }),
}));
vi.mock("@/components/coach/unread-threads", () => ({
  UNREAD_SUFFIX: "unread",
  useHasUnread: () => false,
}));

const holdState = vi.hoisted(() => ({
  micAvailable: false,
  cancelCalls: 0,
  pressCalls: 0,
  releaseCalls: 0,
}));

vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => holdState.micAvailable,
  hasMediaRecorder: () => holdState.micAvailable,
}));
vi.mock("@/lib/voice/dictation-io", () => ({
  isStandalone: () => false,
  dictationIo: () => ({}),
}));
vi.mock("@/lib/coach/hold", () => ({
  HoldController: class MockHold {
    cancel() { holdState.cancelCalls += 1; }
    press() { holdState.pressCalls += 1; }
    release() { holdState.releaseCalls += 1; }
    view() { return { listening: false, locked: false, recording: false, busy: false, settling: false, notice: null, secondsLeft: 0 }; }
  },
}));

import CoachHeader from "@/components/coach/CoachHeader";

function DictationHarness({ active, session }: { active: boolean; session: string }) {
  const d = useDockDictation({
    readBox: () => "typed meal note",
    writeBox: () => {},
    active,
    session,
  });
  return (
    <div>
      <span data-testid="avail">{String(d.available)}</span>
      <span data-testid="line">{d.line ?? ""}</span>
    </div>
  );
}

afterEach(() => {
  cleanup();
  unbindAccount();
  holdState.micAvailable = false;
  holdState.cancelCalls = 0;
  holdState.pressCalls = 0;
  holdState.releaseCalls = 0;
});

describe("program-intent meal/food non-hijack matrix", () => {
  it.each([
    "Build me a high-protein meal plan for training days",
    "Make a meal plan for my workouts",
    "Build a grocery plan for my workout week",
    "Create a breakfast and lunch routine",
    "Build a post-workout smoothie recipe",
    "Make a nutrition plan to get stronger",
    "Build a workout plan for my meals",
    "Create a workout plan for my post-workout meals",
    "Build a training routine for my weekly macros",
    "I want to train 3 days a week, what should I eat?",
    "Make my workout easier today",
    "Leave my workout alone. Use rest-day meals today.",
    "Build a supplement plan for training",
    "Create a calorie and protein plan for lifting",
    "Make a dinner recipe with chicken and rice",
    "I want to build strength 3 days a week, my knee hurts",
    "I'm traveling next week, help with meals",
  ])("does not hijack meal, recipe, macro, adjustment, or injury requests: %s", (prompt) => {
    expect(isProgramBuilderIntent(prompt), prompt).toBe(false);
  });

  it.each([
    "Build me a 3-day strength training program",
    "Make a 4 day workout plan with dumbbells",
    "Create a beginner running and lifting plan",
    "Build my new program",
    "I want to get stronger 3 days a week at home with dumbbells",
    "Make a meal plan and a workout plan",
    "Design a 25 minute bodyweight routine",
  ])("recognizes explicit new training program requests: %s", (prompt) => {
    expect(isProgramBuilderIntent(prompt), prompt).toBe(true);
  });
});

describe("CoachHeader unified links & dictation interruption fallback", () => {
  it("exposes direct links to Coach memory and the on-device routine helper", () => {
    render(<CoachHeader scope={{ kind: "page", page: "today" }} thinking={false} onClose={() => {}} />);
    const memoryLink = screen.getByRole("link", { name: "What Coach knows" });
    const routineLink = screen.getByRole("link", { name: "On-device routine helper" });
    expect(memoryLink.getAttribute("href")).toBe("/settings#coach-memory");
    expect(routineLink.getAttribute("href")).toBe("/routine#ask");
  });

  it("shows clear fallback when mic is unsupported and cancels dictation on interruptions and account switch", () => {
    const h = bindAccount("acct-voice-1");
    markAccountReady(h);
    holdState.micAvailable = false;
    const { rerender } = render(<DictationHarness active session="s1" />);
    expect(screen.getByTestId("avail").textContent).toBe("false");
    expect(screen.getByTestId("line").textContent).toBe(MIC_UNAVAILABLE_COPY);

    const before = holdState.cancelCalls;
    act(() => { window.dispatchEvent(new Event("pagehide")); });
    expect(holdState.cancelCalls).toBeGreaterThan(before);

    const beforeSession = holdState.cancelCalls;
    rerender(<DictationHarness active session="s2" />);
    expect(holdState.cancelCalls).toBeGreaterThan(beforeSession);

    const beforeInactive = holdState.cancelCalls;
    rerender(<DictationHarness active={false} session="s2" />);
    expect(holdState.cancelCalls).toBeGreaterThan(beforeInactive);

    const beforeSignOut = holdState.cancelCalls;
    act(() => { unbindAccount(); });
    expect(holdState.cancelCalls).toBeGreaterThan(beforeSignOut);
  });

  it("real HoldController drops a late transcript after interruption without overwriting typed composer text", async () => {
    const { HoldController } = await vi.importActual<typeof import("@/lib/coach/hold")>("@/lib/coach/hold");
    let box = "typed draft";
    const emitters: ((text: string) => void)[] = [];
    const ctrl = new HoldController({
      readBox: () => box,
      writeBox: (next) => { box = next; },
      publish: () => {},
      listen: (handlers) => {
        emitters.push((t) => handlers.onSegment({ text: t, final: true }));
        return { stop: () => {}, abort: () => {} };
      },
      record: async () => null,
      transcribe: async () => ({ ok: false, message: "failed" }),
    }, null);
    ctrl.press();
    ctrl.cancel();
    // Simulate a late transcript arriving after cancellation/interruption.
    emitters[0]?.("late interrupted speech");
    expect(box).toBe("typed draft");
  });
});
