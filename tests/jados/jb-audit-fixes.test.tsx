// @vitest-environment jsdom
// Regression suite for JADOS UI audit fixes: JB-014, JB-016, JB-017, and Community sheet spacing.
import { readFileSync } from "node:fs"; import { join } from "node:path"; import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { MacroRing } from "@/components/jados/Nutrition"; import { RecipeLabel } from "@/components/jados/Recipe";
import Today from "@/components/jados/Today"; import LogNowButton from "@/components/today/LogNowButton";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types"; import type { ResolvedDay, Store } from "@/lib/types";
import { loadedSettings } from "@/tests/helpers/settings-page";
const ROOT = process.cwd();
const hoisted = vi.hoisted(() => ({ settingsState: { current: null as unknown }, onboardingMounts: { count: 0 } }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string } & Record<string, unknown>) => {
    const { prefetch: _p, onNavigate: _n, ...dom } = rest; return <a href={href} {...dom}>{children}</a>;
  },
}));
vi.mock("@/components/settings/use-settings-controller", () => ({ useSettingsController: () => hoisted.settingsState.current }));
vi.mock("@/components/Onboarding/OnboardingFlow", () => ({
  default: ({ onFinished }: { onFinished?: () => void }) => (hoisted.onboardingMounts.count += 1,
    <div role="dialog" aria-label="Mock onboarding flow"><button onClick={onFinished}>Done mock onboarding</button></div>),
}));
vi.mock("@/lib/supabase/client", async (load) => ({ ...await load<typeof import("@/lib/supabase/client")>(),
  browserClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }),
    getSession: async () => ({ data: { session: null } }) } }) }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: async () => new Set<string>() }));

const DAY: ResolvedDay = {
  date: "2026-12-12", dayType: "rest", isFloorDay: false, slots: [], extras: [], waterCups: 5,
  targets: { kcal: 2200, protein: 160, carbs: 240, fat: 65 }, consumed: { kcal: 1440, protein: 98, carbs: 172, fat: 40 },
};
const [STORE, LIVE] = [{ days: {}, foods: {}, settings: { weightUnit: "lb" } } as unknown as Store,
  { accepted: null, recipeAccessEnabled: false, ruleReviewReady: true }];
const [HEALTH, CAPS] = [{ localDate: "2026-12-12", row: null, days: [], estimate: null,
  loading: false, offline: false, fetchedAt: null, stale: false }, { coach: true, scan: true, captureMethods: ["photo" as const] }];
const RECIPE = {
  recipeId: "rec-1", revisionId: "rev-1", name: "Salmon rice bowl", cuisine: "Japanese", totalMinutes: 20, activeMinutes: 15,
  servings: 2, yieldGrams: 400, yieldStatus: "measured", publicationState: "published", withdrawalReason: null,
  eligibility: { status: "eligible", reasons: [] }, photoUrl: null, nutritionPerServing: {}, steps: [{ seq: 1, text: "Cook." }],
  ingredients: [{ seq: 1, name: "Salmon", quantity: 150, unit: "g", grams: 150, required: true, nutrition: {},
    purchaseConversionStatus: "known" }], source: { author: "Test", rightsKind: "full", kitchenTested: true, sourceUrl: null },
} as unknown as RecipeCandidate;
const todayNode = (date: string, title: string, eyebrow: string, minutes: number | null, onToday?: () => void) => (
  <CapabilitiesProvider value={CAPS}>
    <Today day={{ ...DAY, date }} store={STORE} live={LIVE} today="2026-12-12" minutes={minutes} health={HEALTH}
      bodyEnabled={false} title={title} eyebrow={eyebrow} onToday={onToday} onLogMeal={vi.fn()}
      logButton={(wide) => <LogNowButton onOpen={vi.fn()} wide={wide} />} onEntry={vi.fn()} onDate={vi.fn()} onWater={vi.fn()} />
  </CapabilitiesProvider>
);
type Serving = { kcal: number | null; protein: number; carbs: number | null; fat: number };
const renderLabel = (s: Serving, swapped = false, est = false) => render(<CapabilitiesProvider value={CAPS}>
  <RecipeLabel recipe={RECIPE} serving={s} swapped={swapped} estimated={est} /></CapabilitiesProvider>).container;
const hasTokens = (el: Element | null | undefined, tokens: string[]) => tokens.forEach((t) => expect(el?.textContent).toContain(t));
beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount("33333333-aaaa-4000-8111-123456789012"));
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { if (this.open) { this.open = false; this.dispatchEvent(new Event("close")); } };
  Element.prototype.scrollIntoView = vi.fn(); hoisted.onboardingMounts.count = 0; delete document.documentElement.dataset.ios;
  window.history.replaceState(null, "", "/"); vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
});
afterEach(() => { cleanup(); unbindAccount(); localStorage.clear();
  delete document.documentElement.dataset.ios; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it.each<[string, number[]]>([["balanced horizontal split", [50, 50, 0]], ["typical macro split", [27, 48, 25]],
  ["single 100% macro", [100, 0, 0]], ["small + large split at 3 o'clock / 9 o'clock", [10, 40, 50]]])(
  "JB-014: keeps every MacroRing badge inside its SVG viewBox (%s)", (_name, shares) => {
    const svg = render(<MacroRing shares={shares} label="Kcal logged" kcal="1,440" />).container.querySelector("svg")!;
    const [vbX, vbY, vbW, vbH] = svg.getAttribute("viewBox")!.split(/\s+/).map(Number);
    const groups = [...svg.querySelectorAll("g > g[transform]")]; expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) {
      const m = /translate\(([^,]+),([^)]+)\)/.exec(g.getAttribute("transform")!); expect(m).not.toBeNull();
      const [cx, cy, [x, y, w, h]] = [Number(m![1]), Number(m![2]),
        ["x", "y", "width", "height"].map((a) => Number(g.querySelector("rect")!.getAttribute(a)))];
      expect(cx + x, `left edge of ${g.textContent}`).toBeGreaterThanOrEqual(vbX);
      expect(cx + x + w, `right edge of ${g.textContent}`).toBeLessThanOrEqual(vbX + vbW);
      expect(cy + y, `top edge of ${g.textContent}`).toBeGreaterThanOrEqual(vbY);
      expect(cy + y + h, `bottom edge of ${g.textContent}`).toBeLessThanOrEqual(vbY + vbH);
    }
  });
it("JB-014: exposes RecipeLabel nutrition, ESTIMATE, dashes, and serving text while hiding decorative art", () => {
  const c = renderLabel({ kcal: 620, protein: 42, carbs: 70, fat: 18 });
  const [label, spec, sticker] = [".label.foil", ".specText", ".labelSticker"].map((s) => c.querySelector(s)!);
  expect([label.getAttribute("aria-hidden") === "true", label.closest('[aria-hidden="true"]'),
    spec.closest('[aria-hidden="true"]'), sticker.closest('[aria-hidden="true"]')]).toEqual([false, null, null, null]);
  hasTokens(spec, ["620 KCAL", "42 G PRO", "70 G CARB", "18 G FAT"]); hasTokens(sticker, ["01 / SERVE", "PUBLISHED"]);
  for (const sel of [".crimp", ".label.foil .logo", ".codeGrid"]) expect(c.querySelector(sel)?.getAttribute("aria-hidden")).toBe("true");
  cleanup();
  const est = renderLabel({ kcal: null, protein: 30, carbs: null, fat: 12 }, true, true).querySelector(".label.foil")!;
  expect(est.getAttribute("aria-hidden")).not.toBe("true"); hasTokens(est, ["ESTIMATE", "— KCAL", "30 G PRO"]);
});
it("JB-016: removes prototype links, keeps companion off, groups appearance, and shares one OnboardingFlow", async () => {
  const [src, agent] = ["app/settings/page.tsx", "app/settings/agent/page.tsx"].map((file) => readFileSync(join(ROOT, file), "utf8"));
  expect([src.includes("/jados/guide/"), agent.includes("{COMPANION_UI_ENABLED && <CompanionSection />}")]).toEqual([false, true]);
  hoisted.settingsState.current = loadedSettings();
  const { default: SettingsPage } = await import("@/app/settings/page");
  const { container } = render(<SettingsPage />);
  expect([container.querySelector('a[href*="/jados/guide"]'), screen.queryByText("Try Ask Dash"),
    screen.queryByText("Your companion")]).toEqual([null, null, null]);
  // The look has one home, the agent's page, and Settings leads there.
  expect(container.querySelector('a[href="/settings/agent"]')).toBeTruthy();
  expect([screen.queryByRole("radiogroup", { name: "Background" }), container.querySelector("dialog")]).toEqual([null, null]);
  cleanup();
  hoisted.settingsState.current = { ...loadedSettings(), trainingResolved: null, restResolved: null, targetsStatus: "needs_profile" };
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole("button", { name: /^Body & targets/ }));
  fireEvent.click(screen.getByRole("button", { name: "Finish your profile" })); fireEvent.click(screen.getByRole("button", { name: /^Your details/ }));
  expect([screen.getAllByRole("dialog", { name: "Mock onboarding flow" }).length, hoisted.onboardingMounts.count]).toEqual([1, 1]);
  fireEvent.click(screen.getByRole("button", { name: "Done mock onboarding" }));
  expect(screen.queryByRole("dialog", { name: "Mock onboarding flow" })).toBeNull();
});
it("JB-017: /week preserves ?d=YYYY-MM-DD, rejects invalid dates, and Today links Week with ?d=", async () => {
  window.history.replaceState(null, "", "/week?d=2026-11-18");
  const { default: WeekPage } = await import("@/app/week/page");
  const { container } = render(<WeekPage />);
  const [t1, t2] = ["/?d=2026-11-16", "/?d=2026-11-09"];
  await waitFor(() => expect(container.querySelector(`a[href="${t1}"]`)).not.toBeNull());
  for (const d of ["2026-11-18", "2026-11-22"]) expect(container.querySelector(`a[href="/?d=${d}"]`)).not.toBeNull();
  expect(screen.getByRole("link", { name: /Today/i }).getAttribute("href")).toBe("/?d=2026-11-18");
  fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
  await waitFor(() => expect(container.querySelector(`a[href="${t2}"]`)).not.toBeNull());
  expect([window.location.search, screen.getByRole("link", { name: /Today/i }).getAttribute("href")]).toEqual(["?d=2026-11-09", t2]);
  cleanup(); window.history.replaceState(null, "", "/week?d=2026-02-30"); render(<WeekPage />);
  await waitFor(() => expect(screen.getByRole("link", { name: /Today/i }).getAttribute("href")).toBe("/"));
  cleanup();
  const { rerender } = render(todayNode("2026-11-18", "Wednesday", "18 Nov", null, vi.fn()));
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Week" }).getAttribute("href")).toBe("/week?d=2026-11-18");
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  rerender(todayNode("2026-12-12", "Today", "Sat 12 Dec", 1080));
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Week" }).getAttribute("href")).toBe("/week");
});
it("Community page leaves open sheets out of child margin so they stay centred", () => {
  const rule = readFileSync(join(ROOT, "app/jados.css"), "utf8").split("\n").find((l) => l.startsWith("main:has(.community-top)>:not("));
  expect([/margin:0 15px 16px/.test(rule ?? ""), rule?.includes(".sheet-popover-root")]).toEqual([true, true]);
});
