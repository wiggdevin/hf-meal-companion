// @vitest-environment jsdom
/**
 * Visual & layout regression suite for Lane 4 UI Audit, Spacing & Design Cleanup:
 * - Mobile safe-area top breathing room & non-blocking top scrim
 * - Generous bottom scroll clearance (>= 108px + safe-area-inset-bottom) on all routes
 * - Full-screen dialog/sheet suppression of .morphing-dock
 * - Card contrast hierarchy, JB-013 light/dark transition fixes, and Harvest sheet tokens
 * - Privacy page JADOS wordmark & >= 44px Back link (JB-015)
 * - Wrapping chip/shortcut rows on 320px/390px phones & 16px (gap-4) section stack rhythm
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import TabBar from "@/components/TabBar";
import PrivacyNotice from "@/components/privacy/PrivacyNotice";
import { bottomClearance, installAppStyles, px } from "@/tests/helpers/app-styles";

function relativeLuminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string } & Record<string, unknown>) => {
    const { prefetch: _p, onNavigate: _n, ...dom } = rest;
    return <a href={href} {...dom}>{children}</a>;
  },
}));

vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true,
  startListening: () => ({ stop: vi.fn(), abort: vi.fn() }),
}));

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.look;
  delete document.documentElement.dataset.ground;
});

describe("mobile safe-area top scrim & primary shell breathing room", () => {
  it("declares a non-blocking top safe-area scrim and shared .page-safe-top rhythm in globals.css", () => {
    const globals = read("app/globals.css");
    const scrim = /body::before\s*\{([^}]*)\}/.exec(globals)?.[1] ?? "";
    expect(scrim).toMatch(/position:\s*fixed;/);
    expect(scrim).toMatch(/height:\s*var\(--safe-top\);/);
    expect(scrim).toMatch(/pointer-events:\s*none;/);
    expect(scrim).toMatch(/var\(--color-paper\)/);

    const safeTop = /\.page-safe-top\s*\{([^}]*)\}/.exec(globals)?.[1] ?? "";
    expect(safeTop).toMatch(/padding-top:\s*max\(16px,\s*calc\(var\(--safe-top\) \+ 12px\)\);/);
  });

  it("keeps top safe-area breathing room on Sign-in and Shop mode", () => {
    const jados = read("app/jados.css");
    const surfaces = read("app/jados-surfaces.css");
    expect(jados).toMatch(/\.sign-in-stage\s*\{[^}]*padding-top:\s*max\(24px,\s*calc\(var\(--safe-top\) \+ 16px\)\)/);
    expect(surfaces).toMatch(/\.jados-trip>div\s*\{[^}]*padding-block:\s*max\(16px,\s*calc\(var\(--safe-top\) \+ 12px\)\)/);
  });

  it("overrides or hides the white top safe-area scrim on dark and full-bleed routes", () => {
    const jados = read("app/jados.css");
    const ios = read("app/jados-ios.css");
    expect(jados).toMatch(/body:has\(\.today-surface\)::before\s*\{[^}]*#070708/);
    expect(jados).toMatch(/body:has\(\.community-top\)::before\s*\{[^}]*var\(--dash-paper\)/);
    expect(jados).toMatch(/body:has\(\.live-coach\)::before\s*\{[^}]*#000000/);
    expect(jados).toMatch(/body:has\(\.first-run\)::before\s*\{[^}]*display:\s*none/);
    expect(ios).toMatch(/html\[data-ios\]\s*body:has\(\.sign-in-stage \.splash\)::before\s*\{[^}]*display:\s*none/);
  });

  it("applies .page-safe-top and 16px (gap-4) section stack rhythm across route shells", () => {
    const routeFiles = [
      "app/shop/page.tsx",
      "app/train/TrainView.tsx",
      "app/foods/page.tsx",
      "app/settings/page.tsx",
      "app/week/page.tsx",
      "components/privacy/PrivacyNotice.tsx",
    ];
    for (const file of routeFiles) {
      const source = read(file);
      expect(source, `${file} should use .page-safe-top`).toContain("page-safe-top");
      expect(source, `${file} should use gap-4 section stack rhythm`).toContain("gap-4");
      expect(source, `${file} should use 16px side gutters (px-4)`).toContain("px-4");
    }
    expect(read("app/coach/CoachScreen.tsx")).toContain("page-safe-top");
    expect(read("app/page.tsx")).toContain("gap-4 px-4");
  });
});

describe("floating dock clearance and modal suppression", () => {
  it("keeps >= 108px bottom scroll clearance on all primary and secondary route shells", () => {
    const removeStyles = installAppStyles();
    const cases: { name: string; node: ReactNode }[] = [
      { name: "Today", node: <main><div className="today-surface" /></main> },
      { name: "Community (member)", node: <main><div className="community-top" /></main> },
      { name: "Community (opt-in)", node: <main className="page-safe-top" /> },
      { name: "Shop / Train / Settings / Foods / Week / Privacy", node: <main className="page-safe-top" /> },
    ];
    for (const { name, node } of cases) {
      const { container, unmount } = render(node);
      const main = container.querySelector("main")!;
      expect(bottomClearance(main), name).toBeGreaterThanOrEqual(108);
      unmount();
    }
    removeStyles();
  });

  it("suppresses .morphing-dock whenever .pass-sheet[open], .dash-dialog[open], or .jados-trip is active", () => {
    const removeStyles = installAppStyles();
    const { container, rerender } = render(
      <CapabilitiesProvider value={{ coach: true, scan: true, captureMethods: ["photo"] }}>
        <dialog className="pass-sheet" open />
        <TabBar />
      </CapabilitiesProvider>,
    );
    const dock = container.querySelector<HTMLElement>("nav.morphing-dock")!;
    expect(getComputedStyle(dock).visibility).toBe("hidden");
    expect(getComputedStyle(dock).pointerEvents).toBe("none");
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();

    rerender(
      <CapabilitiesProvider value={{ coach: true, scan: true, captureMethods: ["photo"] }}>
        <dialog className="dash-dialog" open />
        <TabBar />
      </CapabilitiesProvider>,
    );
    expect(getComputedStyle(dock).visibility).toBe("hidden");
    expect(getComputedStyle(dock).pointerEvents).toBe("none");

    rerender(
      <CapabilitiesProvider value={{ coach: true, scan: true, captureMethods: ["photo"] }}>
        <div className="jados-trip" />
        <TabBar />
      </CapabilitiesProvider>,
    );
    expect(getComputedStyle(dock).visibility).toBe("hidden");

    rerender(
      <CapabilitiesProvider value={{ coach: true, scan: true, captureMethods: ["photo"] }}>
        <dialog className="pass-sheet" />
        <TabBar />
      </CapabilitiesProvider>,
    );
    expect(getComputedStyle(dock).visibility).not.toBe("hidden");
    expect(screen.getByRole("navigation", { name: "Primary" })).toBe(dock);
    removeStyles();
  });
});

describe("card contrast hierarchy, JB-013 & JB-015 visual unification", () => {
  it("keeps --grad-panel aligned with --grad-card and ensures nested inset cards step >= 1.10:1 under html[data-look]", () => {
    const jados = read("app/jados.css");
    const lookBlock = /html\[data-look\]\s*\{([^}]*)\}/.exec(jados)?.[1] ?? "";
    const cardHex = /--grad-card:\s*linear-gradient\((#[0-9a-f]{6}),/i.exec(lookBlock)?.[1] ?? "";
    const insetHex = /--grad-card-inset:\s*linear-gradient\((#[0-9a-f]{6}),/i.exec(lookBlock)?.[1] ?? "";
    const panelHex = /--grad-panel:\s*linear-gradient\((#[0-9a-f]{6}),/i.exec(lookBlock)?.[1] ?? "";

    expect(cardHex).not.toBe("");
    expect(panelHex).toBe(cardHex);
    expect(contrastRatio(cardHex, insetHex)).toBeGreaterThanOrEqual(1.1);
  });

  it("keeps dark-ink --hairline-card on light cards and sheets when data-ground=\"black\"", () => {
    const surfaces = read("app/jados-surfaces.css");
    const globals = read("app/globals.css");
    const lookBlock = /html\[data-look\]\s*\{([^}]*)\}/.exec(surfaces)?.[1] ?? "";
    expect(lookBlock).toMatch(/--hairline-card:\s*rgb\(20 26 25 \/ 0\.14\)/);
    expect(lookBlock).not.toMatch(/--hairline-card:\s*rgb\(var\(--ink-rgb\)/);
    expect(globals).toMatch(/html\[data-ground="black"\][\s\S]*?--hairline-card:\s*rgb\(20 26 25 \/ 0\.08\)/);

    const removeStyles = installAppStyles();
    document.documentElement.dataset.look = "c";
    document.documentElement.dataset.ground = "black";
    const { container } = render(
      <>
        <div className="surface card-md" data-testid="card" />
        <div className="sheet-surface" data-testid="sheet" />
      </>,
    );
    for (const id of ["card", "sheet"]) {
      const el = container.querySelector(`[data-testid="${id}"]`)!;
      expect(getComputedStyle(el).getPropertyValue("--hairline-card").trim()).toMatch(/^rgb\(20 26 25\s*\/\s*0\.14\)$/);
    }
    removeStyles();
  });

  it("keeps Harvest token styling on .sheet-surface and rounded top corners on bottom .pass-sheet drawers", () => {
    const surfaces = read("app/jados-surfaces.css");
    const jados = read("app/jados.css");
    const sheetSurface = /html\[data-look\]\s*\.sheet-surface\s*\{([^}]*)\}/.exec(surfaces)?.[1] ?? "";
    expect(sheetSurface).toContain("var(--grad-sheet)");
    expect(sheetSurface).toContain("var(--hairline-card)");
    expect(sheetSurface).toContain("var(--shadow-float)");
    expect(sheetSurface).toMatch(/border-radius:\s*28px/);
    expect(jados).toMatch(/\.pass-sheet \.sheet\s*\{[^}]*border-radius:\s*28px 28px 0 0/);
  });

  it("adapts Today's #day-controls summary to light surfaces on white ground (JB-013)", () => {
    const jados = read("app/jados.css");
    expect(jados).toMatch(/html\[data-ground="white"\]\s*#day-controls summary\s*\{[^}]*background:\s*var\(--color-surface\)/);
  });

  it("renders Privacy with the JADOS wordmark (no legacy HfLogo) and a >= 44px Back link (JB-015)", () => {
    const removeStyles = installAppStyles();
    const { container } = render(<PrivacyNotice deletionEnabled={false} />);

    expect(container.querySelector("[data-hf-logo]")).toBeNull();
    expect(container.querySelector(".privacy-brand .logo")?.getAttribute("aria-label")).toBe("JADOS");

    const backLink = screen.getByRole("link", { name: /Back to JADOS/i });
    expect(backLink.className).toContain("tap");
    expect(backLink.className).toContain("min-h-11");
    expect(backLink.className).toContain("min-w-11");
    expect(px(getComputedStyle(backLink).minHeight)).toBeGreaterThanOrEqual(44);
    expect(px(getComputedStyle(backLink).minWidth)).toBeGreaterThanOrEqual(44);
    removeStyles();
  });
});

describe("narrow viewport chip wrapping and /train disclosure spacing", () => {
  it("wraps .settings-shortcuts and layered .pill-in[role=group] rows without breaking #feed-filters or .gestureChips", () => {
    const globals = read("app/globals.css");
    const jados = read("app/jados.css");
    expect(globals).toMatch(/@layer components\s*\{[\s\S]*?\.pill-in\[role="group"\]:not\(\.grid\):not\(\[class\*="gestureChips"\]\)\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(jados).toMatch(/#feed-filters \[role=group\]\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*border-radius:\s*9999px/);

    const removeStyles = installAppStyles();
    const { container } = render(
      <>
        <nav className="settings-shortcuts">
          <a href="#health">Health</a>
          <a href="#goals">Goals</a>
          <a href="#schedule">Schedule</a>
          <a href="#account">Account</a>
          <a href="/foods">Foods</a>
        </nav>
        <div className="pill-in flex p-1" role="group" aria-label="Effort">
          <button type="button">Easy</button>
          <button type="button">Moderate</button>
          <button type="button">Hard</button>
        </div>
        <div id="feed-filters">
          <div className="pill-in flex gap-1 rounded-full p-1" role="group" aria-label="Feed filter">
            <button type="button">For You</button>
            <button type="button">Following</button>
          </div>
        </div>
        <div className="pill-in AppTour_gestureChips__demo" role="group" aria-label="Tour chips">
          <button type="button">Log</button>
          <button type="button">Swap</button>
        </div>
      </>,
    );

    const nav = container.querySelector(".settings-shortcuts")!;
    expect(getComputedStyle(nav).flexWrap).toBe("wrap");
    expect(px(getComputedStyle(nav).gap)).toBeGreaterThanOrEqual(8);
    for (const link of nav.querySelectorAll("a")) {
      expect(px(getComputedStyle(link).minHeight)).toBeGreaterThanOrEqual(44);
    }

    const feedFilter = container.querySelector('#feed-filters [role="group"]')!;
    expect(getComputedStyle(feedFilter).flexWrap).toBe("nowrap");
    expect(px(getComputedStyle(feedFilter).borderRadius)).toBe(9999);

    const tourChips = container.querySelector('[aria-label="Tour chips"]')!;
    expect(getComputedStyle(tourChips).flexWrap).not.toBe("wrap");
    removeStyles();
  });

  it("gives /train training-calendar disclosures balanced 16px padding and 8px wrapping controls", () => {
    const jados = read("app/jados.css");
    expect(jados).toMatch(/\.training-calendar \.kit,\.training-setup \.kit\s*\{[^}]*padding:\s*16px;border-radius:\s*24px/);
    expect(jados).toMatch(/\.training-calendar \.kit details\[open\]>summary\s*\{[^}]*margin-bottom:\s*12px/);
    expect(jados).toMatch(/\.training-calendar \.kit \.options\s*\{[^}]*flex-wrap:\s*wrap;gap:\s*8px/);
  });
});
