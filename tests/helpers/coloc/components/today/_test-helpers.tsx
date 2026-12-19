import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { vi } from "vitest";
import type { PanelData } from "@/components/today/LiveWidgetPanels";
import type { OverviewData } from "@/components/today/overview/types";
import type { PetState } from "@/lib/today/pet-mood";
import type { Macros } from "@/lib/types";

const DAY_TARGETS: Macros = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
export const DAY_CONSUMED: Macros = { kcal: 1200, protein: 90, carbs: 80, fat: 30 };
export const FINE_PET: PetState = { mood: "content", vitality: 0.7, line: "Sprout is doing fine." };

export const overviewData = (over: Partial<OverviewData> = {}): OverviewData => ({
  date: "2026-10-01", today: "2026-10-01", when: "today", targets: DAY_TARGETS, consumed: DAY_CONSUMED,
  partial: false, water: { cups: 4, goal: 8 }, next: null, planned: 0, ...over,
});
export const panelData = (over: Partial<PanelData> = {}): PanelData => ({
  targets: DAY_TARGETS, consumed: { kcal: 2100, protein: 30, carbs: 50, fat: 15 }, partial: false, ...over,
});
export const reduced = (node: ReactNode) => <MotionConfig reducedMotion="always">{node}</MotionConfig>;
export const renderReduced = (node: ReactNode) => render(reduced(node));
export const renderMotion = (node: ReactNode, mode: "always" | "never" = "always") =>
  render(<MotionConfig reducedMotion={mode}>{node}</MotionConfig>);
export const stubJsdomScroll = () => { window.scrollTo = () => {}; Element.prototype.scrollIntoView = vi.fn(); };
export const publicAssetExists = (src: string) => existsSync(join(process.cwd(), "public", src));
export const role = (r: string, name?: string | RegExp) => screen.getByRole(r, name ? { name } : undefined);
export const qRole = (r: string, name?: string | RegExp) => screen.queryByRole(r, name ? { name } : undefined);
export const btn = (name: string | RegExp) => role("button", name) as HTMLButtonElement;
export const qBtn = (name: string | RegExp) => qRole("button", name);
export const clickBtn = (name: string | RegExp) => fireEvent.click(btn(name));
export const txt = (t: string | RegExp) => screen.getByText(t);
export const qTxt = (t: string | RegExp) => screen.queryByText(t);
export const attr = (el: Element | null | undefined, name: string) => el?.getAttribute(name) ?? null;
export const deferred = <T = void>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  return { promise: new Promise<T>((res, rej) => { resolve = res; reject = rej; }), resolve, reject };
};
