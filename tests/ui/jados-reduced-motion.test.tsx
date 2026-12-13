// @vitest-environment jsdom
/**
 * Reduced-motion behaviour of springs, Disclosure, AutoHeight, MealPanel, and JADOS CSS/SVG assets
 * (Wave 01 · Lane B).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MealPanel } from "@/components/jados/MealPanel";
import AutoHeight from "@/components/ui/AutoHeight";
import Disclosure, { DisclosurePanel } from "@/components/ui/Disclosure";
import { FADES, INSTANT, SPRINGS, fade, spring, type SpringName } from "@/lib/design/motion";

const ROOT = process.cwd();

let reducedMotionMatches = true;
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? reducedMotionMatches : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
});

afterEach(() => {
  cleanup();
  reducedMotionMatches = true;
  vi.restoreAllMocks();
});

describe("JADOS reduced-motion behavior", () => {
  it("returns INSTANT ({ duration: 0 }) for every named spring and fade when reduced motion is active", () => {
    for (const name of Object.keys(SPRINGS) as SpringName[]) {
      expect(spring(name, true)).toEqual(INSTANT);
      expect(spring(name, false)).toBe(SPRINGS[name]);
    }
    for (const name of Object.keys(FADES) as (keyof typeof FADES)[]) {
      expect(fade(name, true)).toEqual(INSTANT);
      expect(fade(name, false)).toBe(FADES[name]);
    }
  });

  it("opens and folds Disclosure synchronously without lingering animation clipping under reduced motion", () => {
    render(
      <MotionConfig reducedMotion="always">
        <Disclosure title="Advanced targets">
          <p>Protein floor controls</p>
        </Disclosure>
      </MotionConfig>,
    );

    const toggle = screen.getByRole("button", { name: "Advanced targets" });
    const panelId = toggle.getAttribute("aria-controls")!;
    const panel = document.getElementById(panelId)!;

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);

    // Open under reduced motion: immediately settles (not hidden, no overflow-clip)
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(panel.classList.contains("overflow-clip")).toBe(false);

    // Close under reduced motion: immediately folds (hidden synchronously without waiting on spring)
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
  });

  it("mounts and unmounts DisclosurePanel cleanly when keepMounted=false under reduced motion", () => {
    const { rerender } = render(
      <MotionConfig reducedMotion="always">
        <DisclosurePanel id="panel-presence" open={false} keepMounted={false}>
          <span>Panel content</span>
        </DisclosurePanel>
      </MotionConfig>,
    );
    expect(screen.queryByText("Panel content")).toBeNull();

    rerender(
      <MotionConfig reducedMotion="always">
        <DisclosurePanel id="panel-presence" open keepMounted={false}>
          <span>Panel content</span>
        </DisclosurePanel>
      </MotionConfig>,
    );
    expect(screen.getByText("Panel content")).toBeTruthy();
  });

  it("jumps AutoHeight immediately without entering travelling state under reduced motion", () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    class StubResizeObserver {
      constructor(cb: ResizeObserverCallback) { resizeCallback = cb; }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", StubResizeObserver);

    const { container } = render(
      <MotionConfig reducedMotion="always">
        <AutoHeight><div>Content</div></AutoHeight>
      </MotionConfig>,
    );

    const outer = container.firstElementChild as HTMLElement;
    const inner = outer.firstElementChild as HTMLElement;
    Object.defineProperty(inner, "offsetHeight", { value: 240, configurable: true });

    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });

    expect(outer.getAttribute("data-travelling")).toBeNull();
    expect(outer.style.overflow).toBe("visible");
  });

  it("renders MealPanel cleanly under reduced motion without throwing or keeping non-zero spring rotation", () => {
    const { container } = render(
      <MotionConfig reducedMotion="user">
        <MealPanel
          compact
          node={{
            type: "meal",
            view: "plate",
            name: "Salmon rice bowl",
            eyebrow: "Dinner · 18:30",
            kcal: 620,
            protein: 42,
            carbs: 70,
            fat: 18,
            items: ["150 g salmon", "100 g rice"],
          }}
        />
      </MotionConfig>,
    );

    expect(screen.getByRole("heading", { name: "Salmon rice bowl" })).toBeTruthy();
    const disc = container.querySelector<HTMLElement>(".meal-disc");
    expect(disc).not.toBeNull();
    expect(disc?.style.transform ?? "").not.toContain("-10deg");
  });

  it("guards CSS and animated SVG wordmarks behind prefers-reduced-motion media queries", () => {
    const kitCss = readFileSync(join(ROOT, "app/jados-kit.css"), "utf8");
    const dockCss = readFileSync(join(ROOT, "components/TabBar.module.css"), "utf8");
    expect(kitCss).toContain("@media(prefers-reduced-motion:reduce)");
    expect(kitCss).toContain("animation:none!important;transition:none!important");
    expect(dockCss).toContain("@media (prefers-reduced-motion: reduce)");

    for (const mark of ["pounce.svg", "press.svg", "breakaway.svg"]) {
      const svg = readFileSync(join(ROOT, "public/dash", mark), "utf8");
      expect(svg).toContain("prefers-reduced-motion:no-preference");
    }
  });
});
