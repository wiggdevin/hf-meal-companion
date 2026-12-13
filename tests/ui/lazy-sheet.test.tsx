// @vitest-environment jsdom
/** A sheet whose code is fetched apart from the page: it opens at once when the code is here, and a
 *  load that fails leaves the page usable and can be tried again. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnimatePresence, MotionConfig } from "motion/react";
import { Fragment, StrictMode, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import Sheet, { AttachedSheetHost, InsetSheetHost } from "@/components/Sheet";
import { lazySheet, PRELOAD_AFTER_MS, SLOW_OPEN_MS, useIdlePreload } from "@/components/ui/lazy-sheet";

type Props = { onClose: () => void; name: string };
function Plan({ onClose, name }: Props) {
  return <Sheet title={`Plan ${name}`} onClose={onClose}><button type="button" data-autofocus="">First field</button></Sheet>;
}
const code = { default: Plan };
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

type Where = "modal" | "attached" | "inset";
function page(Lazy: ReturnType<typeof lazySheet<Props>>, where: Where = "modal", reducedMotion: "always" | "never" = "always",
  Mode: ComponentType<{ children: ReactNode }> = Fragment) {
  function Page() {
    const [open, setOpen] = useState(false);
    const [count, setCount] = useState(0);
    const sheet = open && <Lazy key="plan" name="lunch" onClose={() => setOpen(false)} />;
    return <MotionConfig reducedMotion={reducedMotion}>
      <button type="button" onClick={() => setOpen(true)}>Open plan</button>
      <button type="button" onClick={() => setCount(count + 1)}>Logged {count}</button>
      {where === "inset" ? <InsetSheetHost>{sheet}</InsetSheetHost>
        : where === "attached" ? <AttachedSheetHost><AnimatePresence>{sheet}</AnimatePresence></AttachedSheetHost>
        : <AnimatePresence>{sheet}</AnimatePresence>}
    </MotionConfig>;
  }
  render(<Mode><Page /></Mode>);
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

/** Review 2026-12-13: what a tap asked for can come after the person has moved on. */
describe("code that comes late", () => {
  const held = () => {
    let arrive = (_: typeof code) => {};
    const load = () => new Promise<typeof code>((resolve) => { arrive = resolve; });
    return { load, arrive: async (with_: typeof code = code) => { arrive(with_); await settle(); } };
  };
  const slow = () => act(async () => { await vi.advanceTimersByTimeAsync(SLOW_OPEN_MS); });

  it.each([["pop-up", "modal"], ["panel under a card", "attached"]] as const)(
    "never starts a %s that was closed while it was still opening", async (_where, kind) => {
      const started = vi.fn();
      function Starts({ onClose }: Props) {
        useEffect(() => { started(); }, []);
        return <Sheet title="Plan lunch" onClose={onClose}>Asking…</Sheet>;
      }
      const { load, arrive } = held();
      // The exit animation takes its time here, so the code can arrive inside it.
      fireEvent.click(page(lazySheet<Props>(load, "Plan meal"), kind, "never"));
      await slow();
      const opening = screen.getByText("Opening…");
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); // fully open
      fireEvent.keyDown(opening, { key: "Escape" });
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
      expect(screen.getByText("Opening…")).toBeTruthy(); // still on its way out
      await arrive({ default: Starts });
      expect(started).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(screen.queryByText("Opening…")).toBeNull();
      expect(started).not.toHaveBeenCalled();
    });

  describe.each([["a pop-up", "modal"], ["a panel under a card", "attached"], ["a meal card", "inset"]] as const)(
    "in %s", (_where, kind) => {
      const inside = () => screen.getByRole("button", { name: "First field" })
        .closest(kind === "modal" ? '[role="dialog"]' : "section")!;
      const elsewhere = () => screen.getByRole("button", { name: /^Logged/ });

      it("leaves focus where the person has moved it since", async () => {
        const { load, arrive } = held();
        fireEvent.click(page(lazySheet<Props>(load, "Plan meal"), kind));
        await slow();
        elsewhere().focus();
        await arrive();
        expect(inside()).toBeTruthy();
        expect(document.activeElement).toBe(elsewhere());
      });

      it("takes focus from the sheet that said it was opening", async () => {
        const { load, arrive } = held();
        fireEvent.click(page(lazySheet<Props>(load, "Plan meal"), kind));
        await slow();
        expect(document.activeElement?.closest('[role="dialog"], section')?.textContent).toContain("Opening…");
        await arrive();
        expect(inside().contains(document.activeElement)).toBe(true);
      });

      it("takes focus when nothing on the page holds it", async () => {
        const { load, arrive } = held();
        fireEvent.click(page(lazySheet<Props>(load, "Plan meal"), kind));
        await slow();
        (document.activeElement as HTMLElement).blur();
        expect(document.activeElement).toBe(document.body);
        await arrive();
        expect(inside().contains(document.activeElement)).toBe(true);
      });
    });

  // `next dev` runs every effect twice as a sheet mounts.
  it.each(["modal", "attached", "inset"] as const)("leaves focus alone in strict mode too (%s)", async (kind) => {
    const { load, arrive } = held();
    fireEvent.click(page(lazySheet<Props>(load, "Plan meal"), kind, "always", StrictMode));
    await slow();
    const other = screen.getByRole("button", { name: /^Logged/ });
    other.focus();
    await arrive();
    expect(screen.getByRole("button", { name: "First field" })).toBeTruthy();
    expect(document.activeElement).toBe(other);
  });

  it("leaves focus where it went before the sheet had said anything", async () => {
    const { load, arrive } = held();
    fireEvent.click(page(lazySheet<Props>(load, "Plan meal")));
    const other = screen.getByRole("button", { name: /^Logged/ });
    other.focus();
    await slow();
    expect(screen.getByText("Opening…")).toBeTruthy();
    expect(document.activeElement).toBe(other);
    await arrive();
    expect(document.activeElement).toBe(other);
  });

  it("a sheet opened later from inside it still takes focus", async () => {
    function Nested({ onClose }: Props) {
      const [more, setMore] = useState(false);
      return <><Sheet title="Plan lunch" onClose={onClose}><button type="button" onClick={() => setMore(true)}>More</button></Sheet>
        {more && <Sheet title="More options" onClose={() => {}}><button type="button" data-autofocus="">Second field</button></Sheet>}</>;
    }
    const { load, arrive } = held();
    fireEvent.click(page(lazySheet<Props>(load, "Plan meal")));
    await slow();
    const other = screen.getByRole("button", { name: /^Logged/ });
    other.focus();
    await arrive({ default: Nested });
    expect(document.activeElement).toBe(other);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Second field" }));
  });
});

describe.each([["a pop-up", "modal"], ["a meal card", "inset"]] as const)("a load that fails, in %s", (_where, kind) => {
  it("leaves the page usable, says so, and opens on the next try", async () => {
    const load = vi.fn(async () => code).mockRejectedValueOnce(new Error("ChunkLoadError"));
    const opener = page(lazySheet<Props>(load, "Plan meal"), kind);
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
    const opener = page(lazySheet<Props>(load, "Plan meal"), kind);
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
