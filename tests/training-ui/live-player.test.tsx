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
const btn = (name: string | RegExp) => screen.getByRole("button", { name });
const tap = (name: string | RegExp) => fireEvent.click(btn(name));
const bind = () => bindAccount(USER_A);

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

describe("LivePlayer and IntervalTimer", () => {
  it("renders catalog movement art, free-typed fallback art, set pill, collapsed How to disclosure, and Up Next jump", () => {
    const h = bind(); const onSelectUpNext = vi.fn();
    const guide = { mode: "lift" as const, sets: 3, reps: "8–10", restSeconds: 90, rpe: "RPE 6–7" };
    const steps = [{ name: "Goblet squat", state: "active" as const }, { name: "Dumbbell floor press", state: "idle" as const }];
    const { rerender } = render(<LivePlayer h={h} sessionId="sess-1" exercise="Goblet squat" setNumber={2}
      guide={guide} steps={steps} upNext="Dumbbell floor press" onSelectUpNext={onSelectUpNext} />);
    expect(screen.getByText("Set 2 of 3 · Goblet squat")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Goblet squat movement illustration" })).toBeTruthy();
    const howTo = btn(/How to/); expect(howTo.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(howTo); expect(howTo.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Hold one dumbbell upright/)).toBeTruthy();
    const upNext = btn("Up next: Dumbbell floor press"); expect(upNext.className).toContain("min-h-11");
    fireEvent.click(upNext); expect(onSelectUpNext).toHaveBeenCalledWith("Dumbbell floor press");
    rerender(<LivePlayer h={h} sessionId="sess-1" exercise="Custom kettlebell swing" setNumber={1}
      steps={[{ name: "Custom kettlebell swing", state: "active" }]} />);
    const fb = screen.getByRole("img", { name: "Custom kettlebell swing movement illustration" });
    expect(fb.getAttribute("style")).toContain("_fallback-hinge.svg");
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
      render(<ProgramSheet h={h} template={PROGRAM_LIBRARY[0]} onClose={() => undefined} />);
      await check(h, release);
    });
});

describe("ProgramBuilder 3-step survey and review-before-write", () => {
  it("writes nothing until Add to my week, then commits and supports Undo change", async () => {
    const h = bind(); const { saved } = mockRoutines();
    render(<ProgramBuilder variant="inline" h={h} sessionsLast28Days={3} />);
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
});
