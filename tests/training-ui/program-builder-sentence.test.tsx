// @vitest-environment jsdom
/** Fast one-sentence ProgramBuilder flows in Coach (`page`) and `/train` (`sheet`), safety holds, manual control, and save/undo. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProgramBuilder from "@/components/training/ProgramBuilder";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { readActiveProgram } from "@/lib/training/active-program";
import { repeatUuid } from "@/tests/server/_helpers";

const SENTENCE = "I want to build strength 3 times a week, Mon Wed Fri, 30 minutes at home with dumbbells";
let h: AccountHandle;
let savedRoutines: Map<string, { id: string; rev: number; name: string; exercises: string[] }>;
let fetchMock: ReturnType<typeof vi.fn>;
const realFetch = globalThis.fetch;

beforeEach(() => {
  localStorage.clear();
  unbindAccount();
  h = bindAccount(repeatUuid("c"));
  savedRoutines = new Map();
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/training/routines" && (!init?.method || init.method === "GET")) {
      return Response.json({ routines: [...savedRoutines.values()] });
    }
    if (url === "/api/training/routines" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { id: string; baseRev: number; name: string; exercises: string[] };
      const next = { id: body.id, rev: body.baseRev + 1, name: body.name, exercises: body.exercises };
      savedRoutines.set(body.id, next);
      return Response.json({ routine: next });
    }
    return Response.json({ error: "unexpected" }, { status: 404 });
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  unbindAccount();
  vi.restoreAllMocks();
});

describe("ProgramBuilder conversational path", () => {
  it("drafts from one sentence in /train sheet mode, writes nothing before approval, and saves + undoes via existing flow", async () => {
    const onDone = vi.fn();
    render(<ProgramBuilder variant="sheet" h={h} sessionsLast28Days={2} onDone={onDone} />);

    // Standard step 1 manual controls stay intact when no initialText is passed.
    expect(screen.getByRole("progressbar", { name: "Survey progress" })).toBeTruthy();
    expect(screen.getByText("What are you into?")).toBeTruthy();

    const box = screen.getByLabelText("Describe your week in one sentence");
    fireEvent.change(box, { target: { value: SENTENCE } });
    fireEvent.click(screen.getByRole("button", { name: "Draft plan" }));

    // Review shows suggested Mon/Wed/Fri schedule with zero writes so far.
    expect(screen.getByText("Review with Dash")).toBeTruthy();
    expect(screen.getByText("Strength Foundation")).toBeTruthy();
    expect(screen.getByText("25 min per session")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mon training day" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Wed training day" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Fri training day" }).getAttribute("aria-pressed")).toBe("true");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readActiveProgram(h)).toBeNull();

    // Explicit approval routes through existing commit & undo.
    fireEvent.click(screen.getByRole("button", { name: "Add to my week" }));
    await waitFor(() => expect(screen.getByText("Added to your week")).toBeTruthy());
    expect(onDone).toHaveBeenCalledTimes(1);
    const active = readActiveProgram(h);
    expect(active?.goal).toBe("strength");
    expect(active?.equipment).toBe("dumbbells");
    expect(active?.schedule.weekdays).toEqual([0, 2, 4]);
    expect(active?.minutesPerSession).toBe(25);

    // Undo restores previous empty week.
    fireEvent.click(screen.getByRole("button", { name: "Undo change" }));
    await waitFor(() => expect(screen.getByText("Review with Dash")).toBeTruthy());
    expect(readActiveProgram(h)).toBeNull();
  });

  it("accepts initialText in Coach page mode for direct prefill into review without unapproved writes", () => {
    render(<ProgramBuilder variant="page" h={h} initialText={SENTENCE} sessionsLast28Days={0} />);

    expect(screen.getByText("Review with Dash")).toBeTruthy();
    expect(screen.getByText("Strength Foundation")).toBeTruthy();
    expect(screen.getByText(/From your note:/)).toBeTruthy();
    expect(screen.getByText(/Defaults used:/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readActiveProgram(h)).toBeNull();

    // Manual control: Adjust answers opens step 3 with prefilled values.
    fireEvent.click(screen.getByRole("button", { name: "Adjust answers" }));
    expect(screen.getByText("Your week")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bodyweight" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Bodyweight" }));
    fireEvent.click(screen.getByRole("button", { name: "Review plan" }));
    expect(screen.getByText(/Bodyweight · Rest built in/)).toBeTruthy();
  });

  it("handles injuries conservatively: blocks auto-assigned loaded plans, offers gentle mobility preview, and never writes unapproved", () => {
    render(
      <ProgramBuilder
        variant="page"
        h={h}
        initialText="I want to build strength 3 times a week with dumbbells, my knee hurts"
      />,
    );

    // Stays out of loaded review and explains conservatively without diagnosing.
    expect(screen.queryByText("Strength Foundation")).toBeNull();
    expect(screen.getByText("Held back on a loaded plan")).toBeTruthy();
    expect(screen.getByText(/can't diagnose/i)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readActiveProgram(h)).toBeNull();

    // User can explicitly opt into a gentle bodyweight mobility preview, still keeping the caution notice.
    fireEvent.click(screen.getByRole("button", { name: "Preview gentle mobility" }));
    expect(screen.getByText("Review with Dash")).toBeTruthy();
    expect(screen.getByText("Mobility & Recovery")).toBeTruthy();
    expect(screen.getByText("Held back on a loaded plan")).toBeTruthy();
    expect(readActiveProgram(h)).toBeNull();
  });

  it("keeps manual control when the sentence has no recognizable constraints", () => {
    render(<ProgramBuilder variant="sheet" h={h} initialText="Help me get started" />);
    expect(screen.getByText("What are you into?")).toBeTruthy();
    expect(screen.getByText(/Couldn't spot a goal/i)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
