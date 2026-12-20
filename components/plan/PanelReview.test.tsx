// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MotionConfig } from "motion/react";
import PanelReview from "@/components/plan/PanelReview";
import { DOCK_CLEARANCE } from "@/lib/dom/spring-scroll";
import { captureProposal } from "@/tests/coach/editors/fixtures";
afterEach(() => { cleanup(); vi.restoreAllMocks(); document.documentElement.scrollTop = 0; });
describe("PanelReview", () => {
  const pending = { draft: captureProposal, slot: "meal-2" as const,
    at: { localDate: "2026-10-04", tz: "UTC", eatenAt: new Date("2026-10-04T12:00:00Z") } };
  const mount = (bottom: number) => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => { run(0); return 1; });
    const orig = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-review-commit") ? { bottom, top: bottom - 120 } as DOMRect : orig.call(this);
    });
    render(<MotionConfig reducedMotion="always">
      <PanelReview pending={pending} label="Meal 2" onConfirm={async () => null} onCancel={() => {}} onDone={() => {}} />
    </MotionConfig>);
  };
  it("scrolls commit above dock only when occluded", () => {
    Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 4000 });
    mount(window.innerHeight - 20);
    expect([Boolean(screen.getByRole("button", { name: "Log it" })), document.documentElement.scrollTop])
      .toEqual([true, DOCK_CLEARANCE + 12 - 20]);
    cleanup(); document.documentElement.scrollTop = 0; mount(200); expect(document.documentElement.scrollTop).toBe(0);
  });
});
