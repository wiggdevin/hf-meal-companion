// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TabBar, { isTypingField, tabBarLayout } from "@/components/TabBar";
import { BUBBLE, COMPACT_SPLIT, SPLIT } from "@/components/dock/dock-motion";
import { TABS, tabSlots } from "@/components/dock/TabCapsule";

const state = vi.hoisted(() => ({ path: "/community" }));
vi.mock("next/navigation", () => ({ usePathname: () => state.path }));
const btn = (name: string) => screen.getByRole("button", { name });
const mount = (path: string) => { state.path = path; return render(<TabBar />); };
const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
afterEach(() => { cleanup(); delete document.body.dataset.typing; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const LABEL_PX: Record<string, Record<string, number>> = {
  "Schibsted Grotesk": { Today: 35.16, Shop: 29.5, Train: 29.18, Community: 66.33 },
  "Space Grotesk": { Today: 35.1, Shop: 29.76, Train: 28.19, Community: 66.25 },
  Inter: { Today: 35.53, Shop: 29.95, Train: 29.27, Community: 67.14 },
};

describe("tab label widths and typing step-aside", () => {
  function dockAt(viewport: number) {
    const row = Math.min(viewport - 32, 416);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: row, height: 64 } as DOMRect);
    mount("/community");
    const capsule = row - (tabBarLayout(viewport, TABS.length).compact ? COMPACT_SPLIT : SPLIT) - BUBBLE;
    return { capsule, tabs: TABS.map((t) => {
      const link = screen.getByRole("link", { name: t.label });
      const target = Number.parseFloat(link.parentElement!.style.width);
      return { label: t.label, target, text: target - (link.className.split(" ").includes("px-1") ? 8 : 0) };
    }) };
  }

  it.each([320, 344, 359, 360, 375, 390, 430, 768])("shows all four names at %i px on >=44 px targets", (vp) => {
    const { capsule, tabs } = dockAt(vp);
    for (const { label, target, text } of tabs) {
      expect(target, label).toBeGreaterThanOrEqual(44);
      for (const [face, widths] of Object.entries(LABEL_PX)) expect(text, `${label} in ${face}`).toBeGreaterThan(widths[label] + 1);
    }
    expect(tabs.reduce((sum, t) => sum + t.target, 0)).toBeLessThanOrEqual(capsule - 12 + 0.01);
  });

  it("reflows slots on resize, marks current tab, keeps equal shares, and compacts below 360 px", () => {
    const observers = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private notify: () => void) {}
      observe() { observers.add(this.notify); }
      disconnect() { observers.delete(this.notify); }
      unobserve() {}
    });
    let row = 416;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width: row, height: 64 } as DOMRect));
    mount("/community");
    expect(document.querySelector("[data-dock-capsule]")!.className).toContain("min-w-0 flex-1");
    expect(document.querySelector("[data-dock-assistant]")!.className).toContain("size-16 shrink-0");
    for (const vp of [320, 390, 360, 359, 320]) {
      row = vp - 32;
      act(() => observers.forEach((n) => n()));
      let right = 0;
      for (const { label } of TABS) {
        const slot = screen.getByRole("link", { name: label }).parentElement!;
        const [x, w] = [Number.parseFloat(slot.style.left), Number.parseFloat(slot.style.width)];
        expect(x + 0.01).toBeGreaterThanOrEqual(right);
        expect(w).toBeGreaterThanOrEqual(44);
        right = x + w;
      }
      expect(right).toBeCloseTo(row - BUBBLE - (vp < 360 ? COMPACT_SPLIT : SPLIT) - 6);
    }
    expect(TABS.map((t) => t.label)).toEqual(["Today", "Shop", "Train", "Community"]);
    expect(screen.getAllByRole("link", { current: "page" }).map((l) => l.textContent)).toEqual(["Community"]);
    expect(new Set(tabSlots(400, [80, 80, undefined, undefined]).map((s) => s.w)).size).toBe(1);
    expect(tabSlots(6 * 2 + 44 * 3 + 50, [undefined, undefined, undefined, 80], 0).map((s) => s.w)).toEqual([44, 44, 44, 50]);
    expect([tabBarLayout(320, 4).compact, tabBarLayout(390, 4).compact]).toEqual([true, false]);
  });

  it("steps aside for page fields (waiting for mouseUp), and checks input types", async () => {
    state.path = "/";
    render(<><input aria-label="Weight" /><button type="button">Complete set 2</button><TabBar /></>);
    const button = btn("Complete set 2");
    act(() => screen.getByLabelText("Weight").focus());
    expect(document.body.dataset.typing).toBe("field");
    await act(async () => {
      fireEvent.pointerDown(button); fireEvent.pointerUp(button); fireEvent.mouseDown(button);
      button.focus(); await frame(); await frame();
    });
    expect(document.body.dataset.typing).toBe("field");
    await act(async () => { fireEvent.mouseUp(button); await frame(); });
    expect(document.body.dataset.typing).toBeUndefined();
    const box = document.createElement("input"); box.type = "checkbox";
    expect([isTypingField(document.createElement("input")), isTypingField(box),
      isTypingField(document.createElement("textarea")), isTypingField(document.createElement("button"))])
      .toEqual([true, false, true, false]);
  });
});
