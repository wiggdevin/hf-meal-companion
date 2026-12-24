// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CoachHeader from "@/components/coach/CoachHeader";
import ProgramBuilderSlot from "@/components/coach/ProgramBuilderSlot";
import Coach, { ProteinChart } from "@/components/jados/Coach";
import { clearBuilderSession, extractSourceTitle, isProgramBuilderIntent, OPEN_PROGRAM_BUILDER_EVENT,
  readBuilderSession, splitSourceLine, writeBuilderSession } from "@/lib/coach/program-intent";

afterEach(() => { cleanup(); clearBuilderSession(); vi.restoreAllMocks(); });

describe("program-intent helpers", () => {
  it("detects intent, parses Source lines, and isolates session by thread id", () => {
    for (const s of ["Build a training program for me", "Can you make a 3 day workout plan?", "Create a beginner routine", "Make me 3 workouts for this week", "Make a mobility plan",
      "Make me a plan to train 4 days a week", "Make a back and biceps workout", "Make a meal plan and a workout plan", "Create a meal and workout plan", "Make a plan to run a 10k and eat better",
      "Make me a routine I can do before breakfast", "Build a plan to gain muscle, I already eat enough protein", "Make a high protein workout plan"]) expect(isProgramBuilderIntent(s), s).toBe(true);
    for (const s of ["Find a dinner under $8", "How much protein did I eat today?", "Make me a meal plan", "Make me a meal plan for this week", "create a dinner plan for tonight", "Create a high-protein meal plan",
      "Make a plan for dinner", "Build a routine for eating more protein", "Make a calorie plan for my rest days", "Make a grocery shopping plan", "Make me a pre-workout snack", "Make me a post workout meal",
      "Build a workout day meal plan", "Make a meal plan for my workout days", "Make a food plan that fits my workout"]) expect(isProgramBuilderIntent(s), s).toBe(false);
    expect(extractSourceTitle("Adapt this workout.\n\nSource · Hill day · week 4\n4×800m repeats")).toBe("Hill day · week 4");
    expect(splitSourceLine("Here is a swap.\n\nSource · @ari.moves · Salmon rice bowl"))
      .toEqual({ body: "Here is a swap.", sourceLine: "Source · @ari.moves · Salmon rice bowl" });
    writeBuilderSession("thread-a", { open: true, done: false, undone: false, source: { title: "Hill day" } });
    expect(readBuilderSession("thread-a").open).toBe(true);
    expect(readBuilderSession("thread-b").open).toBe(false);
    expect(readBuilderSession(null).open).toBe(false);
  });
});

describe("ProgramBuilderSlot", () => {
  it("stays empty when closed and renders open inline builder, done, and undone states with zero writes", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { container } = render(<ProgramBuilderSlot threadId="t-1" open={false} onDone={vi.fn()} onClose={vi.fn()} />);
    expect(container.innerHTML).toBe(""); expect(fetchSpy).not.toHaveBeenCalled(); cleanup();

    const onClose = vi.fn();
    render(<ProgramBuilderSlot threadId="t-1" open source={{ title: "Hill day · week 4" }} onDone={vi.fn()} onClose={onClose} />);
    expect((await screen.findByRole("region", { name: "Build a training program" })).getAttribute("data-program-builder-variant")).toBe("inline");
    expect(screen.getByText(/Viewing · Hill day · week 4/)).toBeTruthy(); expect(fetchSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" })); expect(onClose).toHaveBeenCalledOnce(); cleanup();

    const onUndo = vi.fn();
    render(<ProgramBuilderSlot threadId="t-1" open done onDone={vi.fn()} onUndo={onUndo} onClose={vi.fn()} />);
    expect(screen.getByText("✓ Weekly program")).toBeTruthy(); expect(screen.getByText("Added to your week")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open in Train/ }).getAttribute("href")).toBe("/train");
    fireEvent.click(screen.getByRole("button", { name: "Undo change" })); expect(onUndo).toHaveBeenCalledOnce(); cleanup();

    const onReopen = vi.fn();
    render(<ProgramBuilderSlot threadId="t-1" open undone onDone={vi.fn()} onReopen={onReopen} onClose={vi.fn()} />);
    expect(screen.getByText("Change undone")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Build again" })); expect(onReopen).toHaveBeenCalledOnce();
  });
});

describe("Coach empty state, ProteinChart, and CoachHeader", () => {
  it("renders 4 prompt tiles opening builder on tap, --h chart vars, and dynamic header states", async () => {
    const send = vi.fn(() => true); const events: Event[] = [];
    const listener = (e: Event) => { events.push(e); };
    window.addEventListener(OPEN_PROGRAM_BUILDER_EVENT, listener);
    try {
      render(<Coach tz="UTC" send={send} disabled={false} />);
      expect(screen.queryByRole("group", { name: "Preview Dash expressions" })).toBeNull();
      expect(screen.getByText("What caught your eye?")).toBeTruthy();
      const build = screen.getByRole("button", { name: /Build a training program/ });
      expect(build.className).toContain("min-h-11");
      for (const re of [/Read today's log/, /Find a dinner under \$8/, /Check your protein/]) {
        expect(screen.getByRole("button", { name: re })).toBeTruthy();
      }
      fireEvent.click(build); await waitFor(() => expect(events).toHaveLength(1)); expect(send).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: /Check your protein/ }));
      expect(send).toHaveBeenCalledWith("How much protein have I logged today?");
    } finally { window.removeEventListener(OPEN_PROGRAM_BUILDER_EVENT, listener); }
    cleanup();

    const { container } = render(<ProteinChart week={[{ date: "2026-12-11", label: "F", value: 120 },
      { date: "2026-12-12", label: "S", value: 160 }]} />);
    const bars = container.querySelectorAll<HTMLElement>(".protein-bar");
    expect(bars).toHaveLength(2); expect(bars[0].style.height).toBe("");
    expect(bars[0].style.getPropertyValue("--h")).toBe("48px"); expect(bars[1].style.getPropertyValue("--h")).toBe("64px");
    cleanup();

    const [onNewThread, onRemoveSource, onBack] = [vi.fn(), vi.fn(), vi.fn()];
    const { rerender } = render(<CoachHeader variant="page" scope={{ kind: "global" }} thinking={false} onBack={onBack} onNewThread={onNewThread} />);
    expect(screen.getByRole("heading", { name: "Dash" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" })); expect(onBack).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "New thread" })); expect(onNewThread).toHaveBeenCalledOnce();
    rerender(<CoachHeader variant="page" scope={{ kind: "global" }} thinking={false} source="Salmon rice bowl" onRemoveSource={onRemoveSource} />);
    expect(screen.getByRole("heading", { name: "Looking at this" })).toBeTruthy();
    expect(screen.getByText("Viewing · Salmon rice bowl")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove source" })); expect(onRemoveSource).toHaveBeenCalledOnce();
    rerender(<CoachHeader variant="page" scope={{ kind: "global" }} thinking source="Salmon rice bowl" />);
    expect(screen.getByRole("heading", { name: "Thinking…" })).toBeTruthy();
    rerender(<CoachHeader variant="page" scope={{ kind: "global" }} thinking={false} doneLabel="Done" />);
    expect(screen.getByRole("heading", { name: "Done" })).toBeTruthy();
  });
});
