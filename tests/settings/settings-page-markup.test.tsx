/** Structural guard for `/settings`, closed and with every row open: runs controller mount effects synchronously during SSR. */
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
const rows = vi.hoisted(() => ({ open: false }));
vi.mock("@/components/settings/use-open-rows", () => ({ useOpenRows: () => (id: string) => ({ id, open: rows.open, onOpenChange: () => {} }) }));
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
const markupFor = (store: Store, open = true) => {
  current = store; rows.open = open; effectBudget = PAGE_EFFECTS; const Page = SettingsPage!; return renderToStaticMarkup(<Page />);
};
const ROWS = ["Body &amp; targets", "Meals", "Food &amp; water", "What your coach knows", "Connections", "Account"];
const SECTIONS = ["Body &amp; targets", "What sets your targets", "Meals", "Meals per day", "Meal times", "Food &amp; water", "Cuisines and country", "Water",
  "What your coach knows", "Connections", "Other AI apps", "Account", "Sync", "Sign out"];
const GROUPS = ["What sets your targets", "Meals per day", "Shift the whole day", "Give one meal its own time", "Calendar reminders",
  "Cuisines, country and taste", "Water", "Other AI apps", "Download your data"];
const matchesOf = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
const headingsOf = (html: string, tag: "h1" | "h2" | "h3") => matchesOf(html, new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"));

describe("the effect budget", () => {
  it("matches the number of effects the settings controller actually mounts", () => {
    expect(readFileSync("components/settings/use-settings-controller.ts", "utf8").match(/^\s*useEffect\(/gm) ?? [])
      .toHaveLength(PAGE_EFFECTS);
  });
});

describe("the settings page's structure is fixed by its state", () => {
  it("is one short menu: the agent, then six closed rows that say what is set and hold nothing yet", () => {
    const markup = markupFor(DEFAULT_STORE, false);
    expect([headingsOf(markup, "h1"), matchesOf(markup, /<section[^>]*\baria-label="([^"]*)"/g), headingsOf(markup, "h3")]).toEqual([["Settings"], ROWS, []]);
    expect(headingsOf(markup, "h2")).toEqual(["Body &amp; targetsLoading your targets…", "Meals3 meals a day, first at 8:00 am",
      "Food &amp; waterYour foods, cuisines and water goal",
      "What your coach knowsFacts it uses, and the switch to turn that off", "ConnectionsApple Health, Oura and other AI apps", "AccountChecking…"]);
    // One button to finish the profile, the agent and the rows. Nothing else to tap.
    expect(markup.match(/<a |<button/g)).toHaveLength(2 + ROWS.length);
    expect(markup.indexOf('href="/settings/agent"')).toBeLessThan(markup.indexOf(ROWS[0]));
  });
  it.each([["unpinned", DEFAULT_STORE, GROUPS], ["pinned", PINNED_STORE, [GROUPS[0], "Set your own numbersIn use", ...GROUPS.slice(1)]]] as const)("holds the same groups in the same order, %s, with every row open", (_, store, groups) => {
    const markup = markupFor(store);
    expect(headingsOf(markup, "h1")).toEqual(["Settings"]);
    expect(matchesOf(markup, /<section[^>]*\baria-label="([^"]*)"/g)).toEqual(SECTIONS);
    expect(headingsOf(markup, "h2")).toHaveLength(ROWS.length);
    expect(headingsOf(markup, "h3")).toEqual(groups);
  });
  it("speaks to the person, names nobody, and shows each thing once", () => {
    const markup = markupFor(DEFAULT_STORE);
    expect(markup).not.toMatch(/\b(?:devin|she|her)\b|ingest token/i);
    for (const gone of ["What you burn", "Weight trend", "Working around a job", "Food preferences", "Body profile &amp; units",
      "Height unit", "Weight unit", "Birth year", "Body fat percentage", "Who keeps you company"]) expect(markup).not.toContain(gone);
    for (const once of ["Calendar reminders", "Your details", "Account email", "Who handles your data"]) {
      expect(markup.toLowerCase().split(once.toLowerCase()).length - 1, once).toBe(1);
    }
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
});
