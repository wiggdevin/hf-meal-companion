import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ComponentProps, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within, type ByRoleMatcher } from "@testing-library/react";
import { expect, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import Today from "@/components/jados/Today";
import LogNowButton from "@/components/today/LogNowButton";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { ResolvedDay, ResolvedSlot, SlotId, Store } from "@/lib/types";
import { installAppStyles, px } from "@/tests/helpers/app-styles";
import { resetNavMocks } from "./_mocks";

export const ROOT = process.cwd();
export const readRepo = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
export const cssBlock = (css: string, re: RegExp) => re.exec(css)?.[1] ?? "";
export const CAPABILITIES = { coach: true, scan: true, captureMethods: ["photo" as const] };
export const EMPTY_STORE = { days: {}, foods: [], settings: {} } as unknown as Store;
export const BASE_LIVE = { accepted: null, recipeAccessEnabled: false, ruleReviewReady: true };
export const BASE_WATER = { cups: 5, goal: 8, unit: "cups" as const, goalMode: "auto" as const };
export const BASE_HEALTH = {
  localDate: "2026-12-12", row: null, days: [], estimate: null,
  loading: false, offline: false, fetchedAt: null, stale: false,
};
export const makeSlot = (id: SlotId, time: string, name: string, over: Partial<ResolvedSlot> = {}): ResolvedSlot => {
  const m = { kcal: 620, protein: 42, carbs: 70, fat: 18 };
  return { slot: id, time, label: id, components: [], macros: m, eaten: false,
    meal: { id: `meal-${name}`, name, slot: id, components: [], macros: m, prepMinutes: 20, tags: [] }, ...over };
};
export const BASE_DAY: ResolvedDay = {
  date: "2026-12-12", dayType: "training-10", isFloorDay: false,
  targets: { kcal: 2200, protein: 160, carbs: 240, fat: 65 },
  consumed: { kcal: 1440, protein: 98, carbs: 172, fat: 40 },
  slots: [makeSlot("meal-1", "18:30", "Salmon rice bowl", { label: "Dinner" })], extras: [], waterCups: 5,
};
export const btn = (name: string | RegExp) => screen.getByRole("button", { name });
export const tap = (name: string | RegExp) => fireEvent.click(btn(name));
export const hasRole = (role: ByRoleMatcher, name?: string | RegExp) =>
  expect(screen.getByRole(role, name ? { name } : undefined)).toBeTruthy();
export const hasHeading = (level: number, name: string | RegExp) =>
  expect(screen.getByRole("heading", { level, name })).toBeTruthy();
export const nameOf = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
export const controlsIn = (root: HTMLElement) =>
  [...within(root).queryAllByRole("button"), ...within(root).queryAllByRole("link")];
export const expectFocus = (el: Element | null) => expect(document.activeElement).toBe(el);
export const expectAttrs = (el: Element | null, attrs: Record<string, string | null>) => {
  expect(el).not.toBeNull();
  for (const [k, v] of Object.entries(attrs)) expect(el!.getAttribute(k), k).toBe(v);
};
export const expectClasses = (el: Element, ...classes: string[]) => {
  for (const c of classes) expect(el.className, `${nameOf(el)}: ${c}`).toContain(c);
};
export const expectMatches = (text: string, patterns: RegExp[]) => { for (const re of patterns) expect(text).toMatch(re); };
export const expectContains = (text: string, tokens: string[], label?: string) => {
  for (const t of tokens) expect(text, label ? `${label}: ${t}` : t).toContain(t);
};
export const withAppStyles = <T,>(fn: () => T): T => {
  const remove = installAppStyles(); try { return fn(); } finally { remove(); }
};
export const assertMinTarget = (el: Element, min = 44, checkWidth = false) => {
  const s = getComputedStyle(el);
  expect(px(s.minHeight), `${nameOf(el)} min-height`).toBeGreaterThanOrEqual(min);
  if (checkWidth) expect(px(s.minWidth), `${nameOf(el)} min-width`).toBeGreaterThanOrEqual(min);
};
export const setupAccount = (id = "11111111-aaaa-4000-8111-123456789012") => {
  unbindAccount(); markAccountReady(bindAccount(id));
};
export const teardownUi = () => { cleanup(); unbindAccount(); localStorage.clear(); resetNavMocks(); vi.restoreAllMocks(); };
export const stubDialog = (mode: "silent" | "sync" | "async" = "sync") => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() {
    if (!this.open) return; this.open = false;
    if (mode === "sync") this.dispatchEvent(new Event("close"));
    else if (mode === "async") setTimeout(() => this.dispatchEvent(new Event("close")), 0);
  };
};
export const flushTick = () => act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
export const withCaps = (node: ReactNode) => <CapabilitiesProvider value={CAPABILITIES}>{node}</CapabilitiesProvider>;
export const renderCaps = (node: ReactNode) => render(withCaps(node));
export type TodayProps = ComponentProps<typeof Today>;
export const todaySpies = () => ({
  onLogMeal: vi.fn(), onOpenLog: vi.fn(), onScan: vi.fn(), onWater: vi.fn(), onEntry: vi.fn(), onDate: vi.fn(),
});
export const todayElement = (on = todaySpies(), over: Partial<TodayProps> = {}, extra?: ReactNode) => {
  const { onOpenLog, ...handlers } = on;
  return withCaps(<>
    <Today day={BASE_DAY} store={EMPTY_STORE} live={BASE_LIVE} today={BASE_DAY.date} minutes={1080}
      health={BASE_HEALTH} bodyEnabled={false} water={BASE_WATER} title="Today" eyebrow="Sat 12 Dec"
      logButton={(wide) => <LogNowButton onOpen={onOpenLog} wide={wide} />} {...handlers} {...over} />
    {extra}
  </>);
};
export const renderToday = (over: Partial<TodayProps> = {}, extra?: ReactNode) =>
  render(todayElement(todaySpies(), over, extra));
