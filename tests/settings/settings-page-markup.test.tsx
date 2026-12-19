/** T9 §1 structural guard for `/settings`: runs controller mount effects synchronously during SSR. */
import { readFileSync } from "node:fs";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Settings, Store } from "@/lib/types";

const BASE: Settings = { trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true,
  slotTimes: {}, shiftMinutes: 0, changedAt: null };
const DEFAULT_STORE: Store = { version: 1, firstOpenedAt: "2026-09-01", settings: BASE, days: {}, foods: {} };
const PINNED_STORE: Store = { ...DEFAULT_STORE, settings: { ...BASE, trainingKcal: 2400, restKcal: 2000,
  proteinG: 150, proteinLocked: false, changedAt: "2026-09-16T10:00:00.000Z" } };
const PAGE_EFFECTS = 3;
let current: Store = DEFAULT_STORE;
let effectBudget = 0;
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()),
  useEffect: (fn: () => void | (() => void)) => { if (effectBudget > 0) { effectBudget -= 1; fn(); } } }));
vi.mock("@/lib/settings/date", async (orig) => ({ ...(await orig<typeof import("@/lib/settings/date")>()), todayIso: () => "2026-09-17" }));
vi.mock("next/image", () => ({
  default: ({ src, alt, className, sizes, draggable }: {
    src: string; alt: string; className?: string; sizes?: string; draggable?: boolean;
    // eslint-disable-next-line @next/next/no-img-element -- test double for next/image
  }) => <img src={src} alt={alt} className={className} sizes={sizes} draggable={draggable} loading="lazy" />,
}));
vi.mock("@/lib/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/store")>()), loadStore: () => current, saveStore: () => {},
}));
vi.mock("@/lib/health-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/health-client")>()), fetchDaily: () => new Promise(() => {}) }));
vi.mock("@/lib/estimator-client", async (orig) => ({ ...(await orig<typeof import("@/lib/estimator-client")>()),
  fetchExpenditure: () => new Promise(() => {}), fetchTargets: () => new Promise(() => {}) }));
const noop = () => {};
vi.stubGlobal("window", { addEventListener: noop, removeEventListener: noop, setInterval: () => 0, clearInterval: noop,
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) });

let SettingsPage: ComponentType | null = null;
beforeAll(async () => { SettingsPage = (await import("@/app/settings/page")).default; }, 20_000);
const markupFor = (store: Store) => {
  current = store; effectBudget = PAGE_EFFECTS; const Page = SettingsPage!; return renderToStaticMarkup(<Page />);
};
const SUB_SECTIONS = new Set(["Meals per day", "Meal times", "Export", "Sync", "Send feedback", "Sign out"]);
const SECTIONS = [
  "Your details", "Health connections", "AI Connectors &amp; MCP", "Goals &amp; targets", "Water",
  "Cuisines and country", "Background", "How JADOS works", "Schedule &amp; reminders", "Meals per day",
  "Meal times", "Data &amp; account", "Export", "Sync", "Send feedback", "Sign out", "Who handles your data",
];
const GROUPS = SECTIONS.filter((s) => !SUB_SECTIONS.has(s));
const CARDS = ["Your profile", "Meals per day", "Shift the whole day", "One slot’s own time", "Time zone", "Calendar reminders", "Export"];
const matchesOf = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
const headingsOf = (html: string, tag: "h1" | "h2" | "h3") => matchesOf(html, new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("the effect budget", () => {
  it("matches the number of effects the settings controller actually mounts", () => {
    expect(readFileSync("components/settings/use-settings-controller.ts", "utf8").match(/^\s*useEffect\(/gm) ?? [])
      .toHaveLength(PAGE_EFFECTS);
  });
});

describe("the settings page's structure is fixed by its state", () => {
  it("renders sections in user order with second-person copy", () => {
    const markup = markupFor(DEFAULT_STORE);
    const top = ["Your details", "Health connections", "Goals &amp; targets", "Schedule &amp; reminders", "Data &amp; account"];
    const pos = top.map((h) => markup.indexOf(h));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect(pos).toEqual([...pos].sort((a, b) => a - b));
    expect(markup).not.toContain("What you burn"); expect(markup).not.toContain("Weight trend");
    expect(markup.indexOf("Account email")).toBeGreaterThan(pos.at(-1)!);
    expect(markup).not.toMatch(/\b(?:devin|she|her)\b|ingest token/i);
  });
  it("keeps guidance disclosed, body fields singular, and targets consolidated", () => {
    const markup = markupFor(DEFAULT_STORE);
    for (const gone of ["Working around a job", "Food preferences", "Body profile &amp; units"]) expect(markup).not.toContain(gone);
    for (const lbl of ["Height unit", "Weight unit", "Birth year", "Body fat percentage"]) {
      expect(markup).not.toContain(`aria-label="${lbl}"`);
    }
    expect([markup.match(/Calendar reminders/g)?.length, markup.match(/>Height</g)?.length,
      markup.match(/aria-label="Goals &amp; targets"/g)?.length]).toEqual([1, 1, 1]);
  });
  it("JA-007: names the saved time zone, or says so when unset or unread", () => {
    const zoned = (timeZone?: string | null): Store =>
      ({ ...DEFAULT_STORE, settings: { ...BASE, ...(timeZone === undefined ? {} : { timeZone }) } });
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const saved = here === "Pacific/Auckland" ? "America/Denver" : "Pacific/Auckland";
    expect(markupFor(zoned(saved))).toContain(`>${saved}</span>`);
    for (const [val, words] of [
      [null, "No time zone saved yet"], ["  ", "No time zone saved yet"], [undefined, "Not loaded yet"],
    ] as const) {
      const markup = markupFor(zoned(val));
      expect(markup).toContain(`>${words}</span>`); expect(markup).not.toContain(here);
    }
  });
  it.each([["unpinned", DEFAULT_STORE, false], ["pinned", PINNED_STORE, true]] as const)(
    "renders %s plan structure with expected Reset button placement", (_, store, hasReset) => {
      const markup = markupFor(store);
      expect(headingsOf(markup, "h1")).toEqual(["Profile"]);
      expect(matchesOf(markup, /<section[^>]*\baria-label="([^"]*)"/g)).toEqual(SECTIONS);
      expect(headingsOf(markup, "h2")).toEqual(GROUPS);
      expect(headingsOf(markup, "h3")).toEqual(CARDS);
      for (const h of GROUPS) {
        const name = esc(h);
        expect(markup).toMatch(new RegExp(`<section[^>]*aria-label="${name}"[^>]*>(?:(?!<section|<h[1-6])[\\s\\S])*<h2[^>]*>${name}</h2>`));
      }
      const hasBtn = matchesOf(markup, /<button[^>]*>([\s\S]*?)<\/button>/g).includes("Reset to your plan");
      expect(hasBtn).toBe(hasReset);
      if (hasReset) {
        const reset = markup.indexOf(">Reset to your plan<");
        expect(reset).toBeGreaterThan(markup.indexOf('aria-label="Goals &amp; targets"'));
        expect(reset).toBeLessThan(markup.indexOf('aria-label="Water"'));
      }
    },
  );
});
