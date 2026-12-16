// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CoachHeader from "@/components/coach/CoachHeader";
import ProgramBuilderSlot from "@/components/coach/ProgramBuilderSlot";
import Coach, { ProteinChart } from "@/components/jados/Coach";
import {
  OPEN_PROGRAM_BUILDER_EVENT,
  clearBuilderSession,
  extractSourceTitle,
  isProgramBuilderIntent,
  readBuilderSession,
  splitSourceLine,
  writeBuilderSession,
} from "@/lib/coach/program-intent";

afterEach(() => {
  cleanup();
  clearBuilderSession();
  vi.restoreAllMocks();
});

describe("program-intent helpers", () => {
  it("detects local program builder intent without matching unrelated prompts", () => {
    expect(isProgramBuilderIntent("Build a training program for me")).toBe(true);
    expect(isProgramBuilderIntent("Can you make a 3 day workout plan?")).toBe(true);
    expect(isProgramBuilderIntent("Create a beginner routine")).toBe(true);
    expect(isProgramBuilderIntent("Find a dinner under $8")).toBe(false);
    expect(isProgramBuilderIntent("How much protein did I eat today?")).toBe(false);
  });

  it("extracts and splits Source · lines for the header pill and mono footer", () => {
    const handoff = "Adapt this workout.\n\nSource · Hill day · week 4\n4×800m repeats";
    expect(extractSourceTitle(handoff)).toBe("Hill day · week 4");
    expect(splitSourceLine("Here is a swap.\n\nSource · @ari.moves · Salmon rice bowl")).toEqual({
      body: "Here is a swap.",
      sourceLine: "Source · @ari.moves · Salmon rice bowl",
    });
  });

  it("keeps builder session state isolated by thread id", () => {
    writeBuilderSession("thread-a", { open: true, done: false, undone: false, source: { title: "Hill day" } });
    expect(readBuilderSession("thread-a").open).toBe(true);
    expect(readBuilderSession("thread-b").open).toBe(false);
    expect(readBuilderSession(null).open).toBe(false);
  });
});

describe("ProgramBuilderSlot", () => {
  it("renders nothing while closed and makes zero network writes", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { container } = render(
      <ProgramBuilderSlot threadId="t-1" open={false} onDone={vi.fn()} onClose={vi.fn()} />,
    );
    expect(container.innerHTML).toBe("");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("mounts the lazy-loaded inline builder when open with zero writes before confirm", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const onClose = vi.fn();
    render(
      <ProgramBuilderSlot
        threadId="t-1"
        open
        source={{ title: "Hill day · week 4" }}
        onDone={vi.fn()}
        onClose={onClose}
      />,
    );

    const section = await screen.findByRole("region", { name: "Build a training program" });
    expect(section.getAttribute("data-program-builder-variant")).toBe("inline");
    expect(screen.getByText("Build a program from Hill day · week 4")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows the result card when done and supports undo", () => {
    const onUndo = vi.fn();
    render(
      <ProgramBuilderSlot
        threadId="t-1"
        open
        done
        onDone={vi.fn()}
        onUndo={onUndo}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText("✓ Weekly program")).toBeTruthy();
    expect(screen.getByText("Added to your week")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open in Train/ }).getAttribute("href")).toBe("/train");

    fireEvent.click(screen.getByRole("button", { name: "Undo change" }));
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it("shows confirmation copy when undone and offers build again", () => {
    const onReopen = vi.fn();
    render(
      <ProgramBuilderSlot
        threadId="t-1"
        open
        undone
        onDone={vi.fn()}
        onReopen={onReopen}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText("Change undone")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Build again" }));
    expect(onReopen).toHaveBeenCalledOnce();
  });
});

describe("Coach empty state and Round 3 header", () => {
  it("shows 4 prompt tiles without studio expression controls and opens builder on tap", async () => {
    const send = vi.fn(() => true);
    const events: Event[] = [];
    const listener = (event: Event) => { events.push(event); };
    window.addEventListener(OPEN_PROGRAM_BUILDER_EVENT, listener);

    try {
      render(<Coach tz="UTC" send={send} disabled={false} />);

      expect(screen.queryByRole("group", { name: "Preview Dash expressions" })).toBeNull();
      expect(screen.getByText("What caught your eye?")).toBeTruthy();

      const buildTile = screen.getByRole("button", { name: /Build a training program/ });
      expect(buildTile.className).toContain("min-h-11");
      expect(screen.getByRole("button", { name: /Read today's log/ })).toBeTruthy();
      expect(screen.getByRole("button", { name: /Find a dinner under \$8/ })).toBeTruthy();
      expect(screen.getByRole("button", { name: /Check your protein/ })).toBeTruthy();

      fireEvent.click(buildTile);
      await waitFor(() => expect(events).toHaveLength(1));
      expect(send).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: /Check your protein/ }));
      expect(send).toHaveBeenCalledWith("How much protein have I logged today?");
    } finally {
      window.removeEventListener(OPEN_PROGRAM_BUILDER_EVENT, listener);
    }
  });

  it("sets ProteinChart bar height via --h custom property instead of inline height", () => {
    const { container } = render(
      <ProteinChart
        week={[
          { date: "2026-12-11", label: "F", value: 120 },
          { date: "2026-12-12", label: "S", value: 160 },
        ]}
      />,
    );
    const bars = container.querySelectorAll<HTMLElement>(".protein-bar");
    expect(bars).toHaveLength(2);
    expect(bars[0].style.height).toBe("");
    expect(bars[0].style.getPropertyValue("--h")).toBe("48px");
    expect(bars[1].style.getPropertyValue("--h")).toBe("64px");
  });

  it("drives dynamic state titles, source glass-pill removal, and new-thread control in CoachHeader", () => {
    const onNewThread = vi.fn();
    const onRemoveSource = vi.fn();
    const onBack = vi.fn();

    const { rerender } = render(
      <CoachHeader
        variant="page"
        scope={{ kind: "global" }}
        thinking={false}
        onBack={onBack}
        onNewThread={onNewThread}
      />,
    );
    expect(screen.getByRole("heading", { name: "Dash" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    expect(onNewThread).toHaveBeenCalledOnce();

    rerender(
      <CoachHeader
        variant="page"
        scope={{ kind: "global" }}
        thinking={false}
        source="Salmon rice bowl"
        onRemoveSource={onRemoveSource}
      />,
    );
    expect(screen.getByRole("heading", { name: "Looking at this" })).toBeTruthy();
    expect(screen.getByText("Viewing · Salmon rice bowl")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove source" }));
    expect(onRemoveSource).toHaveBeenCalledOnce();

    rerender(
      <CoachHeader
        variant="page"
        scope={{ kind: "global" }}
        thinking
        source="Salmon rice bowl"
      />,
    );
    expect(screen.getByRole("heading", { name: "Thinking…" })).toBeTruthy();

    rerender(
      <CoachHeader
        variant="page"
        scope={{ kind: "global" }}
        thinking={false}
        doneLabel="Done"
      />,
    );
    expect(screen.getByRole("heading", { name: "Done" })).toBeTruthy();
  });
});
