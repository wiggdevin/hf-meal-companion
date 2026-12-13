// @vitest-environment jsdom
/** A sheet whose code is fetched apart from the page: it opens at once when the code is here, and a
 *  load that fails leaves the page usable and can be tried again. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnimatePresence, MotionConfig } from "motion/react";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import Sheet, { InsetSheetHost } from "@/components/Sheet";
import { lazySheet, PRELOAD_AFTER_MS, SLOW_OPEN_MS, useIdlePreload } from "@/components/ui/lazy-sheet";

type Props = { onClose: () => void; name: string };
function Plan({ onClose, name }: Props) {
  return <Sheet title={`Plan ${name}`} onClose={onClose}><button type="button" data-autofocus="">First field</button></Sheet>;
}
const code = { default: Plan };
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

function page(Lazy: ReturnType<typeof lazySheet<Props>>, inset = false) {
  function Page() {
    const [open, setOpen] = useState(false);
    const [count, setCount] = useState(0);
    const sheet = open && <Lazy key="plan" name="lunch" onClose={() => setOpen(false)} />;
    return <MotionConfig reducedMotion="always">
      <button type="button" onClick={() => setOpen(true)}>Open plan</button>
      <button type="button" onClick={() => setCount(count + 1)}>Logged {count}</button>
      {inset ? <InsetSheetHost>{sheet}</InsetSheetHost> : <AnimatePresence>{sheet}</AnimatePresence>}
    </MotionConfig>;
  }
  render(<Page />);
  const opener = screen.getByRole("button", { name: "Open plan" });
  opener.focus();
  return opener;
}

// One fake clock for the whole file: motion keeps its frame loop between tests, and a clock swapped
// under it would leave a frame that never comes, so no later sheet could finish closing.
beforeAll(() => { vi.useFakeTimers(); });
afterAll(() => { vi.useRealTimers(); });
afterEach(cleanup);

describe("a lazy sheet whose code is on the phone", () => {
  it("is there in the same commit as the tap, with focus inside it, and gives focus back", async () => {
    const Lazy = lazySheet<Props>(async () => code, "Plan meal");
    await Lazy.preload();
    const opener = page(Lazy);
    fireEvent.click(opener);
    expect(screen.getByRole("dialog", { name: "Plan lunch" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "First field" }));
    fireEvent.keyDown(document, { key: "Escape" });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe("a tap before the code is here", () => {
  it("shows nothing in between when the code comes quickly", async () => {
    let arrive = (_: typeof code) => {};
    const Lazy = lazySheet<Props>(() => new Promise((resolve) => { arrive = resolve; }), "Plan meal");
    fireEvent.click(page(Lazy));
    expect(screen.queryByRole("dialog")).toBeNull();
    arrive(code);
    await settle();
    expect(screen.getByRole("dialog", { name: "Plan lunch" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "First field" }));
  });

  it("says it is opening when it takes long, and still gives focus back to the first control", async () => {
    let arrive = (_: typeof code) => {};
    const Lazy = lazySheet<Props>(() => new Promise((resolve) => { arrive = resolve; }), "Plan meal");
    const opener = page(Lazy);
    fireEvent.click(opener);
    await act(async () => { await vi.advanceTimersByTimeAsync(SLOW_OPEN_MS); });
    expect(screen.getByRole("dialog", { name: "Plan meal" }).textContent).toContain("Opening…");
    arrive(code);
    await settle();
    expect(screen.getByRole("dialog", { name: "Plan lunch" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "First field" }));
    fireEvent.keyDown(document, { key: "Escape" });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(document.activeElement).toBe(opener);
  });
});

describe.each([["a pop-up", false], ["a meal card", true]])("a load that fails, in %s", (_where, inset) => {
  it("leaves the page usable, says so, and opens on the next try", async () => {
    const load = vi.fn(async () => code).mockRejectedValueOnce(new Error("ChunkLoadError"));
    const opener = page(lazySheet<Props>(load, "Plan meal"), inset);
    fireEvent.click(opener);
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("This did not open.");

    // The page under it is still the same page.
    fireEvent.click(screen.getByText("Logged 0"));
    expect(screen.getByText("Logged 1")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "First field" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("can be closed, and opens when it is asked for again", async () => {
    const load = vi.fn(async () => code).mockRejectedValueOnce(new Error("ChunkLoadError"));
    const opener = page(lazySheet<Props>(load, "Plan meal"), inset);
    fireEvent.click(opener);
    await settle();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(opener);
    await settle();
    expect(screen.getByRole("button", { name: "First field" })).toBeTruthy();
  });
});

describe("fetching ahead", () => {
  it("waits until the page has settled, survives a failure, and tries again when the connection is back", async () => {
    const load = vi.fn(async () => code).mockRejectedValueOnce(new Error("offline"));
    const parts = [lazySheet<Props>(load, "Plan meal")];
    function Page() { useIdlePreload(parts); return null; }
    render(<Page />);
    expect(load).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(PRELOAD_AFTER_MS); });
    expect(load).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
