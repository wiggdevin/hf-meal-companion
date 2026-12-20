// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnimatePresence, MotionConfig } from "motion/react";
import { Fragment, StrictMode, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import Sheet, { AttachedSheetHost, InsetSheetHost } from "@/components/Sheet";
import { lazySheet, PRELOAD_AFTER_MS, SLOW_OPEN_MS, useIdlePreload } from "@/components/ui/lazy-sheet";
import { btn, expectFocus, tap } from "./_harness";

type Props = { onClose: () => void; name: string };
type Where = "modal" | "attached" | "inset";
function Plan({ onClose, name }: Props) {
  return <Sheet title={`Plan ${name}`} onClose={onClose}><button type="button" data-autofocus="">First field</button></Sheet>;
}
const code = { default: Plan };
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const slow = () => advance(SLOW_OPEN_MS);
const loggedBtn = () => btn(/^Logged/);
const held = () => {
  let arrive = (_: typeof code) => {};
  const load = () => new Promise<typeof code>((resolve) => { arrive = resolve; });
  return { load, arrive: async (with_: typeof code = code) => { arrive(with_); await settle(); } };
};
function page(Lazy: ReturnType<typeof lazySheet<Props>>, where: Where = "modal",
  reducedMotion: "always" | "never" = "always", Mode: ComponentType<{ children: ReactNode }> = Fragment) {
  function Page() {
    const [open, setOpen] = useState(false);
    const [count, setCount] = useState(0);
    const sheet = open && <Lazy key="plan" name="lunch" onClose={() => setOpen(false)} />;
    const hosted = where === "inset" ? <InsetSheetHost>{sheet}</InsetSheetHost>
      : where === "attached" ? <AttachedSheetHost><AnimatePresence>{sheet}</AnimatePresence></AttachedSheetHost>
      : <AnimatePresence>{sheet}</AnimatePresence>;
    return <MotionConfig reducedMotion={reducedMotion}>
      <button type="button" onClick={() => setOpen(true)}>Open plan</button>
      <button type="button" onClick={() => setCount(count + 1)}>Logged {count}</button>{hosted}
    </MotionConfig>;
  }
  render(<Mode><Page /></Mode>);
  const opener = btn("Open plan"); opener.focus(); return opener;
}
async function openSlow(where: Where = "modal", rm: "always" | "never" = "always",
  Mode: ComponentType<{ children: ReactNode }> = Fragment) {
  const h = held(); fireEvent.click(page(lazySheet<Props>(h.load, "Plan meal"), where, rm, Mode)); await slow(); return h;
}
async function openFailing(where: Where) {
  const load = vi.fn(async () => code).mockRejectedValueOnce(new Error("ChunkLoadError"));
  const opener = page(lazySheet<Props>(load, "Plan meal"), where); fireEvent.click(opener); await settle(); return { load, opener };
}
// One fake clock for the file so motion's frame loop never stalls between tests.
beforeAll(() => { vi.useFakeTimers(); }); afterAll(() => { vi.useRealTimers(); }); afterEach(cleanup);

describe("a lazy sheet whose code is on the phone", () => {
  it("is there in the same commit as the tap, with focus inside it, and gives focus back", async () => {
    const Lazy = lazySheet<Props>(async () => code, "Plan meal"); await Lazy.preload();
    const opener = page(Lazy); fireEvent.click(opener);
    expect(screen.getByRole("dialog", { name: "Plan lunch" })).toBeTruthy(); expectFocus(btn("First field"));
    fireEvent.keyDown(document, { key: "Escape" }); await advance(1000);
    expect(screen.queryByRole("dialog")).toBeNull(); expectFocus(opener);
  });
});

describe("a tap before the code is here", () => {
  it("shows nothing in between when the code comes quickly", async () => {
    const { load, arrive } = held(); fireEvent.click(page(lazySheet<Props>(load, "Plan meal")));
    expect(screen.queryByRole("dialog")).toBeNull(); await arrive();
    expect(screen.getByRole("dialog", { name: "Plan lunch" })).toBeTruthy(); expectFocus(btn("First field"));
  });
  it("says it is opening when it takes long, and still gives focus back to the first control", async () => {
    const { load, arrive } = held(); const opener = page(lazySheet<Props>(load, "Plan meal"));
    fireEvent.click(opener); await slow();
    expect(screen.getByRole("dialog", { name: "Plan meal" }).textContent).toContain("Opening…"); await arrive();
    expect(screen.getByRole("dialog", { name: "Plan lunch" })).toBeTruthy(); expectFocus(btn("First field"));
    fireEvent.keyDown(document, { key: "Escape" }); await advance(1000); expectFocus(opener);
  });
});

describe("code that comes late", () => {
  it.each([["pop-up", "modal"], ["panel under a card", "attached"]] as const)(
    "never starts a %s that was closed while it was still opening", async (_where, kind) => {
      const started = vi.fn();
      function Starts({ onClose }: Props) {
        useEffect(() => { started(); }, []);
        return <Sheet title="Plan lunch" onClose={onClose}>Asking…</Sheet>;
      }
      const { arrive } = await openSlow(kind, "never"); const opening = screen.getByText("Opening…");
      await advance(1000); fireEvent.keyDown(opening, { key: "Escape" }); await advance(20);
      expect(screen.getByText("Opening…")).toBeTruthy(); await arrive({ default: Starts });
      expect(started).not.toHaveBeenCalled(); await advance(5000);
      expect(screen.queryByText("Opening…")).toBeNull(); expect(started).not.toHaveBeenCalled();
    });
  describe.each([["a pop-up", "modal"], ["a panel under a card", "attached"], ["a meal card", "inset"]] as const)(
    "in %s", (_where, kind) => {
      const inside = () => btn("First field").closest(kind === "modal" ? '[role="dialog"]' : "section")!;
      it.each([
        ["leaves focus where the person has moved it since", () => { loggedBtn().focus(); },
          () => { expect(inside()).toBeTruthy(); expectFocus(loggedBtn()); }],
        ["takes focus from the sheet that said it was opening",
          () => expect(document.activeElement?.closest('[role="dialog"], section')?.textContent).toContain("Opening…"),
          () => expect(inside().contains(document.activeElement)).toBe(true)],
        ["takes focus when nothing on the page holds it",
          () => { (document.activeElement as HTMLElement).blur(); expectFocus(document.body); },
          () => expect(inside().contains(document.activeElement)).toBe(true)],
      ])("%s", async (_name, before, after) => { const { arrive } = await openSlow(kind); before(); await arrive(); after(); });
    });
  it.each(["modal", "attached", "inset"] as const)("leaves focus alone in strict mode too (%s)", async (kind) => {
    const { arrive } = await openSlow(kind, "always", StrictMode); const other = loggedBtn(); other.focus();
    await arrive(); expect(btn("First field")).toBeTruthy(); expectFocus(other);
  });
  it("leaves focus where it went before the sheet had said anything", async () => {
    const { load, arrive } = held(); fireEvent.click(page(lazySheet<Props>(load, "Plan meal")));
    const other = loggedBtn(); other.focus(); await slow();
    expect(screen.getByText("Opening…")).toBeTruthy(); expectFocus(other); await arrive(); expectFocus(other);
  });
  it("a sheet opened later from inside it still takes focus", async () => {
    function Nested({ onClose }: Props) {
      const [more, setMore] = useState(false);
      return <>
        <Sheet title="Plan lunch" onClose={onClose}><button type="button" onClick={() => setMore(true)}>More</button></Sheet>
        {more && <Sheet title="More options" onClose={() => {}}><button type="button" data-autofocus="">Second field</button></Sheet>}
      </>;
    }
    const { arrive } = await openSlow(); const other = loggedBtn(); other.focus();
    await arrive({ default: Nested }); expectFocus(other); tap("More"); expectFocus(btn("Second field"));
  });
});

describe.each([["a pop-up", "modal"], ["a meal card", "inset"]] as const)("a load that fails, in %s", (_where, kind) => {
  it("leaves the page usable, says so, and opens on the next try", async () => {
    const { load } = await openFailing(kind);
    expect(screen.getByRole("alert").textContent).toContain("This did not open.");
    fireEvent.click(screen.getByText("Logged 0")); expect(screen.getByText("Logged 1")).toBeTruthy();
    tap("Try again"); await settle(); expect(load).toHaveBeenCalledTimes(2);
    expect(btn("First field")).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
  });
  it("can be closed, and opens when it is asked for again", async () => {
    const { opener } = await openFailing(kind);
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!); await advance(1000);
    expect(screen.queryByRole("alert")).toBeNull(); fireEvent.click(opener); await settle();
    expect(btn("First field")).toBeTruthy();
  });
});

describe("fetching ahead", () => {
  it("waits until the page has settled, survives a failure, and tries again when the connection is back", async () => {
    const load = vi.fn(async () => code).mockRejectedValueOnce(new Error("offline"));
    const parts = [lazySheet<Props>(load, "Plan meal")];
    function Page() { useIdlePreload(parts); return null; }
    render(<Page />); expect(load).not.toHaveBeenCalled(); await advance(PRELOAD_AFTER_MS);
    expect(load).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("online")); await settle(); expect(load).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event("online")); await settle(); expect(load).toHaveBeenCalledTimes(2);
  });
});
