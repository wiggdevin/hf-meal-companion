// @vitest-environment jsdom
/**
 * Every tab says its whole name at every width (lead's replay, 2026-12-13: "Commu…" at 390 px).
 *
 * jsdom has no text layout, so the label widths are measured outside it and written down here: the
 * advance of each word at 12 px, shaped (HarfBuzz, kerning included) from the font files the app
 * ships, at the two weights a label has (500, and 600 on the lit tab). The widest of the two is kept.
 * Space Grotesk is look A's text face, Schibsted Grotesk looks B and C's, Inter the base face.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TabBar, { tabBarLayout } from "@/components/TabBar";
import { BUBBLE, COMPACT_SPLIT, SPLIT } from "@/components/dock/dock-motion";
import { TABS, tabSlots } from "@/components/dock/TabCapsule";

vi.mock("next/navigation", () => ({
  usePathname: () => "/community",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/CapabilitiesProvider", () => ({
  useCapabilities: () => ({ coach: true, scan: true, captureMethods: ["photo"] }),
}));

const LABEL_PX: Record<string, Record<string, number>> = {
  "Schibsted Grotesk": { Today: 35.16, Shop: 29.5, Train: 29.18, Community: 66.33 },
  "Space Grotesk": { Today: 35.1, Shop: 29.76, Train: 28.19, Community: 66.25 },
  Inter: { Today: 35.53, Shop: 29.95, Train: 29.27, Community: 67.14 },
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** The dock as drawn at a viewport: 16 px gutters each side, 416 px at most. */
function dockAt(viewport: number) {
  const row = Math.min(viewport - 32, 416);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: row, height: 64 } as DOMRect);
  render(<TabBar />);
  const width = (element: HTMLElement) => Number.parseFloat(element.style.width);
  return {
    capsule: row - (tabBarLayout(viewport, TABS.length).compact ? COMPACT_SPLIT : SPLIT) - BUBBLE,
    tabs: TABS.map((tab) => {
      const link = screen.getByRole("link", { name: tab.label });
      const padding = link.className.split(" ").includes("px-1") ? 8 : 0;
      return { label: tab.label, target: width(link.parentElement!), text: width(link.parentElement!) - padding };
    }),
  };
}

describe("the dock labels every tab at every width", () => {
  it.each([320, 344, 359, 360, 375, 390, 430, 768])("shows all four names in full at %i px, on 44 px targets", (viewport) => {
    const { capsule, tabs } = dockAt(viewport);
    for (const { label, target, text } of tabs) {
      expect(target, label).toBeGreaterThanOrEqual(44);
      for (const [face, widths] of Object.entries(LABEL_PX)) expect(text, `${label} in ${face}`).toBeGreaterThan(widths[label] + 1);
    }
    expect(tabs.reduce((sum, tab) => sum + tab.target, 0)).toBeLessThanOrEqual(capsule - 12 + 0.01);
  });

  it("reflows the slots and reserves Chat in the resize callback, without waiting for springs", () => {
    const observers = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private notify: () => void) {}
      observe() { observers.add(this.notify); }
      disconnect() { observers.delete(this.notify); }
      unobserve() {}
    });
    let row = 416;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width: row, height: 64 } as DOMRect));
    render(<TabBar />);
    const capsule = document.querySelector<HTMLElement>("[data-dock-capsule]")!;
    const chat = document.querySelector<HTMLElement>("[data-dock-assistant]")!;
    for (const viewport of [320, 390, 360, 359, 320]) {
      row = viewport - 32;
      act(() => { observers.forEach((notify) => notify()); });
      expect(capsule.style.flexGrow).toBe("1");
      expect(chat.style.flexGrow).toBe("0");
      expect(chat.style.flexBasis).toBe("64px");
      const end = row - BUBBLE - (viewport < 360 ? COMPACT_SPLIT : SPLIT);
      let right = 0;
      for (const { label } of TABS) {
        const slot = screen.getByRole("link", { name: label }).parentElement!;
        const x = Number.parseFloat(slot.style.left);
        expect(x + 0.01).toBeGreaterThanOrEqual(right);
        expect(Number.parseFloat(slot.style.width)).toBeGreaterThanOrEqual(44);
        right = x + Number.parseFloat(slot.style.width);
      }
      expect(right).toBeCloseTo(end - 6);
    }
  });

  it("marks the current one and never shortens its name to fit", () => {
    dockAt(320);
    expect(TABS.map((tab) => tab.label)).toEqual(["Today", "Shop", "Train", "Community"]);
    expect(screen.getAllByRole("link", { current: "page" }).map((link) => link.textContent)).toEqual(["Community"]);
  });

  it("shares the width equally when every name fits its share, and never takes a 44 px target", () => {
    expect(new Set(tabSlots(400, [80, 80, undefined, undefined]).map((slot) => slot.w)).size).toBe(1);
    expect(tabSlots(6 * 2 + 44 * 3 + 50, [undefined, undefined, undefined, 80], 0).map((slot) => slot.w)).toEqual([44, 44, 44, 50]);
  });

  it("tightens spacing, not labels, below 360 px", () => {
    expect(tabBarLayout(320, 4).compact).toBe(true);
    expect(tabBarLayout(390, 4).compact).toBe(false);
  });
});
