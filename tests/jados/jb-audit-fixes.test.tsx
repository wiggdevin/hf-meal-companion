// @vitest-environment jsdom
/**
 * Regression suite for JADOS UI baseline audit fixes:
 * - JB-003: Today Pass card safe area at 0 px and notch insets
 * - JB-014: MacroRing viewBox containment and RecipeLabel screen-reader visibility
 * - JB-016: Settings dead/duplicate controls and static prototype link removal
 * - JB-017: /week date preservation from ?d= and from Today on another date
 * - JB-018: Sign-in SVG wordmarks never hide or stagger partial letters ("jad")
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { Splash } from "@/components/jados/FirstRun";
import { MacroRing } from "@/components/jados/Nutrition";
import { RecipeLabel } from "@/components/jados/Recipe";
import Today from "@/components/jados/Today";
import LogNowButton from "@/components/today/LogNowButton";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { ResolvedDay, Store } from "@/lib/types";
import { installAppStyles } from "@/tests/helpers/app-styles";
import { loadedSettings } from "@/tests/helpers/settings-page";

const ROOT = process.cwd();

const settingsState = vi.hoisted(() => ({ current: null as unknown }));
const onboardingMounts = vi.hoisted(() => ({ count: 0 }));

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

vi.mock("@/components/settings/use-settings-controller", () => ({
  useSettingsController: () => settingsState.current,
}));

vi.mock("@/components/Onboarding/OnboardingFlow", () => ({
  default: function MockOnboardingFlow({ onFinished }: { onFinished?: () => void }) {
    onboardingMounts.count += 1;
    return (
      <div role="dialog" aria-label="Mock onboarding flow">
        <button type="button" onClick={onFinished}>Done mock onboarding</button>
      </div>
    );
  },
}));

vi.mock("@/lib/supabase/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase/client")>(),
  browserClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: null } }),
      getSession: async () => ({ data: { session: null } }),
    },
  }),
}));

vi.mock("@/lib/foods/eligible-client", () => ({
  loadEligibleLocalFoodIds: async () => new Set<string>(),
}));

const DAY: ResolvedDay = {
  date: "2026-12-12",
  dayType: "rest",
  isFloorDay: false,
  targets: { kcal: 2200, protein: 160, carbs: 240, fat: 65 },
  consumed: { kcal: 1440, protein: 98, carbs: 172, fat: 40 },
  slots: [],
  extras: [],
  waterCups: 5,
};

const STORE = { days: {}, foods: {}, settings: { weightUnit: "lb" } } as unknown as Store;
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
const CAPABILITIES = { coach: true, scan: true, captureMethods: ["photo" as const] };

const RECIPE: RecipeCandidate = {
  recipeId: "rec-1",
  revisionId: "rev-1",
  name: "Salmon rice bowl",
  cuisine: "Japanese",
  totalMinutes: 20,
  activeMinutes: 15,
  servings: 2,
  yieldGrams: 400,
  yieldStatus: "measured",
  publicationState: "published",
  withdrawalReason: null,
  eligibility: { status: "eligible", reasons: [] },
  photoUrl: null,
  nutritionPerServing: {},
  ingredients: [{ seq: 1, name: "Salmon", quantity: 150, unit: "g", grams: 150, required: true, nutrition: {}, purchaseConversionStatus: "known" }],
  steps: [{ seq: 1, text: "Cook rice and salmon." }],
  source: { author: "Test", rightsKind: "full", kitchenTested: true, sourceUrl: null },
} as unknown as RecipeCandidate;

beforeEach(() => {
  unbindAccount();
  markAccountReady(bindAccount("33333333-aaaa-4000-8111-123456789012"));
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
  Element.prototype.scrollIntoView = vi.fn();
  onboardingMounts.count = 0;
  delete document.documentElement.dataset.ios;
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
});

afterEach(() => {
  cleanup();
  unbindAccount();
  localStorage.clear();
  delete document.documentElement.dataset.ios;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Loads app global sheets plus Today.module.css (if present) using Vite's generated class names. */
function installTodayStyles(passArea: Element, passButton: Element): () => void {
  const removeApp = installAppStyles();
  const modulePath = join(ROOT, "components/jados/Today.module.css");
  if (!existsSync(modulePath)) return removeApp;

  const extraPassArea = [...passArea.classList].find((c) => c !== "passArea");
  const extraPassButton = [...passButton.classList].find((c) => c !== "passButton");
  let css = readFileSync(modulePath, "utf8").replace(/:global\(([^)]+)\)/g, "$1");
  if (extraPassArea) css = css.replace(/\.passArea\b/g, `.${extraPassArea}`);
  if (extraPassButton) css = css.replace(/\.passButton\b/g, `.${extraPassButton}`);
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  return () => {
    style.remove();
    removeApp();
  };
}

/** Evaluates a simple CSS length expression (px, calc, max, var(--safe)) at a given safe-top inset. */
function evalSafePx(raw: string, safeTopPx: number): number {
  const expr = raw
    .trim()
    .replace(/var\(--safe(?:\s*,\s*0px)?\)/g, `${safeTopPx}px`)
    .replace(/var\(--safe-top(?:\s*,\s*0px)?\)/g, `${safeTopPx}px`);
  const parse = (s: string): number => {
    const trimmed = s.trim();
    if (/^-?\d+(?:\.\d+)?(?:px)?$/.test(trimmed)) return Number(trimmed.replace("px", ""));
    const maxMatch = /^max\((.+)\)$/.exec(trimmed);
    if (maxMatch) {
      let depth = 0;
      const parts: string[] = [];
      let start = 0;
      for (let i = 0; i < maxMatch[1].length; i++) {
        const ch = maxMatch[1][i];
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
        else if (ch === "," && depth === 0) {
          parts.push(maxMatch[1].slice(start, i));
          start = i + 1;
        }
      }
      parts.push(maxMatch[1].slice(start));
      return Math.max(...parts.map(parse));
    }
    const calcMatch = /^calc\((.+)\)$/.exec(trimmed);
    if (calcMatch) {
      const inner = calcMatch[1].trim();
      const plus = /^(.+?)\s+\+\s+(.+)$/.exec(inner);
      if (plus) return parse(plus[1]) + parse(plus[2]);
      const minus = /^(.+?)\s+-\s+(.+)$/.exec(inner);
      if (minus) return parse(minus[1]) - parse(minus[2]);
      return parse(inner);
    }
    throw new Error(`Unsupported CSS length expression: ${raw} (expanded: ${trimmed})`);
  };
  return parse(expr);
}

describe("JB-003: Today Pass card safe area at 0 px and notch insets", () => {
  it("never clips .passButton above viewport at safe-top 0 and clears notch insets cleanly", () => {
    const { container } = render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <Today
          day={DAY}
          store={STORE}
          live={LIVE}
          today="2026-12-12"
          minutes={1080}
          health={HEALTH}
          bodyEnabled={false}
          water={{ cups: 5, goal: 8, unit: "cups", goalMode: "auto" }}
          title="Today"
          eyebrow="Sat 12 Dec"
          onLogMeal={vi.fn()}
          logButton={(wide) => <LogNowButton onOpen={vi.fn()} wide={wide} />}
          onScan={vi.fn()}
          onEntry={vi.fn()}
          onDate={vi.fn()}
          onWater={vi.fn()}
        />
      </CapabilitiesProvider>,
    );

    const passArea = container.querySelector(".passArea")!;
    const passButton = container.querySelector(".passButton")!;
    const removeStyles = installTodayStyles(passArea, passButton);

    try {
      const areaStyle = getComputedStyle(passArea);
      const buttonStyle = getComputedStyle(passButton);

      for (const safeTop of [0, 47, 59]) {
        const areaMarginTop = evalSafePx(areaStyle.marginTop, safeTop);
        const areaPaddingTop = evalSafePx(areaStyle.paddingTop, safeTop);
        const areaHeight = evalSafePx(areaStyle.height, safeTop);
        const buttonTop = evalSafePx(buttonStyle.top, safeTop);

        // Pass card top inside viewport = areaMarginTop + buttonTop; must be >= safeTop (never negative, never under notch).
        expect(areaMarginTop, `safeTop=${safeTop} marginTop`).toBe(0);
        expect(areaPaddingTop, `safeTop=${safeTop} paddingTop`).toBe(safeTop);
        expect(areaMarginTop + buttonTop, `safeTop=${safeTop} buttonTop`).toBeGreaterThanOrEqual(safeTop);
        // Leave enough room for 134 px pass card + balance block inside passArea.
        expect(areaHeight - (buttonTop + 134), `safeTop=${safeTop} room for balance`).toBeGreaterThanOrEqual(60);
      }

      // On native iOS host, passButton still never uses a negative top.
      document.documentElement.dataset.ios = "1";
      expect(evalSafePx(getComputedStyle(passButton).top, 0)).toBeGreaterThanOrEqual(0);
    } finally {
      removeStyles();
    }
  });
});

describe("JB-014: MacroRing viewBox bounds and RecipeLabel screen-reader exposure", () => {
  it.each<[string, number[]]>([
    ["balanced horizontal split", [50, 50, 0]],
    ["typical macro split", [27, 48, 25]],
    ["single 100% macro", [100, 0, 0]],
    ["small + large split at 3 o'clock / 9 o'clock", [10, 40, 50]],
  ])("keeps every MacroRing percentage badge strictly inside its SVG viewBox (%s)", (_name, shares) => {
    const { container } = render(<MacroRing shares={shares} label="Kcal logged" kcal="1,440" />);
    const svg = container.querySelector("svg")!;
    const [vbX, vbY, vbW, vbH] = svg.getAttribute("viewBox")!.split(/\s+/).map(Number);

    const groups = [...svg.querySelectorAll("g > g[transform]")];
    expect(groups.length).toBeGreaterThan(0);

    for (const g of groups) {
      const match = /translate\(([^,]+),([^)]+)\)/.exec(g.getAttribute("transform")!);
      expect(match).not.toBeNull();
      const cx = Number(match![1]);
      const cy = Number(match![2]);
      const rect = g.querySelector("rect")!;
      const x = Number(rect.getAttribute("x"));
      const y = Number(rect.getAttribute("y"));
      const w = Number(rect.getAttribute("width"));
      const h = Number(rect.getAttribute("height"));

      expect(cx + x, `left edge of ${g.textContent}`).toBeGreaterThanOrEqual(vbX);
      expect(cx + x + w, `right edge of ${g.textContent}`).toBeLessThanOrEqual(vbX + vbW);
      expect(cy + y, `top edge of ${g.textContent}`).toBeGreaterThanOrEqual(vbY);
      expect(cy + y + h, `bottom edge of ${g.textContent}`).toBeLessThanOrEqual(vbY + vbH);
    }
  });

  it("exposes RecipeLabel nutrition and serving text to screen readers while keeping decorative art hidden", () => {
    const { container } = render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <RecipeLabel
          recipe={RECIPE}
          serving={{ kcal: 620, protein: 42, carbs: 70, fat: 18 }}
          swapped={false}
          estimated={false}
        />
      </CapabilitiesProvider>,
    );

    const label = container.querySelector(".label.foil")!;
    expect(label.getAttribute("aria-hidden")).not.toBe("true");
    expect(label.closest('[aria-hidden="true"]')).toBeNull();

    const spec = container.querySelector(".specText")!;
    expect(spec.closest('[aria-hidden="true"]')).toBeNull();
    expect(spec.textContent).toContain("620 KCAL");
    expect(spec.textContent).toContain("42 G PRO");
    expect(spec.textContent).toContain("70 G CARB");
    expect(spec.textContent).toContain("18 G FAT");

    const sticker = container.querySelector(".labelSticker")!;
    expect(sticker.closest('[aria-hidden="true"]')).toBeNull();
    expect(sticker.textContent).toContain("01 / SERVE");
    expect(sticker.textContent).toContain("PUBLISHED");

    // Decorative parts remain hidden from screen readers.
    expect(container.querySelector(".crimp")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".label.foil .logo")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".codeGrid")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("exposes ESTIMATE and missing-value dashes on RecipeLabel when serving data is estimated or null", () => {
    const { container } = render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <RecipeLabel
          recipe={RECIPE}
          serving={{ kcal: null, protein: 30, carbs: null, fat: 12 }}
          swapped
          estimated
        />
      </CapabilitiesProvider>,
    );
    const label = container.querySelector(".label.foil")!;
    expect(label.getAttribute("aria-hidden")).not.toBe("true");
    expect(label.textContent).toContain("ESTIMATE");
    expect(label.textContent).toContain("— KCAL");
    expect(label.textContent).toContain("30 G PRO");
  });
});

describe("JB-016: Settings removes prototype links, dead companion code, and duplicate editors", () => {
  it("has no static prototype guide link, no dead CompanionSection reference, and groups appearance together", async () => {
    const settingsSource = readFileSync(join(ROOT, "app/settings/page.tsx"), "utf8");
    expect(settingsSource).not.toContain("/jados/guide/");
    expect(settingsSource).not.toContain("CompanionSection");
    expect(settingsSource).not.toContain("COMPANION_UI_ENABLED");

    settingsState.current = loadedSettings();
    const { default: SettingsPage } = await import("@/app/settings/page");
    const { container } = render(<SettingsPage />);

    expect(container.querySelector('a[href*="/jados/guide"]')).toBeNull();
    expect(screen.queryByText("Try Ask Dash")).toBeNull();

    const backgroundSection = container.querySelector<HTMLElement>('section[aria-label="Background"]')!;
    expect(backgroundSection).not.toBeNull();
    expect(within(backgroundSection).getByRole("button", { name: /Chat companion/i })).toBeTruthy();
    expect(within(backgroundSection).getByRole("radio", { name: "White" })).toBeTruthy();
    expect(within(backgroundSection).getByRole("radio", { name: "Black" })).toBeTruthy();
  });

  it("opens one shared OnboardingFlow instance from both Your details and Goals & targets when targets are missing", async () => {
    settingsState.current = {
      ...loadedSettings(),
      trainingResolved: null,
      restResolved: null,
      targetsStatus: "needs_profile",
    };
    const { default: SettingsPage } = await import("@/app/settings/page");
    render(<SettingsPage />);

    const finishButtons = screen.getAllByRole("button", { name: "Finish profile" });
    expect(finishButtons.length).toBeGreaterThanOrEqual(2);

    fireEvent.click(finishButtons[0]);
    fireEvent.click(finishButtons[1]);
    expect(screen.getAllByRole("dialog", { name: "Mock onboarding flow" })).toHaveLength(1);
    expect(onboardingMounts.count).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Done mock onboarding" }));
    expect(screen.queryByRole("dialog", { name: "Mock onboarding flow" })).toBeNull();
  });
});

describe("JB-017: /week preserves its date in links and query parameters", () => {
  it("opens /week on the week of ?d=YYYY-MM-DD and preserves that date on the Back link", async () => {
    window.history.replaceState(null, "", "/week?d=2026-11-18");
    const { default: WeekPage } = await import("@/app/week/page");
    const { container } = render(<WeekPage />);

    await waitFor(() => {
      expect(container.querySelector('a[href="/?d=2026-11-16"]')).not.toBeNull();
    });
    expect(container.querySelector('a[href="/?d=2026-11-18"]')).not.toBeNull();
    expect(container.querySelector('a[href="/?d=2026-11-22"]')).not.toBeNull();

    const back = screen.getByRole("link", { name: /Today/i });
    expect(back.getAttribute("href")).toBe("/?d=2026-11-18");

    fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
    await waitFor(() => {
      expect(container.querySelector('a[href="/?d=2026-11-09"]')).not.toBeNull();
    });
    expect(window.location.search).toBe("?d=2026-11-09");
    expect(screen.getByRole("link", { name: /Today/i }).getAttribute("href")).toBe("/?d=2026-11-09");
  });

  it("ignores invalid calendar dates in ?d= on /week and falls back to the current week", async () => {
    window.history.replaceState(null, "", "/week?d=2026-02-30");
    const { default: WeekPage } = await import("@/app/week/page");
    render(<WeekPage />);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Today/i }).getAttribute("href")).toBe("/");
    });
  });

  it("links Week from Today with ?d=<date> when viewing another date, and /week on today", () => {
    const { rerender } = render(
      <CapabilitiesProvider value={CAPABILITIES}>
        <Today
          day={{ ...DAY, date: "2026-11-18" }}
          store={STORE}
          live={LIVE}
          today="2026-12-12"
          minutes={null}
          health={HEALTH}
          bodyEnabled={false}
          title="Wednesday"
          eyebrow="18 Nov"
          onToday={vi.fn()}
          onLogMeal={vi.fn()}
          logButton={(wide) => <LogNowButton onOpen={vi.fn()} wide={wide} />}
          onEntry={vi.fn()}
          onDate={vi.fn()}
          onWater={vi.fn()}
        />
      </CapabilitiesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Week" }).getAttribute("href"))
      .toBe("/week?d=2026-11-18");

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    rerender(
      <CapabilitiesProvider value={CAPABILITIES}>
        <Today
          day={DAY}
          store={STORE}
          live={LIVE}
          today="2026-12-12"
          minutes={1080}
          health={HEALTH}
          bodyEnabled={false}
          title="Today"
          eyebrow="Sat 12 Dec"
          onLogMeal={vi.fn()}
          logButton={(wide) => <LogNowButton onOpen={vi.fn()} wide={wide} />}
          onEntry={vi.fn()}
          onDate={vi.fn()}
          onWater={vi.fn()}
        />
      </CapabilitiesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Week" }).getAttribute("href"))
      .toBe("/week");
  });
});

describe("JB-018: /sign-in wordmark never hides or staggers partial letters", () => {
  it.each(["pounce.svg", "press.svg", "breakaway.svg"])(
    "%s keeps reduced-motion guard and never sets opacity:0 or staggered animation-delay on letters",
    (file) => {
      const svg = readFileSync(join(ROOT, "public/dash", file), "utf8");
      expect(svg).toContain("prefers-reduced-motion:no-preference");
      expect(svg).not.toMatch(/opacity\s*:\s*0\b/);
      expect(svg).not.toMatch(/animation-delay\s*:/);
    },
  );

  it("renders the compact Splash wordmark with accessible name JADOS", () => {
    render(<Splash compact />);
    const img = screen.getByRole("img", { name: "JADOS" });
    expect(img.getAttribute("src")).toMatch(/^\/dash\/(pounce|press|breakaway)\.svg$/);
  });
});
