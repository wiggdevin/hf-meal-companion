// @vitest-environment jsdom
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { ReactNode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import TabBar, { COMPACT_BELOW_PX, tabBarLayout } from "@/components/TabBar";
import { TABS, tabSlots } from "@/components/dock/TabCapsule";
import { BUBBLE, COMPACT_SPLIT, COMPACT_TAB_GAP, DOCK_BOTTOM_OFFSET, PAD, SPLIT, TAB_GAP } from "@/components/dock/dock-motion";
import AskDash from "@/components/jados/AskDash";
import CommunityTop from "@/components/jados/CommunityTop";
import { MealPanel } from "@/components/jados/MealPanel";
import PrivacyNotice from "@/components/privacy/PrivacyNotice";
import AutoHeight from "@/components/ui/AutoHeight";
import Disclosure, { DisclosurePanel } from "@/components/ui/Disclosure";
import { clearCoachDockText } from "@/components/coach/use-dock-submit";
import type { ChatScope } from "@/components/dock/chat-scope";
import { FADES, INSTANT, SPRINGS, fade, spring, type SpringName } from "@/lib/design/motion";
import { bottomClearance, px } from "@/tests/helpers/app-styles";
import {
  ROOT, assertMinTarget, cssBlock, expectAttrs, expectClasses, expectContains,
  expectMatches, hasRole, readRepo, renderCaps, setupAccount, stubDialog, tap, teardownUi, withAppStyles, withCaps,
} from "./_harness";
import { linkNav, mockNav } from "./_mocks";

vi.mock("next/navigation", async () => (await import("./_mocks")).mockNavigation());
vi.mock("next/link", async () => ({ default: (await import("./_mocks")).MockLink }));
vi.mock("@/lib/coach/speech-api", async () => (await import("./_mocks")).mockSpeechApi());
vi.mock("@/components/dock/ChatOverlay", async () => {
  const { scopeLabel } = await import("@/components/dock/chat-scope");
  return { default: ({ scope }: { scope: ChatScope }) => <div role="dialog" aria-label="Chat">{scopeLabel(scope)}</div> };
});
const collectPages = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const full = join(dir, e.name);
  return e.isDirectory() ? collectPages(full) : e.name === "page.tsx" ? [relative(ROOT, full)] : [];
});
const community = (extra: Partial<Parameters<typeof CommunityTop>[0]> = {}) => (
  <CommunityTop posts={[]} me={null} profile={vi.fn()} create={vi.fn()} following={vi.fn()}
    discover={vi.fn()} saved={false} showSaved={vi.fn()} {...extra} />
);
const contrastRatio = (a: string, b: string) => {
  const lum = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16);
    const [r, g, bl] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
      .map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [la, lb] = [lum(a), lum(b)]; return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const prevMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
// Install before motion/react initializes its reduced-motion listener.
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", { writable: true, configurable: true, value: (media: string) => ({
    matches: media.includes("prefers-reduced-motion"), media, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }) });
});
afterAll(() => { if (prevMatchMedia) Object.defineProperty(window, "matchMedia", prevMatchMedia); });
beforeEach(() => setupAccount("22222222-aaaa-4000-8111-123456789012"));
afterEach(() => {
  clearCoachDockText(); delete document.documentElement.dataset.look; delete document.documentElement.dataset.ground; teardownUi();
});

describe("dock layout, route-matrix sync, and navigation defects", () => {
  it("computes non-overlapping >= 44 px tab slots at 320 px and 390 px", () => {
    for (const vw of [320, 390]) {
      const layout = tabBarLayout(vw, TABS.length);
      expect(layout.compact).toBe(vw < COMPACT_BELOW_PX);
      const capsuleW = vw - 32 - (layout.compact ? COMPACT_SPLIT : SPLIT) - BUBBLE;
      const slots = tabSlots(capsuleW, TABS.map((t) => t.room), layout.compact ? COMPACT_TAB_GAP : TAB_GAP);
      expect(slots).toHaveLength(4);
      slots.forEach((slot, i) => {
        expect(slot.w).toBeGreaterThanOrEqual(44); expect(slot.x).toBeGreaterThanOrEqual(PAD);
        expect(slot.x + slot.w).toBeLessThanOrEqual(capsuleW - PAD + 0.01);
        if (i > 0) expect(slot.x).toBeGreaterThanOrEqual(slots[i - 1].x + slots[i - 1].w);
      });
    }
  });
  it("reserves body bottom padding larger than dock footprint and syncs route-state-matrix.json", () => {
    const match = readRepo("app/globals.css").match(/body\s*\{[\s\S]*?padding-bottom:\s*calc\((\d+)px \+ var\(--safe-bottom\)\)/);
    expect(Number(match?.[1])).toBeGreaterThanOrEqual(BUBBLE + DOCK_BOTTOM_OFFSET + 40);
    const { container } = renderCaps(<TabBar />);
    expect(container.querySelector<HTMLElement>("nav.morphing-dock")!.style.bottom)
      .toBe(`calc(var(--safe-bottom) + ${DOCK_BOTTOM_OFFSET}px)`);
    const disk = collectPages(join(ROOT, "app")).sort();
    const matrix = JSON.parse(readRepo("docs/audit/jados-ui/route-state-matrix.json")) as {
      counts: { routes: number }; entries: { category: string; path: string }[];
    };
    expect(matrix.counts.routes).toBe(disk.length);
    expect(matrix.entries.filter((e) => e.category === "route").map((e) => e.path).sort()).toEqual(disk);
  });
  it("JB-001: Community shows the global dock, with Dash, and no second dock of its own", () => {
    mockNav.path = "/community";
    withAppStyles(() => {
      const create = vi.fn(); renderCaps(<><main>{community({ create })}</main><TabBar /></>);
      const dock = screen.getByRole("navigation", { name: "Primary" });
      expect(getComputedStyle(dock).display).not.toBe("none");
      expect(getComputedStyle(dock).visibility).not.toBe("hidden");
      expectAttrs(within(dock).getByRole("link", { name: "Community" }), { "aria-current": "page" });
      expect(within(dock).getByRole("button", { name: /Ask JADOS/i })).toBeTruthy();
      const row = screen.getByRole("navigation", { name: "Community controls" });
      expect(getComputedStyle(row).position).not.toBe("fixed");
      expect(within(row).queryByRole("link", { name: /today/i })).toBeNull();
      fireEvent.click(within(row).getByRole("button", { name: "Create a post" }));
      expect(create).toHaveBeenCalledTimes(1);
    });
  });
  it("JB-002 & JB-006: dock clearance >= footprint+40 on route shells, and JQ1 tabs match", () => {
    expect(TABS.map((tab) => tab.label)).toEqual(["Today", "Shop", "Train", "Community"]);
    withAppStyles(() => {
      const min = BUBBLE + DOCK_BOTTOM_OFFSET + 40;
      for (const [name, node] of [
        ["Today", <main key="t"><div className="today-surface" /></main>],
        ["Community (member)", <main key="c">{community()}</main>],
        ["Community (opt-in) / secondary", <main key="s" className="page-safe-top" />],
      ] as [string, ReactNode][]) {
        const { container, unmount } = render(node);
        expect(bottomClearance(container.querySelector("main")!), name).toBeGreaterThanOrEqual(min); unmount();
      }
    });
  });
  it("JB-007: Send to Dash opens chat over the page with a dock, or navigates without one", () => {
    stubDialog("silent"); mockNav.path = "/community";
    const ask = <AskDash title="Rice bowl" context="620 kcal" flow="swap" />;
    const { unmount } = renderCaps(<>{ask}<TabBar /></>);
    tap("Ask Dash"); linkNav.askedInPage = null;
    act(() => { fireEvent.click(screen.getByRole("link", { name: /Send to Dash/ })); });
    expect(linkNav.askedInPage).toBe(true);
    expect(document.querySelector("dialog.pass-sheet")!.hasAttribute("open")).toBe(false);
    expect(document.querySelector("nav.morphing-dock")!.hasAttribute("data-composing")).toBe(true);
    expect(screen.getByRole("dialog", { name: "Chat" }).textContent).toBe("Whole app");
    expect(mockNav.push).not.toHaveBeenCalled();
    unmount(); clearCoachDockText();
    renderCaps(ask); tap("Ask Dash"); linkNav.askedInPage = null;
    fireEvent.click(screen.getByRole("link", { name: /Send to Dash/ }));
    expect(linkNav.askedInPage).toBe(false);
  });
});

describe("safe areas, dock suppression, visual tokens (JB-013/JB-015), and narrow viewports", () => {
  it("declares top safe-area scrim, route overrides, Sign-in/Shop spacing, and .page-safe-top rhythm", () => {
    const globals = readRepo("app/globals.css");
    expectMatches(cssBlock(globals, /body::before\s*\{([^}]*)\}/), [
      /position:\s*fixed;/, /height:\s*var\(--safe-top\);/, /pointer-events:\s*none;/, /var\(--color-paper\)/,
    ]);
    expect(cssBlock(globals, /\.page-safe-top\s*\{([^}]*)\}/))
      .toMatch(/padding-top:\s*max\(16px,\s*calc\(var\(--safe-top\) \+ 12px\)\);/);
    const cssRules: [string, RegExp[]][] = [
      ["app/jados.css", [
        /\.sign-in-stage\s*\{[^}]*padding-top:\s*max\(24px,\s*calc\(var\(--safe-top\) \+ 16px\)\)/,
        /body:has\(\.today-surface\)::before\s*\{[^}]*#070708/,
        /body:has\(\.community-top\)::before\s*\{[^}]*var\(--dash-paper\)/,
        /body:has\(\.live-coach\)::before\s*\{[^}]*#000000/,
        /body:has\(\.first-run\)::before\s*\{[^}]*display:\s*none/,
        /html\[data-ground="white"\]\s*#day-controls summary\s*\{[^}]*background:\s*var\(--color-surface\)/,
        /\.pass-sheet \.sheet\s*\{[^}]*border-radius:\s*28px 28px 0 0/,
        /\.training-calendar \.kit,\.training-setup \.kit\s*\{[^}]*padding:\s*16px;border-radius:\s*24px/,
        /\.training-calendar \.kit details\[open\]>summary\s*\{[^}]*margin-bottom:\s*12px/,
        /\.training-calendar \.kit \.options\s*\{[^}]*flex-wrap:\s*wrap;gap:\s*8px/,
        /#feed-filters \[role=group\]\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*border-radius:\s*9999px/,
      ]],
      ["app/globals.css", [
        new RegExp("@layer components\\s*\\{[\\s\\S]*?\\.pill-in\\[role=\"group\"\\]"
          + ":not\\(\\.grid\\):not\\(\\[class\\*=\"gestureChips\"\\]\\)\\s*\\{[^}]*flex-wrap:\\s*wrap;"),
      ]],
      ["app/jados-surfaces.css", [/\.jados-trip>div\s*\{[^}]*padding-block:\s*max\(16px,\s*calc\(var\(--safe-top\) \+ 12px\)\)/]],
      ["app/jados-ios.css", [/html\[data-ios\]\s*body:has\(\.sign-in-stage \.splash\)::before\s*\{[^}]*display:\s*none/]],
    ];
    for (const [file, patterns] of cssRules) expectMatches(readRepo(file), patterns);
    const std = ["page-safe-top", "gap-4", "px-4"];
    for (const [file, tokens] of [
      ...["app/shop/page.tsx", "app/train/TrainView.tsx", "app/foods/page.tsx",
        "app/settings/page.tsx", "app/week/page.tsx", "components/privacy/PrivacyNotice.tsx"].map((f) => [f, std] as const),
      ["app/coach/CoachScreen.tsx", ["page-safe-top"]], ["app/page.tsx", ["gap-4 px-4"]],
    ] as [string, string[]][]) expectContains(readRepo(file), tokens, file);
  });
  it("suppresses .morphing-dock for .pass-sheet[open], .dash-dialog[open], and .jados-trip", () => {
    withAppStyles(() => {
      const wrap = (overlay: ReactNode) => withCaps(<>{overlay}<TabBar /></>);
      const { container, rerender } = render(wrap(<dialog className="pass-sheet" open />));
      const dock = container.querySelector<HTMLElement>("nav.morphing-dock")!;
      for (const overlay of [
        <dialog key="p" className="pass-sheet" open />, <dialog key="d" className="dash-dialog" open />,
        <div key="t" className="jados-trip" />,
      ]) {
        rerender(wrap(overlay));
        expect([getComputedStyle(dock).visibility, getComputedStyle(dock).pointerEvents]).toEqual(["hidden", "none"]);
        expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
      }
      rerender(wrap(<dialog className="pass-sheet" />));
      expect(getComputedStyle(dock).visibility).not.toBe("hidden");
      expect(screen.getByRole("navigation", { name: "Primary" })).toBe(dock);
    });
  });
  it("preserves card contrast hierarchy, dark-ink --hairline-card on black ground, and Harvest sheet tokens", () => {
    const look = cssBlock(readRepo("app/jados.css"), /html\[data-look\]\s*\{([^}]*)\}/);
    const hex = (n: string) => new RegExp(`--${n}:\\s*linear-gradient\\((#[0-9a-f]{6}),`, "i").exec(look)?.[1] ?? "";
    expect(hex("grad-card")).not.toBe(""); expect(hex("grad-panel")).toBe(hex("grad-card"));
    expect(contrastRatio(hex("grad-card"), hex("grad-card-inset"))).toBeGreaterThanOrEqual(1.1);
    const surfaces = readRepo("app/jados-surfaces.css");
    const sLook = cssBlock(surfaces, /html\[data-look\]\s*\{([^}]*)\}/);
    expect(sLook).toMatch(/--hairline-card:\s*rgb\(20 26 25 \/ 0\.14\)/);
    expect(sLook).not.toMatch(/--hairline-card:\s*rgb\(var\(--ink-rgb\)/);
    expect(readRepo("app/globals.css"))
      .toMatch(/html\[data-ground="black"\][\s\S]*?--hairline-card:\s*rgb\(20 26 25 \/ 0\.08\)/);
    const sheet = cssBlock(surfaces, /html\[data-look\]\s*\.sheet-surface\s*\{([^}]*)\}/);
    expectContains(sheet, ["var(--grad-sheet)", "var(--hairline-card)", "var(--shadow-float)"]);
    expect(sheet).toMatch(/border-radius:\s*28px/);
    withAppStyles(() => {
      document.documentElement.dataset.look = "c"; document.documentElement.dataset.ground = "black";
      const { container } = render(<>
        <div className="surface card-md" data-testid="card" /><div className="sheet-surface" data-testid="sheet" />
      </>);
      for (const id of ["card", "sheet"]) {
        expect(getComputedStyle(container.querySelector(`[data-testid="${id}"]`)!).getPropertyValue("--hairline-card").trim())
          .toMatch(/^rgb\(20 26 25\s*\/\s*0\.14\)$/);
      }
    });
  });
  it("renders Privacy with JADOS wordmark and >= 44 px Back link (JB-015), and wraps narrow chip rows", () => {
    withAppStyles(() => {
      const { container } = render(<>
        <PrivacyNotice deletionEnabled={false} />
        <nav className="settings-shortcuts">
          {["#health", "#goals", "#schedule", "#account", "/foods"].map((h) => <a key={h} href={h}>{h}</a>)}
        </nav>
        <div className="pill-in flex p-1" role="group" aria-label="Effort"><button type="button">Easy</button></div>
        <div id="feed-filters">
          <div className="pill-in flex gap-1 rounded-full p-1" role="group" aria-label="Feed filter">
            <button type="button">For You</button>
          </div>
        </div>
        <div className="pill-in AppTour_gestureChips__demo" role="group" aria-label="Tour chips"><button type="button">Log</button></div>
      </>);
      expect(container.querySelector("[data-hf-logo]")).toBeNull();
      expectAttrs(container.querySelector(".privacy-brand .logo"), { "aria-label": "JADOS" });
      const back = screen.getByRole("link", { name: /Back to JADOS/i });
      expectClasses(back, "tap", "min-h-11", "min-w-11"); assertMinTarget(back, 44, true);
      const nav = container.querySelector(".settings-shortcuts")!;
      expect(getComputedStyle(nav).flexWrap).toBe("wrap");
      expect(px(getComputedStyle(nav).gap)).toBeGreaterThanOrEqual(8);
      for (const link of nav.querySelectorAll("a")) assertMinTarget(link);
      const feedFilter = container.querySelector('#feed-filters [role="group"]')!;
      expect([getComputedStyle(feedFilter).flexWrap, px(getComputedStyle(feedFilter).borderRadius)]).toEqual(["nowrap", 9999]);
      expect(getComputedStyle(container.querySelector('[aria-label="Tour chips"]')!).flexWrap).not.toBe("wrap");
    });
  });
});

describe("JADOS reduced-motion behavior", () => {
  it("returns INSTANT for every named spring and fade under reduced motion", () => {
    for (const n of Object.keys(SPRINGS) as SpringName[]) expect([spring(n, true), spring(n, false)]).toEqual([INSTANT, SPRINGS[n]]);
    for (const n of Object.keys(FADES) as (keyof typeof FADES)[]) expect([fade(n, true), fade(n, false)]).toEqual([INSTANT, FADES[n]]);
  });
  it("opens/folds Disclosure synchronously and toggles DisclosurePanel when keepMounted=false", () => {
    const { unmount } = render(
      <MotionConfig reducedMotion="always"><Disclosure title="Advanced targets"><p>Protein floor controls</p></Disclosure></MotionConfig>,
    );
    const toggle = document.querySelector<HTMLButtonElement>("button")!;
    const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expectAttrs(toggle, { "aria-expanded": "false" }); expect(panel.hidden).toBe(true);
    fireEvent.click(toggle); expectAttrs(toggle, { "aria-expanded": "true" });
    expect([panel.hidden, panel.classList.contains("overflow-clip")]).toEqual([false, false]);
    fireEvent.click(toggle); expectAttrs(toggle, { "aria-expanded": "false" }); expect(panel.hidden).toBe(true); unmount();
    const view = (open: boolean) => <MotionConfig reducedMotion="always">
      <DisclosurePanel id="panel-presence" open={open} keepMounted={false}><span>Panel content</span></DisclosurePanel>
    </MotionConfig>;
    const { rerender } = render(view(false)); expect(screen.queryByText("Panel content")).toBeNull();
    rerender(view(true)); expect(screen.getByText("Panel content")).toBeTruthy();
  });
  it("jumps AutoHeight immediately and renders MealPanel without lingering rotation", () => {
    let cb: ResizeObserverCallback | null = null;
    vi.stubGlobal("ResizeObserver", class { constructor(fn: ResizeObserverCallback) { cb = fn; } observe() {} disconnect() {} });
    const { container, unmount } = render(<MotionConfig reducedMotion="always"><AutoHeight><div>Content</div></AutoHeight></MotionConfig>);
    const outer = container.firstElementChild as HTMLElement;
    Object.defineProperty(outer.firstElementChild as HTMLElement, "offsetHeight", { value: 240, configurable: true });
    act(() => { cb?.([], {} as ResizeObserver); });
    expect([outer.getAttribute("data-travelling"), outer.style.overflow]).toEqual([null, "visible"]); unmount();
    const mp = render(<MotionConfig reducedMotion="user"><MealPanel compact node={{
      type: "meal", view: "plate", name: "Salmon rice bowl", eyebrow: "Dinner · 18:30",
      kcal: 620, protein: 42, carbs: 70, fat: 18, items: ["150 g salmon", "100 g rice"],
    }} /></MotionConfig>);
    hasRole("heading", "Salmon rice bowl");
    const disc = mp.container.querySelector<HTMLElement>(".meal-disc");
    expect(disc).not.toBeNull(); expect(disc?.style.transform ?? "").not.toContain("-10deg");
  });
  it("guards CSS and animated SVG wordmarks behind prefers-reduced-motion media queries", () => {
    expectContains(readRepo("app/jados-kit.css"), [
      "@media(prefers-reduced-motion:reduce)", "animation:none!important;transition:none!important",
    ]);
    expect(readRepo("components/TabBar.module.css")).toContain("@media (prefers-reduced-motion: reduce)");
    for (const mark of ["pounce.svg", "press.svg", "breakaway.svg"]) {
      expect(readRepo(`public/dash/${mark}`)).toContain("prefers-reduced-motion:no-preference");
    }
  });
});
