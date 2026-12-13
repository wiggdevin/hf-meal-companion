// @vitest-environment jsdom
/**
 * Dock geometry at 320 / 390 CSS px, obstruction guards, route-matrix completeness,
 * and executable `it.fails` defect reproductions (JB-001, JB-002, JB-004, JB-006).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { ReactNode } from "react";
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import TabBar, { COMPACT_BELOW_PX, tabBarLayout } from "@/components/TabBar";
import { TABS, tabSlots } from "@/components/dock/TabCapsule";
import { BUBBLE, DOCK_BOTTOM_OFFSET, PAD, SPLIT, TAB_GAP } from "@/components/dock/dock-motion";
import Today from "@/components/jados/Today";
import LogNowButton from "@/components/today/LogNowButton";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { ResolvedDay, Store } from "@/lib/types";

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
  it.fails("JB-001: Community does not hide the persistent global dock (.morphing-dock)", () => {
    const jadosCss = readFileSync(join(ROOT, "app/jados.css"), "utf8");
    expect(jadosCss).not.toMatch(/body:has\(\.community-top\)\s+\.morphing-dock\s*\{\s*display:\s*none\s*\}/);
  });

  it.fails("JB-002: Today main container does not reset bottom padding to bare var(--safe-bottom)", () => {
    const jadosCss = readFileSync(join(ROOT, "app/jados.css"), "utf8");
    expect(jadosCss).not.toMatch(/main:has\(\.today-surface\)\s*\{[^}]*padding:\s*0\s+15px\s+var\(--safe-bottom\)/);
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

  it.fails("JB-006: Primary dock exposes the four approved JQ1 destinations (Today, Shop, Train, Community)", () => {
    expect(TABS.map((tab) => tab.label)).toEqual(["Today", "Shop", "Train", "Community"]);
  });
});
