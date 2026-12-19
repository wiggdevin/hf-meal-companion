// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import AppTour, { tourSlideVariants } from "./AppTour";
import { TOUR_STEPS } from "./tour-steps";
import { attr, btn, clickBtn, qBtn, renderMotion, role, txt } from "@/tests/helpers/coloc/components/today/_test-helpers";

const renderTour = (mode: "always" | "never" = "always", props: Partial<Parameters<typeof AppTour>[0]> = {}) => {
  const onClose = vi.fn(); return { onClose, ...renderMotion(<AppTour onClose={onClose} {...props} />, mode) };
};
const title = () => document.querySelector("[aria-live='polite']")?.textContent?.replace(/^Step \d+ of \d+: /, "");
const next = () => clickBtn(/^(Next|Start using JADOS)$/);
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("AppTour", () => {
  it("walks forward/back, shows mascot/no-guide headers, teaches taps/gestures, and offers Skip/Escape", () => {
    const v1 = renderTour(); expect([Boolean(role("dialog", "Meet JADOS")), qBtn("Back")]).toEqual([true, null]);
    next(); expect(title()).toBe("Your meal card"); clickBtn("Back"); expect(title()).toBe("Meet JADOS");
    for (const step of TOUR_STEPS.slice(1)) { next(); expect(title()).toBe(step.title); }
    expect(txt(`Step ${TOUR_STEPS.length} of ${TOUR_STEPS.length}: Ask JADOS anything`)).toBeTruthy();
    next(); expect(v1.onClose).toHaveBeenCalledWith("done"); v1.unmount();
    for (const [guide, line, hasPose] of [[undefined, /^Blu shows you · 1 of /, true], [false, /^Quick tour · 1 of /, false]] as const) {
      const v = renderTour("always", { mascot: "blueberry", guide });
      expect([Boolean(txt(line)), Boolean(document.querySelector("[data-pose]"))]).toEqual([true, hasPose]); v.unmount();
    }
    const v2 = renderTour();
    for (const lines of [
      ["Tap the heart to save this meal and favor its foods.", "The chip says Next, Now or Eaten."],
      ["Mark eaten. Tap again to undo.", "Swap for another meal.", "Expand to change portions and foods.",
        "Daily share: how much of today's calories and macros this meal covers."],
      ["Swipe right: swap.", "Swipe left: Clear, then Delete.", /15-minute steps/],
      [/Plan with JADOS and Log what you ate/],
    ] as Array<Array<string | RegExp>>) { next(); for (const line of lines) expect(txt(line)).toBeTruthy(); }
    v2.unmount();
    const v3 = renderTour();
    for (let i = 0; i < TOUR_STEPS.length; i += 1) { expect(btn("Skip")).toBeTruthy(); if (i < TOUR_STEPS.length - 1) next(); }
    clickBtn("Skip"); fireEvent.keyDown(document, { key: "Escape" }); expect(v3.onClose.mock.calls).toEqual([["skip"], ["escape"]]);
  }, 15_000);

  it("navigates via arrows/dots, resets scrollTop, traps Tab, restores focus, and closes only on scrim tap", () => {
    const trigger = document.createElement("button"); document.body.appendChild(trigger); trigger.focus();
    const v1 = renderTour(), dialog = role("dialog");
    fireEvent.keyDown(dialog, { key: "ArrowRight" }); expect(title()).toBe("Your meal card");
    fireEvent.keyDown(dialog, { key: "ArrowLeft" }); expect(title()).toBe("Meet JADOS");
    const dots = screen.getAllByRole("button", { name: /^Go to step \d+ of \d+$/ });
    expect([dots.length, attr(dots[0], "aria-current"), /min-h-11/.test(dots[0].className)]).toEqual([TOUR_STEPS.length, "step", true]);
    fireEvent.click(dots[3]);
    expect([title(), attr(btn(`Go to step 4 of ${TOUR_STEPS.length}`), "aria-current"), attr(dots[0], "aria-current")])
      .toEqual([TOUR_STEPS[3].title, "step", null]);
    const scroller = document.querySelector<HTMLElement>("[data-step]")!.parentElement!.closest<HTMLElement>("div[class*='scroller']")!;
    scroller.scrollTop = 120; fireEvent.click(dots[0]); expect([title(), scroller.scrollTop]).toEqual(["Meet JADOS", 0]);
    const nextBtn = btn("Next"); expect(document.activeElement).toBe(nextBtn);
    fireEvent.keyDown(document, { key: "Tab" }); expect(document.activeElement).toBe(btn(/^Go to step 1 of /));
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true }); expect(document.activeElement).toBe(nextBtn);
    fireEvent.click(document.querySelector("[data-tour-panel]")!); fireEvent.click(dialog.querySelector("h2")!);
    expect(v1.onClose).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector("[data-tour-scrim]")!); expect(v1.onClose.mock.calls).toEqual([["scrim"]]);
    v1.unmount(); expect(document.activeElement).toBe(trigger); trigger.remove();
    const companion = document.createElement("button"), bubble = document.createElement("button");
    document.body.append(companion, bubble); bubble.focus();
    const v2 = renderTour("always", { returnFocusTo: companion }); bubble.remove(); v2.unmount();
    expect(document.activeElement).toBe(companion); companion.remove();
  });

  it("draws still frames under reduced motion, plays live demo otherwise, and slides right on Back", async () => {
    vi.useFakeTimers(); const v1 = renderTour("always");
    const panel = document.querySelector<HTMLElement>("[data-tour-panel]")!;
    const scrim = document.querySelector<HTMLElement>("[data-tour-scrim]")!;
    expect([["", "1"].includes(panel.style.opacity), ["", "1"].includes(scrim.style.opacity),
      /scale|translate/.test(panel.style.transform)]).toEqual([true, true, false]);
    next(); next(); const taps = document.querySelector<HTMLElement>("[data-demo='taps']")!, before = taps.innerHTML;
    expect([taps.dataset.still, attr(taps.querySelector("[data-beat]"), "data-beat")]).toEqual(["true", "7"]);
    act(() => { vi.advanceTimersByTime(12_000); });
    expect([taps.innerHTML, (attr(taps.querySelector("[data-finger]"), "style") ?? "").includes("opacity: 0"),
      taps.textContent?.includes("Search to add")]).toEqual([before, true, true]);
    next(); clickBtn("Swipe left");
    expect([attr(btn("Swipe left"), "aria-pressed"),
      document.querySelector("[data-demo='gestures']")?.textContent?.includes("Delete")]).toEqual(["true", true]); v1.unmount();
    const v2 = renderTour("never"), meet = document.querySelector<HTMLElement>("[data-demo='meet']")!;
    const beat = () => attr(meet.querySelector("[data-beat]"), "data-beat");
    expect([meet.dataset.still, beat()]).toEqual([undefined, "0"]);
    act(() => { vi.advanceTimersByTime(750); }); expect(beat()).toBe("1");
    act(() => { vi.advanceTimersByTime(750); }); expect(beat()).toBe("2"); v2.unmount(); vi.useRealTimers();
    const v = tourSlideVariants(false), [exit, enter] = [v.exit, v.enter] as Array<(d: 1 | -1) => { x: number }>;
    expect([exit(1).x < 0, exit(-1).x > 0, enter(1).x > 0, enter(-1).x < 0,
      /"x":-?\d*[1-9]/.test(JSON.stringify(tourSlideVariants(true)))]).toEqual([true, true, true, true, false]);
    renderTour("never"); next(); await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(title()).toBe("Your meal card"); clickBtn("Back");
    const leaving = document.querySelector<HTMLElement>('[data-step="meal-card"]');
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    const t = leaving?.isConnected ? getComputedStyle(leaving).transform : "none";
    expect(t === "none" ? 0 : new DOMMatrix(t).m41).toBeGreaterThanOrEqual(0);
  });
});
