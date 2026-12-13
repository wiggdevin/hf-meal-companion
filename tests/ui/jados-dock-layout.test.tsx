// @vitest-environment jsdom
/**
 * Dock geometry at 320 / 390 CSS px, obstruction guards, route-matrix completeness, the fixed shell
 * defects (JB-001, JB-002, JB-006, the in-page half of JB-007) and the `it.fails` reproduction that
 * is left (JB-004).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import TabBar, { COMPACT_BELOW_PX, tabBarLayout } from "@/components/TabBar";
import { TABS, tabSlots } from "@/components/dock/TabCapsule";
import { BUBBLE, DOCK_BOTTOM_OFFSET, PAD, SPLIT, TAB_GAP } from "@/components/dock/dock-motion";
import AskDash from "@/components/jados/AskDash";
import CommunityTop from "@/components/jados/CommunityTop";
import Today from "@/components/jados/Today";
import { clearCoachDockText } from "@/components/coach/use-dock-submit";
import type { ChatScope } from "@/components/dock/chat-scope";
import LogNowButton from "@/components/today/LogNowButton";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { ResolvedDay, Store } from "@/lib/types";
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
// what it is about.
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

const DAY: ResolvedDay = {
  date: "2026-12-12",
  dayType: "training-10",
  isFloorDay: false,
  targets: { kcal: 2200, protein: 160, carbs: 240, fat: 65 },
  consumed: { kcal: 1440, protein: 98, carbs: 172, fat: 40 },
  slots: [
    {
      slot: "meal-1",
      time: "18:30",
      label: "Dinner",
      meal: {
        id: "meal-salmon",
        name: "Salmon rice bowl",
        slot: "meal-1",
        components: [],
        macros: { kcal: 620, protein: 42, carbs: 70, fat: 18 },
        prepMinutes: 20,
        tags: [],
      },
      components: [],
      macros: { kcal: 620, protein: 42, carbs: 70, fat: 18 },
      eaten: false,
    },
  ],
  extras: [],
  waterCups: 5,
};

const STORE = { days: {}, foods: [], settings: {} } as unknown as Store;
const LIVE = { accepted: null, recipeAccessEnabled: false, ruleReviewReady: true };
const HEALTH = {
  localDate: "2026-12-12",
  row: null,
  days: [],
  estimate: null,
  loading: false,
  offline: false,
  fetchedAt: null,
  stale: false,
};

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
      const capsuleWidth = rowWidth - SPLIT - BUBBLE;
      const gap = layout.compact ? TAB_GAP / 2 : TAB_GAP;
      const slots = tabSlots(capsuleWidth, TABS.length, gap);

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

  it.fails("JB-004: Today above-the-fold surface stays within 1 primary action + 1 Dash entry + at most 2 secondary actions", () => {
    const { container } = render(
      <CapabilitiesProvider value={{ coach: true, scan: true, captureMethods: ["photo"] }}>
        <Today
          day={DAY}
          store={STORE}
          live={LIVE}
          today="2026-12-12"
          minutes={1080}
          health={HEALTH}
          bodyEnabled={false}
          water={{ cups: 5, goal: 8, unit: "cups", goalMode: "auto" }}
          logButton={<LogNowButton onOpen={vi.fn()} />}
          onScan={vi.fn()}
          onEntry={vi.fn()}
          onDate={vi.fn()}
          onWater={vi.fn()}
        />
      </CapabilitiesProvider>,
    );

    const scrollArea = container.querySelector<HTMLElement>(".todayScroll")!;
    const controls = [
      ...within(scrollArea).queryAllByRole("button"),
      ...within(scrollArea).queryAllByRole("link"),
    ];
    // Master plan §What changes for a member: 1 primary + 1 Dash + <=2 secondary (<=4 controls above fold)
    expect(controls.length).toBeLessThanOrEqual(4);
  });

  it("JB-006: Primary dock exposes the four approved JQ1 destinations (Today, Shop, Train, Community)", () => {
    expect(TABS.map((tab) => tab.label)).toEqual(["Today", "Shop", "Train", "Community"]);
  });
});
