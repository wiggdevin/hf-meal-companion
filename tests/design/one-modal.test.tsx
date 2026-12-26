/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Sheet from "@/components/Sheet";
import DateField from "@/components/ui/DateField";
import TimeWheelSheet from "@/components/TimeWheelSheet";
import { __resetScrollLockForTests } from "@/lib/dom/scroll-lock";

beforeEach(() => window.history.replaceState(null, "", "/settings"));
afterEach(() => { cleanup(); __resetScrollLockForTests(); });

const shown = () => screen.queryAllByRole("dialog").map((d) => d.querySelector("h2")?.textContent);
const card = (title: string) =>
  screen.getByText(title, { selector: "h2" }).closest<HTMLElement>(".sheet-surface")!;

function Steps({ start = 1 }: { start?: number }) {
  const [depth, setDepth] = useState(start);
  const close = (at: number) => () => setDepth(at - 1);
  return <>
    <button type="button" onClick={() => setDepth(1)}>Open</button>
    {depth > 0 && <Sheet title="First" onClose={close(1)}>
      <button type="button" onClick={() => setDepth(2)}>Go to second</button>
      {depth > 1 && <Sheet title="Second" onClose={close(2)}>
        <button type="button" onClick={() => setDepth(3)}>Go to third</button>
        {depth > 2 && <Sheet title="Third" onClose={close(3)}><p>Last</p></Sheet>}
      </Sheet>}
    </Sheet>}
  </>;
}

describe("one pop-up at a time (owner, 2026-12-24)", () => {
  it("shows only the newest pop-up, and brings back the one below when it closes", async () => {
    render(<Steps />);
    expect(shown()).toEqual(["First"]);
    fireEvent.click(screen.getByRole("button", { name: "Go to second" }));
    expect(shown()).toEqual(["Second"]);
    await waitFor(() => expect(card("First").style.opacity).toBe("0"));
    // A browser gives no focus to a hidden button, and the focus must return to it: `inert` hides the card instead.
    expect(card("First").style.visibility).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Go to third" }));
    expect(shown()).toEqual(["Third"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(shown()).toEqual(["Second"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(shown()).toEqual(["First"]);
    await waitFor(() => expect(card("First").style.opacity).toBe("1"));
  });
  it("never draws a pop-up inside the card of another one", () => {
    render(<Steps start={3} />);
    expect(shown()).toEqual(["Third"]);
    for (const dialog of document.querySelectorAll('[role="dialog"]')) expect(dialog.querySelector('[role="dialog"]')).toBeNull();
  });
  it("puts focus back on the button that opened the next pop-up", () => {
    render(<Steps />);
    const next = screen.getByRole("button", { name: "Go to second" });
    act(() => next.focus());
    fireEvent.click(next);
    expect(card("Second").contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(next);
  });
  it("covers the form while its date or time is chosen", () => {
    function Form() {
      const [wheel, setWheel] = useState(false);
      return <Sheet title="Edit meal" onClose={() => {}}>
        <DateField label="Day" value="2026-12-24" onChange={() => {}} />
        <button type="button" onClick={() => setWheel(true)}>Change time</button>
        {wheel && <TimeWheelSheet value="12:00" onChange={() => {}} onClose={() => setWheel(false)} />}
      </Sheet>;
    }
    render(<Form />);
    fireEvent.click(screen.getByRole("button", { name: /^Day/ }));
    expect(shown()).toEqual(["Day"]);
    cleanup();
    render(<Form />);
    fireEvent.click(screen.getByRole("button", { name: "Change time" }));
    expect(shown()).toEqual(["Meal time"]);
    fireEvent.click(screen.getByRole("button", { name: "Close time picker" }));
    expect(shown()).toEqual(["Edit meal"]);
  });
  it.each(["/settings", "/"])("keeps the keys of the date picker inside it, on %s", async (path) => {
    window.history.replaceState(null, "", path);
    render(<Sheet title="Edit meal" onClose={() => {}}><DateField label="Day" value="2026-12-24" onChange={() => {}} /></Sheet>);
    fireEvent.click(screen.getByRole("button", { name: /^Day/ }));
    const picker = screen.getByRole("dialog", { name: "Day" }), on = () => document.activeElement!;
    const key = (name: string) => fireEvent.keyDown(on(), { key: name });
    await waitFor(() => expect(on().getAttribute("data-date")).toBe("2026-12-24"));
    key("ArrowDown"); await waitFor(() => expect(on().getAttribute("data-date")).toBe("2026-12-31"));
    act(() => within(picker).getByRole("button", { name: "Done" }).focus());
    key("Tab"); expect([picker.contains(on()), on().getAttribute("aria-label")]).toEqual([true, "Close"]);
  });
  it("leaves the home screen as it is, and gives the keys to the pop-up on top", () => {
    window.history.replaceState(null, "", "/");
    render(<Steps start={2} />);
    expect(shown()).toHaveLength(2);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(shown()).toEqual(["First"]);
  });
});
