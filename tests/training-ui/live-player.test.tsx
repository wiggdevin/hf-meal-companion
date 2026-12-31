// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntervalTimer from "@/components/training/IntervalTimer";
import ProgramBuilder from "@/components/training/ProgramBuilder";
import ProgramSheet from "@/components/training/ProgramSheet";
import MovementStage from "@/components/training/studio/MovementStage";
import { readActiveProgram } from "@/lib/training/active-program";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { keepIntervalState, type IntervalTimerState } from "@/lib/training/device-prefs";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY, type ProgramTemplateId } from "@/lib/training/program-library";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import { allowTone } from "@/lib/training/tone";
import { todayIso } from "@/lib/settings/date";
import { FakeContext, useFakeMusic } from "@/tests/fixtures/fake-music";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const btn = (name: string | RegExp) => screen.getByRole("button", { name });
const tap = (name: string | RegExp) => fireEvent.click(btn(name));
const bind = () => bindAccount(USER_A);
const sheetOf = (id: ProgramTemplateId) => ({ template: PROGRAM_LIBRARY.find((t) => t.id === id)!, start: buildProgramFromTemplate(id, { today: todayIso() }) });

function mockRoutines(mode: "ok" | "fail" | "hold" = "ok") {
  let release: (() => void) | null = null;
  const saved: { id: string; rev: number; name: string; exercises: string[] }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input) !== "/api/training/routines") throw new TypeError("unexpected fetch");
    if (!init?.method || init.method === "GET") return Response.json({ routines: saved });
    if (mode === "hold") await new Promise<void>((resolve) => { release = resolve; });
    if (mode === "fail") return Response.json({ error: "unavailable" }, { status: 503 });
    const b = JSON.parse(String(init.body)) as { id: string; baseRev: number; name: string; exercises: string[] };
    const routine = { id: b.id, rev: b.baseRev + 1, name: b.name, exercises: b.exercises };
    saved.push(routine); return Response.json({ routine });
  });
  return { saved, release: () => release?.() };
}
beforeEach(() => { localStorage.clear(); unbindAccount(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("MovementStage and IntervalTimer", () => {
  const guide = { mode: "lift" as const, sets: 3, reps: "8–10", restSeconds: 90, rpe: "RPE 6–7" };
  const steps = [{ name: "Goblet squat", state: "active" as const }, { name: "Dumbbell floor press", state: "idle" as const }];
  it("shows the filmed movement, the set, its target and one cue, and plays or pauses the demo", () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue();
    const { container, rerender } = render(<MovementStage exercise="Goblet squat" setNumber={2} guide={guide} steps={steps} resting={false} />);
    expect(screen.getByText("Set 2 of 3")).toBeTruthy(); expect(screen.getByRole("heading", { name: "Goblet squat" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Goblet squat movement illustration" }).getAttribute("src")).toContain("goblet-squat");
    expect(play).toHaveBeenCalledTimes(1);
    const video = container.querySelector("video")!; expect([video.muted, video.loop]).toEqual([true, true]);
    fireEvent.playing(video); tap("Pause the demo"); expect(pause).toHaveBeenCalledTimes(1);
    fireEvent.error(video); expect(container.querySelector("video")).toBeNull(); expect(screen.getByRole("img")).toBeTruthy();
    rerender(<MovementStage exercise="Goblet squat" setNumber={4} guide={guide} steps={steps} resting />);
    expect(screen.getByText("Next: set 4")).toBeTruthy(); expect(screen.getByText("Goblet squat")).toBeTruthy(); // open sets are not done sets
    rerender(<MovementStage exercise="Goblet squat" setNumber={4} guide={guide} steps={steps} past resting />);
    expect(screen.getByText("All 3 sets done")).toBeTruthy(); expect(screen.queryByRole("heading")).toBeNull();
  });
  it("does not start a demo by itself when the phone asks for less motion", () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    try { render(<MovementStage exercise="Goblet squat" setNumber={1} steps={steps} resting={false} />); } finally { vi.unstubAllGlobals(); }
    expect(play).not.toHaveBeenCalled(); tap("Play the demo"); expect(play).toHaveBeenCalledTimes(1);
  });
  it("coaches a movement it has not filmed in words, never with another movement's picture", () => {
    const { container } = render(<MovementStage exercise="Custom kettlebell swing" setNumber={1}
      steps={[{ name: "Custom kettlebell swing", state: "active" }]} resting={false} />);
    expect(container.querySelector("img, video, button")).toBeNull();
    expect(container.querySelector(".lift-stage-cue")?.textContent?.length).toBeGreaterThan(8);
  });
  it("keeps IntervalTimer timer readout outside live regions, announces phase transitions, and provides 44px controls", () => {
    render(<IntervalTimer h={bind()} sessionId="sess-interval" workSeconds={40} restSeconds={20} totalRounds={3} includeReady />);
    expect(screen.getByRole("timer", { name: "Interval time left" }).closest("[aria-live],[role=status],[role=alert]")).toBeNull();
    const startBtn = btn("Start (5 s ready)"); expect(startBtn.className).toContain("btn-sm"); // 44 px per Button contract
    fireEvent.click(startBtn);
    expect([screen.getByText("GET READY"), screen.getByRole("status").textContent][1]).toBe("Get ready.");
    tap("Next phase");
    expect([screen.getByText("WORK"), screen.getByRole("status").textContent][1]).toBe("Round 1 work started.");
  });
  it("goes on from a phase that ran out while the lift was closed, with a parent that listens", async () => {
    const h = bind(); keepIntervalState(h, "sess-over", { phase: "work", round: 1, totalRounds: 3, workSeconds: 40, restSeconds: 20, phaseSeconds: 40, endsAt: new Date(Date.now() - 1000).toISOString() });
    function Lift() { const [phase, setPhase] = useState<IntervalTimerState | null>(null); return <><p>{`Now ${phase?.phase}`}</p>
      <IntervalTimer h={h} sessionId="sess-over" workSeconds={40} restSeconds={20} totalRounds={3} onState={setPhase} /></>; }
    render(<Lift />); await screen.findByText("Now rest"); expect(screen.getByText("REST")).toBeTruthy();
  });
  describe("the interval timer after the phone was locked: 3 rounds of 40 s work and 20 s rest", () => {
    const NOON = Date.parse("2027-03-10T12:00:00.000Z"), shown = () => screen.getByRole("timer").parentElement!.textContent;
    /** The phone was locked in round 1 and comes back this many seconds after the timer was started. */
    const back = async (seconds: number) => { vi.setSystemTime(NOON + seconds * 1000);
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await act(async () => { await new Promise((go) => setTimeout(go, 20)); }); };
    const start = async (includeReady = false) => {
      render(<IntervalTimer h={bind()} sessionId="s" workSeconds={40} restSeconds={20} totalRounds={3} includeReady={includeReady} />);
      tap(/^Start/); await back(1);
    };
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOON); });
    afterEach(() => { vi.useRealTimers(); });
    it.each([
      [45, "REST0:15Round 1 of 3", "Rest started."], [70, "WORK0:30Round 2 of 3", "Round 2 work started."],
      [100, "REST0:20Round 2 of 3", "Rest started."], [130, "WORK0:30Round 3 of 3", "Round 3 work started."],
      [180, "DONE0:403 rounds", "Interval rounds complete."],
    ])("%i seconds after the start it shows %s", async (seconds, readout, said) => {
      await start(); expect(shown()).toBe("WORK0:39Round 1 of 3");
      await back(seconds); expect([shown(), screen.getByRole("status").textContent]).toEqual([readout, said]);
    });
    it("says so too when the lift was closed in between, and Start begins again", async () => {
      await start(true); cleanup(); vi.setSystemTime(NOON + 600_000);
      render(<IntervalTimer h={bind()} sessionId="s" workSeconds={40} restSeconds={20} totalRounds={3} />);
      await back(600); expect(shown()).toBe("DONE0:403 rounds"); tap("Start (5 s ready)"); expect(shown()).toBe("GET READY0:05Round 1 of 3");
      tap("Reset"); expect(shown()).toBe("READY0:403 rounds");
    });
    it("stays where it is while it is paused, and Next phase counts from the tap", async () => {
      await start(); tap("Pause timer"); await back(180); expect(shown()).toBe("WORK0:39Round 1 of 3");
      tap("Resume timer"); tap("Next phase"); expect(shown()).toBe("REST0:20Round 1 of 3");
    });
    it("has a tone for each change that comes on time, another at the end, and none for a tap or for a time that is gone", async () => {
      useFakeMusic(); const [ONE, LAST] = [[880], [880, 1109, 1319]], heard = () => FakeContext.notes.splice(0);
      try {
        allowTone(bind()); await start(true); expect(heard()).toEqual([]);
        await back(5); expect(heard()).toEqual(ONE); await back(45); expect(heard()).toEqual(ONE); await back(45.6); expect(heard()).toEqual([]);
        await back(115); expect([shown(), heard()]).toEqual(["REST0:10Round 2 of 3", []]);
        await back(125); expect(heard()).toEqual(ONE); await back(165.4); expect([shown(), heard()]).toEqual(["DONE0:403 rounds", LAST]);
        tap(/^Start/); for (let i = 0; i < 6; i += 1) tap("Next phase"); await back(166); expect([shown(), heard()]).toEqual(["DONE0:403 rounds", []]);
      } finally { vi.unstubAllGlobals(); }
    });
    it("goes on from now when the phone's clock was set back", async () => {
      vi.useFakeTimers({ toFake: ["Date", "performance"] }); vi.setSystemTime(NOON); await start();
      await back(-3600); vi.advanceTimersByTime(40_000); await back(-3560); expect(shown()).toBe("REST0:20Round 1 of 3");
      vi.advanceTimersByTime(5_000); await back(-3555); expect(shown()).toBe("REST0:15Round 1 of 3");
    });
  });
});

describe("the button to start, right after a program is added on a Wednesday", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-03-10T18:00:00.000Z")); mockRoutines(); });
  afterEach(() => { vi.useRealTimers(); });
  const start = vi.fn(); beforeEach(() => { start.mockReset(); });
  const add = async (id: ProgramTemplateId) => {
    render(<ProgramSheet h={bind()} {...sheetOf(id)} onClose={() => undefined} onStartDay={start} />);
    tap("Start this program"); await screen.findByText(/✓ Weekly program/);
  };
  it("starts with its first workout, today when that is a training day", async () => {
    await add("strength-foundation"); expect(screen.getByText(/today's session is ready on Train/)).toBeTruthy();
    tap("Start Full Body A"); expect(start.mock.calls[0]?.[0]).toMatchObject({ name: "Full Body A" });
  });
  it("offers no start on a day without a session, and says which one is first and when", async () => {
    await add("hypertrophy-split"); expect(screen.queryByRole("button", { name: /^Start/ })).toBeNull();
    expect(screen.getByText("Added to your week. Routines are saved to your account. Upper A is first, tomorrow.")).toBeTruthy();
  });
  it("the builder starts the same day", async () => {
    render(<ProgramBuilder variant="sheet" h={bind()} onClose={() => undefined} onStartDay={start} />);
    for (const name of ["Continue", "Continue", "Review plan", "Add to my week"]) tap(name);
    await screen.findByText(/✓ Weekly program/); tap("Start Full Body A"); expect(start.mock.calls[0]?.[0]).toMatchObject({ name: "Full Body A" });
  });
});

describe("ProgramSheet states", () => {
  it.each([
    ["overview", "ok", async () => {
      expect(screen.getByText("Strength Foundation")).toBeTruthy();
      expect(screen.getByRole("group", { name: "Training days in the week" })).toBeTruthy();
    }],
    ["committing", "hold", async (_h, release) => {
      const startBtn = btn("Start this program"); fireEvent.click(startBtn);
      await waitFor(() => expect(startBtn.getAttribute("aria-busy")).toBe("true"));
      await act(async () => { release(); });
    }],
    ["partial", "fail", async () => {
      tap("Start this program"); await screen.findByText(/0 of 3 days saved, retry/);
      expect(btn("Retry adding program")).toBeTruthy();
    }],
    ["committed", "ok", async (h) => {
      tap("Start this program"); await screen.findByText(/✓ Weekly program · 3 days × 4 weeks/);
      expect(btn("Undo change")).toBeTruthy();
      expect(readActiveProgram(h)?.templateId).toBe("strength-foundation");
    }],
  ] as [string, "ok" | "fail" | "hold", (h: ReturnType<typeof bind>, release: () => void) => Promise<void>][])(
    "renders %s state", async (_, mode, check) => {
      const { release } = mockRoutines(mode); const h = bind();
      render(<ProgramSheet h={h} {...sheetOf("strength-foundation")} onClose={() => undefined} />);
      await check(h, release);
    });
});

it("a program keeps the training days that were picked when the equipment is changed after them", async () => {
  mockRoutines(); const h = bind(); render(<ProgramSheet h={h} {...sheetOf("strength-foundation")} onClose={() => undefined} />);
  const days = () => within(screen.getByRole("group", { name: "Training days in the week" })).getAllByRole("button", { pressed: true }).map((b) => b.textContent);
  tap("Mon scheduled"); tap("Wed scheduled"); const picked = days(); expect(picked).toHaveLength(3); expect(screen.queryByRole("button", { name: "Mon scheduled" })).toBeNull();
  tap("Bodyweight"); expect(days()).toEqual(picked);
  tap("Start this program"); await screen.findByText(/✓ Weekly program/); expect(readActiveProgram(h)).toMatchObject({ equipment: "bodyweight", schedule: { weekdays: [1, 3, 4] } });
});

describe("ProgramBuilder 3-step survey and review-before-write", () => {
  it("claims no training history where it does not know it, as in Coach", () => {
    const { rerender } = render(<ProgramBuilder variant="page" h={bind()} />); expect(screen.queryByText(/^Using:/)).toBeNull();
    for (const name of ["Continue", "Continue", "Review plan"]) tap(name);
    expect([screen.queryByText(/No sessions logged/), screen.queryByRole("list", { name: "What Dash read" })]).toEqual([null, null]);
    rerender(<ProgramBuilder key="train" variant="page" h={bind()} sessionsLast28Days={0} />); expect(screen.getByText("Using: No sessions logged in the last 4 weeks")).toBeTruthy();
  });
  it("writes nothing until Add to my week, then commits and supports Undo change", async () => {
    const h = bind(); const { saved } = mockRoutines();
    render(<ProgramBuilder variant="page" h={h} sessionsLast28Days={3} />);
    expect(screen.getByText("What are you into?")).toBeTruthy();
    expect(screen.getByText(/Using: 3 sessions in the last 4 weeks/)).toBeTruthy();
    tap(/Get stronger/); tap("Continue"); expect(screen.getByText("Where are you at?")).toBeTruthy();
    tap(/Some experience/); tap("Continue"); expect(screen.getByText("Your week")).toBeTruthy();
    tap("Review plan"); expect(screen.getByText("Review with Dash")).toBeTruthy();
    expect([readActiveProgram(h), readAccountItem(h, SCHEDULE_KEY), saved]).toEqual([null, null, []]);
    tap("Add to my week"); await screen.findByText(/✓ Weekly program · 3 days × 4 weeks/);
    expect([readActiveProgram(h)?.templateId, saved.length]).toEqual(["strength-foundation", 3]);
    tap("Undo change");
    await screen.findByText(/Schedule and program restored\. The 3 new routines stay in Routines\./);
    expect(readActiveProgram(h)).toBeNull();
  });
  it("asks for a gym only where the program has one, and takes its dumbbells for the timed circuits", () => {
    render(<ProgramBuilder variant="page" h={bind()} />); const kit = () => within(screen.getByRole("group", { name: "Equipment" })).getAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-pressed") === "true"]);
    tap("Continue"); tap("Continue"); expect(kit()).toEqual([["Gym", false], ["Dumbbells", true], ["Bodyweight", false]]);
    tap("Gym"); tap("Review plan"); expect(screen.getByText(/· Gym · Rest built in$/)).toBeTruthy(); expect(screen.getByText(/^Full Body B: Leg press, Barbell overhead press/)).toBeTruthy();
    for (const name of ["Adjust answers", "Back", "Back"]) tap(name); tap(/Short on time/); tap("Continue"); tap("Continue"); expect(kit()).toEqual([["Bodyweight", false], ["Dumbbells", true]]);
    tap("Review plan"); expect(screen.getByText(/^Express Circuit A: Goblet squat/)).toBeTruthy();
  });
  it("keeps the days moved in the review when the answers are adjusted", () => {
    render(<ProgramBuilder variant="page" h={bind()} />);
    const days = () => within(screen.getByRole("group", { name: "Move training days" })).getAllByRole("button", { pressed: true }).map((b) => b.getAttribute("aria-label"));
    for (const name of ["Continue", "Continue", "Review plan"]) tap(name);
    const usual = days(); tap(/^Wed/); const moved = days(); expect(moved).not.toEqual(usual);
    tap("Adjust answers"); tap("35 min"); tap("Review plan"); expect(days()).toEqual(moved);
    const count = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "Adjust days per week" })).getByRole("button", { name }));
    count("4 days"); count("3 days"); expect(days()).toEqual(usual); tap("Adjust answers"); tap("Review plan"); expect(days()).toEqual(usual);
  });
});
