// @vitest-environment jsdom
/**
 * Dock geometry at 320 / 390 CSS px, obstruction guards, route-matrix completeness, the fixed shell
 * defects (JB-001, JB-002, JB-006, the in-page half of JB-007). Today's density (JB-004, JB-005) is in
 * jados-today-density.test.tsx.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import TabBar, { COMPACT_BELOW_PX, tabBarLayout } from "@/components/TabBar";
import { TABS, tabSlots } from "@/components/dock/TabCapsule";
import { BUBBLE, COMPACT_SPLIT, COMPACT_TAB_GAP, DOCK_BOTTOM_OFFSET, PAD, SPLIT, TAB_GAP } from "@/components/dock/dock-motion";
import AskDash from "@/components/jados/AskDash";
import CommunityTop from "@/components/jados/CommunityTop";
import { clearCoachDockText } from "@/components/coach/use-dock-submit";
import type { ChatScope } from "@/components/dock/chat-scope";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { bottomClearance, installAppStyles } from "@/tests/helpers/app-styles";

const nav = vi.hoisted(() => ({ path: "/", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
}));

/** Whether the last link tap was answered in the page (`onNavigate` prevented the navigation). */
let askedInPage: boolean | null = null;
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string } & Record<string, unknown>) => {
    const { prefetch: _p, onNavigate, ...dom } = rest;
    return <a href={href} {...dom} onClick={(event) => {
      event.preventDefault();
      if (typeof onNavigate !== "function") return;
      askedInPage = false;
      onNavigate({ preventDefault: () => { askedInPage = true; } });
    }}>{children}</a>;
  },
}));

// The conversation inside the overlay talks to the server; what matters here is that it opened, and
// what it is about. The real overlay is in components/dock/ChatOverlay.test.tsx: which subject an
// unsent question keeps across pages and days, and where focus goes when the chat closes.
vi.mock("@/components/dock/ChatOverlay", async () => {
  const { scopeLabel } = await import("@/components/dock/chat-scope");
  return { default: ({ scope }: { scope: ChatScope }) => <div role="dialog" aria-label="Chat">{scopeLabel(scope)}</div> };
});

vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true,
  startListening: () => ({ stop: vi.fn(), abort: vi.fn() }),
}));

const ROOT = process.cwd();

function collectPages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return collectPages(full);
    return entry.name === "page.tsx" ? [relative(ROOT, full)] : [];
  });
}

beforeEach(() => {
  unbindAccount();
  markAccountReady(bindAccount("22222222-aaaa-4000-8111-123456789012"));
});

afterEach(() => {
  cleanup();
  unbindAccount();
  localStorage.clear();
  vi.restoreAllMocks();
  nav.path = "/";
  clearCoachDockText();
});

describe("dock layout and clearance at 320 px and 390 px", () => {
  it("computes non-overlapping >= 44 px tab slots at both 320 px and 390 px viewports", () => {
    for (const viewportWidth of [320, 390]) {
      const layout = tabBarLayout(viewportWidth, TABS.length);
      expect(layout.compact).toBe(viewportWidth < COMPACT_BELOW_PX);

      // TabBar uses inset-x-4 (16 px gutters each side), then splits capsule and 64 px bubble.
      const rowWidth = viewportWidth - 32;
      const capsuleWidth = rowWidth - (layout.compact ? COMPACT_SPLIT : SPLIT) - BUBBLE;
      const gap = layout.compact ? COMPACT_TAB_GAP : TAB_GAP;
      const slots = tabSlots(capsuleWidth, TABS.map((tab) => tab.room), gap);

      expect(slots).toHaveLength(4);
      for (let i = 0; i < slots.length; i += 1) {
        expect(slots[i].w).toBeGreaterThanOrEqual(44);
        expect(slots[i].x).toBeGreaterThanOrEqual(PAD);
        expect(slots[i].x + slots[i].w).toBeLessThanOrEqual(capsuleWidth - PAD + 0.01);
        if (i > 0) {
          expect(slots[i].x).toBeGreaterThanOrEqual(slots[i - 1].x + slots[i - 1].w);
        }
      }
    }
  });

  it("reserves body bottom padding larger than the fixed dock height + bottom offset", () => {
    const globalsCss = readFileSync(join(ROOT, "app/globals.css"), "utf8");
    const match = globalsCss.match(/body\s*\{[\s\S]*?padding-bottom:\s*calc\((\d+)px \+ var\(--safe-bottom\)\)/);
    expect(match).not.toBeNull();
    const clearancePx = Number(match![1]);
    const dockFootprintPx = BUBBLE + DOCK_BOTTOM_OFFSET;
    expect(clearancePx).toBeGreaterThanOrEqual(dockFootprintPx + 40);

    const { container } = render(
      <CapabilitiesProvider value={{ coach: true, scan: true, captureMethods: ["photo"] }}>
        <TabBar />
      </CapabilitiesProvider>,
    );
    const nav = container.querySelector<HTMLElement>("nav.morphing-dock")!;
    expect(nav.style.bottom).toBe(`calc(var(--safe-bottom) + ${DOCK_BOTTOM_OFFSET}px)`);
  });

  it("keeps docs/audit/jados-ui/route-state-matrix.json in 1:1 sync with every app/**/page.tsx", () => {
    const diskPages = collectPages(join(ROOT, "app")).sort();
    const matrix = JSON.parse(
      readFileSync(join(ROOT, "docs/audit/jados-ui/route-state-matrix.json"), "utf8"),
    ) as { counts: { routes: number }; entries: { category: string; path: string }[] };

    const matrixPages = matrix.entries
      .filter((entry) => entry.category === "route")
      .map((entry) => entry.path)
      .sort();

    expect(matrix.counts.routes).toBe(diskPages.length);
    expect(matrixPages).toEqual(diskPages);
  });
});

describe("JADOS reproduced dock & navigation defects", () => {
  const CAPABILITIES = { coach: true, scan: true, captureMethods: ["photo" as const] };
  const community = (extra: Partial<Parameters<typeof CommunityTop>[0]> = {}) => (
    <CommunityTop posts={[]} me={null} profile={vi.fn()} create={vi.fn()} following={vi.fn()}
      discover={vi.fn()} saved={false} showSaved={vi.fn()} {...extra} />
  );

  it("JB-001: Community shows the global dock, with Dash, and no second dock of its own", () => {
    nav.path = "/community";
    const removeStyles = installAppStyles();
    const create = vi.fn();
    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <main>{community({ create })}</main>
        <TabBar />
      </CapabilitiesProvider>,
    );
    const dock = screen.getByRole("navigation", { name: "Primary" });
    expect(getComputedStyle(dock).display).not.toBe("none");
    expect(getComputedStyle(dock).visibility).not.toBe("hidden");
    expect(within(dock).getByRole("link", { name: "Community" }).getAttribute("aria-current")).toBe("page");
    expect(within(dock).getByRole("button", { name: /Ask JADOS/i })).toBeTruthy();

    // The feed's own controls are a row in the page, not a bar over it.
    const row = screen.getByRole("navigation", { name: "Community controls" });
    expect(getComputedStyle(row).position).not.toBe("fixed");
    expect(within(row).queryByRole("link", { name: /today/i })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Create a post" }));
    expect(create).toHaveBeenCalledTimes(1);
    removeStyles();
  });

  it("JB-002: Today and Community keep their last content clear of the dock", () => {
    const removeStyles = installAppStyles();
    const dockFootprintPx = BUBBLE + DOCK_BOTTOM_OFFSET;
    const { container, rerender } = render(<main><div className="today-surface" /></main>);
    expect(bottomClearance(container.querySelector("main")!)).toBeGreaterThanOrEqual(dockFootprintPx + 40);
    rerender(<main>{community()}</main>);
    expect(bottomClearance(container.querySelector("main")!)).toBeGreaterThanOrEqual(dockFootprintPx + 40);
    removeStyles();
  });

  it("JB-007: Send to Dash opens the chat over the page the question is about", () => {
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
    nav.path = "/community";
    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <AskDash title="Rice bowl" context="620 kcal" flow="swap" />
        <TabBar />
      </CapabilitiesProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask Dash" }));
    askedInPage = null;
    act(() => { fireEvent.click(screen.getByRole("link", { name: /Send to Dash/ })); });
    expect(askedInPage).toBe(true);
    expect(document.querySelector("dialog.pass-sheet")!.hasAttribute("open")).toBe(false);
    expect(document.querySelector("nav.morphing-dock")!.hasAttribute("data-composing")).toBe(true);
    expect(screen.getByRole("dialog", { name: "Chat" }).textContent).toBe("Whole app");
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("JB-007: with no dock on the page, Send to Dash still opens the chat page", () => {
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
    render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <AskDash title="Rice bowl" context="620 kcal" flow="swap" />
      </CapabilitiesProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask Dash" }));
    askedInPage = null;
    fireEvent.click(screen.getByRole("link", { name: /Send to Dash/ }));
    expect(askedInPage).toBe(false);
  });

  it("JB-006: Primary dock exposes the four approved JQ1 destinations (Today, Shop, Train, Community)", () => {
    expect(TABS.map((tab) => tab.label)).toEqual(["Today", "Shop", "Train", "Community"]);
  });
});
