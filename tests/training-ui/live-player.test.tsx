// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntervalTimer from "@/components/training/IntervalTimer";
import LivePlayer from "@/components/training/LivePlayer";
import ProgramBuilder from "@/components/training/ProgramBuilder";
import ProgramSheet from "@/components/training/ProgramSheet";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { readActiveProgram } from "@/lib/training/program-client";
import { PROGRAM_LIBRARY } from "@/lib/training/program-library";
import { SCHEDULE_KEY } from "@/lib/training/schedule";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeEach(() => {
  localStorage.clear();
  unbindAccount();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("LivePlayer and IntervalTimer", () => {
  it("renders catalog movement art, free-typed fallback art, set pill, collapsed How to disclosure, and Up Next jump", () => {
    const h = bindAccount(USER_A);
    const onSelectUpNext = vi.fn();
    const { rerender } = render(
      <LivePlayer
        h={h}
        sessionId="sess-1"
        exercise="Goblet squat"
        setNumber={2}
        guide={{ mode: "lift", sets: 3, reps: "8–10", restSeconds: 90, rpe: "RPE 6–7" }}
        steps={[
          { name: "Goblet squat", state: "active" },
          { name: "Dumbbell floor press", state: "idle" },
        ]}
        upNext="Dumbbell floor press"
        onSelectUpNext={onSelectUpNext}
      />,
    );

    expect(screen.getByText("Set 2 of 3 · Goblet squat")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Goblet squat movement illustration" })).toBeTruthy();
    const howToToggle = screen.getByRole("button", { name: /How to/ });
    expect(howToToggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(howToToggle);
    expect(howToToggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Hold one dumbbell upright/)).toBeTruthy();

    const upNextBtn = screen.getByRole("button", { name: "Up next: Dumbbell floor press" });
    expect(upNextBtn.className).toContain("min-h-11");
    fireEvent.click(upNextBtn);
    expect(onSelectUpNext).toHaveBeenCalledWith("Dumbbell floor press");

    // Free-typed exercise falls back cleanly to a local category art mask without throwing.
    rerender(
      <LivePlayer
        h={h}
        sessionId="sess-1"
        exercise="Custom kettlebell swing"
        setNumber={1}
        steps={[{ name: "Custom kettlebell swing", state: "active" }]}
      />,
    );
    const fallbackArt = screen.getByRole("img", { name: "Custom kettlebell swing movement illustration" });
    expect(fallbackArt.getAttribute("style")).toContain("_fallback-hinge.svg");
  });

  it("keeps IntervalTimer timer readout outside live regions, announces phase transitions, and provides 44px controls", () => {
    const h = bindAccount(USER_A);
    render(
      <IntervalTimer
        h={h}
        sessionId="sess-interval"
        workSeconds={40}
        restSeconds={20}
        totalRounds={3}
        includeReady
      />,
    );

    const timer = screen.getByRole("timer", { name: "Interval time left" });
    expect(timer.closest("[aria-live],[role=status],[role=alert]")).toBeNull();

    const startBtn = screen.getByRole("button", { name: "Start (5 s ready)" });
    expect(startBtn.className).toContain("btn-sm"); // 44 px per Button contract
    fireEvent.click(startBtn);

    expect(screen.getByText("GET READY")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Get ready.");

    const nextPhaseBtn = screen.getByRole("button", { name: "Next phase" });
    fireEvent.click(nextPhaseBtn);
    expect(screen.getByText("WORK")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Round 1 work started.");
  });
});

describe("ProgramSheet states", () => {
  function mockRoutinesFetch(mode: "ok" | "fail" | "hold") {
    let release: (() => void) | null = null;
    const saved: { id: string; rev: number; name: string; exercises: string[] }[] = [];
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url !== "/api/training/routines") throw new TypeError("unexpected fetch");
      if (!init?.method || init.method === "GET") {
        return Response.json({ routines: saved });
      }
      if (mode === "hold") {
        await new Promise<void>((resolve) => { release = resolve; });
      }
      if (mode === "fail") {
        return Response.json({ error: "unavailable" }, { status: 503 });
      }
      const body = JSON.parse(String(init.body)) as { id: string; baseRev: number; name: string; exercises: string[] };
      const routine = { id: body.id, rev: body.baseRev + 1, name: body.name, exercises: body.exercises };
      saved.push(routine);
      return Response.json({ routine });
    });
    return { spy, release: () => release?.() };
  }

  it("renders overview state with week strip, days, and Start this program button", () => {
    const h = bindAccount(USER_A);
    render(<ProgramSheet h={h} template={PROGRAM_LIBRARY[0]} onClose={() => undefined} />);
    expect(screen.getByText("Strength Foundation")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start this program" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Training days in the week" })).toBeTruthy();
  });

  it("shows committing state while saving routines", async () => {
    const h = bindAccount(USER_A);
    const { release } = mockRoutinesFetch("hold");
    render(<ProgramSheet h={h} template={PROGRAM_LIBRARY[0]} onClose={() => undefined} />);
    const startBtn = screen.getByRole("button", { name: "Start this program" });
    fireEvent.click(startBtn);
    await waitFor(() => expect(startBtn.getAttribute("aria-busy")).toBe("true"));
    await act(async () => { release(); });
  });

  it("shows partial state when routine commit fails", async () => {
    const h = bindAccount(USER_A);
    mockRoutinesFetch("fail");
    render(<ProgramSheet h={h} template={PROGRAM_LIBRARY[0]} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Start this program" }));
    await screen.findByText(/0 of 3 days saved, retry/);
    expect(screen.getByRole("button", { name: "Retry adding program" })).toBeTruthy();
  });

  it("shows committed state with Undo change after saving", async () => {
    const h = bindAccount(USER_A);
    mockRoutinesFetch("ok");
    render(<ProgramSheet h={h} template={PROGRAM_LIBRARY[0]} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Start this program" }));
    await screen.findByText(/✓ Weekly program · 3 days × 4 weeks/);
    expect(screen.getByRole("button", { name: "Undo change" })).toBeTruthy();
    expect(readActiveProgram(h)?.templateId).toBe("strength-foundation");
  });
});

describe("ProgramBuilder 3-step survey and review-before-write", () => {
  it("writes nothing until Add to my week, then commits and supports Undo change", async () => {
    const h = bindAccount(USER_A);
    const routines: { id: string; rev: number; name: string; exercises: string[] }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input) !== "/api/training/routines") throw new TypeError("unexpected fetch");
      if (!init?.method || init.method === "GET") return Response.json({ routines });
      const body = JSON.parse(String(init.body)) as { id: string; baseRev: number; name: string; exercises: string[] };
      const routine = { id: body.id, rev: body.baseRev + 1, name: body.name, exercises: body.exercises };
      routines.push(routine);
      return Response.json({ routine });
    });

    render(<ProgramBuilder variant="inline" h={h} sessionsLast28Days={3} />);

    // Step 1
    expect(screen.getByText("What are you into?")).toBeTruthy();
    expect(screen.getByText(/Using: 3 sessions in the last 4 weeks/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Get stronger/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 2
    expect(screen.getByText("Where are you at?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Some experience/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 3
    expect(screen.getByText("Your week")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review plan" }));

    // Review: still ZERO writes!
    expect(screen.getByText("Review with Dash")).toBeTruthy();
    expect(readActiveProgram(h)).toBeNull();
    expect(readAccountItem(h, SCHEDULE_KEY)).toBeNull();
    expect(routines).toHaveLength(0);

    // Explicit confirm
    fireEvent.click(screen.getByRole("button", { name: "Add to my week" }));
    await screen.findByText(/✓ Weekly program · 3 days × 4 weeks/);
    expect(readActiveProgram(h)?.templateId).toBe("strength-foundation");
    expect(routines).toHaveLength(3);

    // Undo restores device state and explains created routines stay in Routines
    fireEvent.click(screen.getByRole("button", { name: "Undo change" }));
    await screen.findByText(/Schedule and program restored\. The 3 new routines stay in Routines\./);
    expect(readActiveProgram(h)).toBeNull();
  });
});
