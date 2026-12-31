// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CoachHeader from "@/components/coach/CoachHeader";
import DashFrame from "@/components/coach/DashFrame";
import ProgramBuilderPage from "@/components/coach/ProgramBuilderPage";
import ProgramBuilderSlot from "@/components/coach/ProgramBuilderSlot";
import DashStart from "@/components/coach/DashStart";
import ProteinChart from "@/components/jados/ProteinChart";
import { clearBuilderSession, extractSourceTitle, isProgramBuilderIntent, OPEN_PROGRAM_BUILDER_EVENT,
  readBuilderSession, splitSourceLine, writeBuilderSession } from "@/lib/coach/program-intent";

afterEach(() => { cleanup(); clearBuilderSession(); vi.restoreAllMocks(); });

describe("program-intent helpers", () => {
  it("detects intent, parses Source lines, and isolates session by thread id", () => {
    for (const s of ["Build a training program for me", "Can you make a 3 day workout plan?", "Create a beginner routine", "Make me a strength program",
      "build my workout plan", "Design a 4 day gym split", "Make me a workout",
      "Build my program", "Create a cycling and lifting program", "Make a running plan and a workout plan", "Create a strength and running plan", "I have a running plan already. Create a training plan.", "Make a running plan with some strength training", "Build a plan for the gym", "Create a 12 week plan to get stronger", "Make a morning workout routine",
      "Make a meal plan and a workout plan", "Create a shopping list plus a beginner routine", "Make me a plan to run my first 10k",
      "Make a training program postpartum", "Create a strength plan post-injury", "Build a routine post-surgery", "Make a high protein workout plan", "Make a protein plan and a workout plan"]) expect([s, isProgramBuilderIntent(s)]).toEqual([s, true]);
    for (const s of ["Find a dinner under $8", "How much protein did I eat today?", "Make me a meal plan for tomorrow", "Create a shopping routine",
      "Does it make sense with my plan?", "What can I make after my workout?", "Make my workout easier", "Make a post workout meal",
      "Make a plan for dinner", "Make tonight's dinner lighter",
      "Make my program easier", "Make a plan for after my workout", "Make a plan to eat more before the gym", "Make a morning routine", "Make a plan for tonight",
      "Make a meal plan and a shopping list", "Create a post and a workout playlist", "Make a meal plan for a gym day", "Create a plan for race day",
      "How do I make time for cooking and a workout routine?", "Does it make sense to combine running and a lifting program?", "Make a protein plan for training", "Make a hydration plan for my race",
      // The coach makes the plan of runs or rides itself.
      "Create a cycling plan", "Make me a running plan", "Make me a running plan to lose weight", "Build a running plan around my gym days", "Build a new 4 week running plan from Monday",
      "Create a supplement routine for the gym", "Make a plan to hit my macros around the gym", "Make a workout notebook"]) expect([s, isProgramBuilderIntent(s)]).toEqual([s, false]);
    expect(extractSourceTitle("Adapt this workout.\n\nSource · Hill day · week 4\n4×800m repeats")).toBe("Hill day · week 4");
    expect(splitSourceLine("Here is a swap.\n\nSource · @ari.moves · Salmon rice bowl"))
      .toEqual({ body: "Here is a swap.", sourceLine: "Source · @ari.moves · Salmon rice bowl" });
    writeBuilderSession("thread-a", { open: true, done: false, undone: false, source: { title: "Hill day" } });
    expect(readBuilderSession("thread-a").open).toBe(true);
    expect(readBuilderSession("thread-b").open).toBe(false);
    expect(readBuilderSession(null).open).toBe(false);
  });
});

describe("ProgramBuilderPage and ProgramBuilderSlot", () => {
  it("opens the builder as a page of its own, with what it is about, and closes it with zero writes", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch"), onClose = vi.fn();
    render(<DashFrame><ProgramBuilderPage threadId="t-1" source={{ title: "Hill day · week 4" }} onDone={vi.fn()} onClose={onClose} /></DashFrame>);
    const page = await screen.findByRole("dialog", { name: "Build a program" });
    expect(await within(page).findByRole("region", { name: "Build a training program" }, { timeout: 8_000 })).toBeTruthy();
    expect(within(page).getByText(/Viewing · Hill day · week 4/)).toBeTruthy(); expect(fetchSpy).not.toHaveBeenCalled();
    expect([page.hasAttribute("data-page-sheet"), screen.queryByRole("button", { name: "Close" })]).toEqual([true, null]); // Not a pop-up over Dash.
    fireEvent.click(within(page).getByRole("button", { name: "Back" })); expect(onClose).toHaveBeenCalledOnce();
  }, 20_000);

  it("shows nothing in the chat while closed or while the page is open, then the done and undone states", () => {
    const { container, rerender } = render(<ProgramBuilderSlot threadId="t-1" open={false} onClose={vi.fn()} />);
    expect(container.innerHTML).toBe("");
    rerender(<ProgramBuilderSlot threadId="t-1" open onClose={vi.fn()} />); expect(container.innerHTML).toBe(""); cleanup();

    const onUndo = vi.fn();
    render(<ProgramBuilderSlot threadId="t-1" open done onUndo={onUndo} onClose={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByText("Added to your week"));
    expect(screen.getByText("✓ Weekly program")).toBeTruthy(); expect(screen.getByText("Added to your week")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open in Train/ }).getAttribute("href")).toBe("/train");
    fireEvent.click(screen.getByRole("button", { name: "Undo change" })); expect(onUndo).toHaveBeenCalledOnce(); cleanup();

    const onReopen = vi.fn();
    render(<ProgramBuilderSlot threadId="t-1" open undone onReopen={onReopen} onClose={vi.fn()} />);
    expect(screen.getByText("Change undone")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Build again" })); expect(onReopen).toHaveBeenCalledOnce();
  });
});

describe("DashStart, ProteinChart, and CoachHeader", () => {
  it("opens the builder or sends the words of a tile, --h chart vars, and dynamic header states", async () => {
    const send = vi.fn(() => true); const events: Event[] = [];
    const listener = (e: Event) => { events.push(e); };
    window.addEventListener(OPEN_PROGRAM_BUILDER_EVENT, listener);
    try {
      render(<DashStart empty tz="UTC" send={send} disabled={false} />);
      expect(screen.getByText("What caught your eye?")).toBeTruthy();
      expect(within(screen.getByRole("group", { name: "Things to ask" })).getAllByRole("button")).toHaveLength(4);
      fireEvent.click(screen.getByRole("button", { name: /Build a training program/ }));
      await waitFor(() => expect(events).toHaveLength(1)); expect(send).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: /Check your protein/ }));
      await waitFor(() => expect(send).toHaveBeenCalledWith("Am I eating enough protein this week?"));
    } finally { window.removeEventListener(OPEN_PROGRAM_BUILDER_EVENT, listener); }
    cleanup();

    const { container } = render(<ProteinChart week={[{ date: "2026-12-11", label: "F", value: 120 },
      { date: "2026-12-12", label: "S", value: 160 }]} />);
    const bars = container.querySelectorAll<HTMLElement>(".protein-bar");
    expect(bars).toHaveLength(2); expect(bars[0].style.height).toBe("");
    expect(bars[0].style.getPropertyValue("--h")).toBe("48px"); expect(bars[1].style.getPropertyValue("--h")).toBe("64px");
    cleanup();

    const [onNewThread, onRemoveSource, onClose] = [vi.fn(), vi.fn(), vi.fn()];
    const { rerender } = render(<CoachHeader scope={{ kind: "global" }} thinking={false} onClose={onClose} onNewThread={onNewThread} />);
    expect(screen.getByRole("heading", { name: "Dash" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close chat" })); expect(onClose).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "New thread" })); expect(onNewThread).toHaveBeenCalledOnce();
    rerender(<CoachHeader scope={{ kind: "global" }} thinking={false} onClose={onClose} source="Salmon rice bowl" onRemoveSource={onRemoveSource} />);
    expect(screen.getByRole("heading", { name: "Looking…" })).toBeTruthy();
    expect(screen.getByText("Viewing · Salmon rice bowl")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove source" })); expect(onRemoveSource).toHaveBeenCalledOnce();
    rerender(<CoachHeader scope={{ kind: "global" }} thinking onClose={onClose} source="Salmon rice bowl" />);
    expect(screen.getByRole("heading", { name: "Thinking…" })).toBeTruthy();
    rerender(<CoachHeader scope={{ kind: "global" }} thinking={false} onClose={onClose} doneLabel="Done" />);
    expect(screen.getByRole("heading", { name: "Done" })).toBeTruthy();
  });
});
