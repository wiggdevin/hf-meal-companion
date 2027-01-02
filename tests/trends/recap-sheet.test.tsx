// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEADLINES } from "@/lib/fetch-with-deadline";
import { NO_HOLDS, targetEligibility, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import { defaultStore } from "@/lib/store";
import type { HealthWindow, NightWindow, WorkoutWindow } from "@/lib/trends/sources";
import type { Store } from "@/lib/types";
import { healthRow, measuredEntry } from "./fixtures";

const asked = vi.hoisted(() => ({ health: [] as string[], nights: [] as string[], workouts: [] as string[], holds: 0 }));
const answers = vi.hoisted(() => ({ holds: null as unknown, health: null as unknown, nights: null as unknown, workouts: null as unknown }));
vi.mock("@/lib/device/account", async (orig) => ({ ...(await orig<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => ({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", epoch: 1 }) }));
vi.mock("@/lib/profile/stored-eligibility", () => ({ readStoredEligibility: async () => { asked.holds += 1; return answers.holds; } }));
vi.mock("@/lib/trends/sources", async (orig) => ({ ...(await orig<typeof import("@/lib/trends/sources")>()),
  readHealthWindow: async (_: unknown, from: string, to: string) => { asked.health.push(`${from}..${to}`); return answers.health; },
  readNightWindow: async (_: unknown, from: string, to: string) => { asked.nights.push(`${from}..${to}`); return answers.nights; },
  readWorkoutWindow: async (_: unknown, from: string, to: string) => { asked.workouts.push(`${from}..${to}`); return answers.workouts; },
  readWaterWindow: async () => new Map(), readWaterGoal: async () => null }));

const { default: TrendsSlot } = await import("@/components/today/overview/TrendsSlot");
await import("@/app/_today/sheets");
await import("@/components/today/overview/RecapSheet");
const TODAY = "2026-10-21", DAY = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
const makeStore = (birthYear = 1990): Store => {
  const s = defaultStore();
  s.days = Object.fromEntries(["2026-10-12", "2026-10-13"].map((date) => [date, { date, extras: [measuredEntry(date, 2050, 140)] }]));
  s.settings = { ...s.settings, birthYear, activeTargetProfile: { revision: 1, rev: 1, effectiveFrom: "2026-09-01",
    training: DAY, rest: DAY, pins: { trainingKcal: null, restKcal: null, proteinG: null } } as never };
  return s;
};
const set = (over: { holds?: TargetEligibility | null; health?: HealthWindow; nights?: NightWindow; workouts?: WorkoutWindow } = {}) => Object.assign(answers, {
  holds: NO_HOLDS, health: { status: "ok", rows: [healthRow("2026-10-14", { steps: 6400, body_mass_kg: 70 })] }, nights: { status: "ok", minutes: new Map([["2026-10-13", 430]]) },
  workouts: { status: "ok", workouts: [{ date: "2026-10-15", name: "Run", minutes: 30, metres: 5000 }] }, ...over });
const settle = () => act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); });
const open = async (store = makeStore()) => {
  render(<TrendsSlot data={{ date: TODAY, today: TODAY, when: "today", targets: DAY, consumed: DAY, partial: false, next: null, planned: 0, store }} active />);
  await settle(); fireEvent.click(screen.getByRole("button", { name: /^Calories:/ })); await settle();
  Object.assign(asked, { health: [], nights: [], workouts: [] });
  fireEvent.click(screen.getByRole("button", { name: "Recap" }));
  const sheet = await screen.findByRole("dialog", { name: "Recap" }); await settle(); return within(sheet);
};
const labels = (sheet: ReturnType<typeof within>) => sheet.queryAllByRole("term").map((t: HTMLElement) => t.textContent);

beforeEach(() => { Object.assign(asked, { health: [], nights: [], workouts: [], holds: 0 }); set(); });
afterEach(cleanup);

describe("Recap in Your week", () => {
  it("opens on the last full week, pages back and forward, and reads each period once in three calls", async () => {
    const sheet = await open();
    expect(sheet.getByText("Oct 12 to Oct 18")).toBeTruthy();
    expect([asked.health, asked.nights, asked.workouts]).toEqual([["2026-09-21..2026-10-18"], ["2026-10-04..2026-10-17"], ["2026-10-05..2026-10-18"]]);
    expect(labels(sheet)).toEqual(["Days logged", "Days on target", "Calories", "Protein", "Workouts", "Sleep", "Steps", "Weight trend"]);
    expect([Boolean(sheet.getByText("2,050 kcal a day")), Boolean(sheet.getByText("30 min, 3.11 mi.")), (sheet.getByRole("button", { name: "Next week" }) as HTMLButtonElement).disabled]).toEqual([true, true, true]);
    set({ health: { status: "ok", rows: [] }, nights: { status: "ok", minutes: new Map() } });
    fireEvent.click(sheet.getByRole("button", { name: "Previous week" })); await settle();
    expect([Boolean(sheet.getByText("Oct 5 to Oct 11")), Boolean(sheet.getByText("Nothing was recorded that week."))]).toEqual([true, true]);
    fireEvent.click(sheet.getByRole("button", { name: "Next week" })); await settle();
    expect([sheet.getAllByRole("term").length, asked.health.length, asked.holds]).toEqual([8, 2, 1]);
    fireEvent.click(sheet.getByRole("tab", { name: "Month" })); await settle();
    expect([Boolean(sheet.getByText("September 2026")), asked.health.at(-1)]).toEqual([true, "2026-07-18..2026-09-30"]);
    fireEvent.click(sheet.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Recap" })).toBeNull());
  });

  it("names its figures after its own tabs, not after the tabs of the card behind it", async () => {
    const sheet = await open();
    expect(sheet.getByRole("tabpanel", { name: "Week" })).toBeTruthy();
    fireEvent.click(sheet.getByRole("tab", { name: "Month" })); await settle();
    expect(sheet.getByRole("tabpanel", { name: "Month" })).toBeTruthy();
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it("shows what the phone holds when an answer never comes, and says what is missing", async () => {
    const limit = DEADLINES.foods; DEADLINES.foods = 30;
    try {
      set({ nights: new Promise(() => {}) as never });
      const sheet = await open();
      await waitFor(() => expect(sheet.getByText("Sleep can't be read right now.")).toBeTruthy());
      expect(labels(sheet)).toEqual(["Days logged", "Days on target", "Calories", "Protein", "Workouts", "Steps", "Weight trend"]);
    } finally { DEADLINES.foods = limit; }
  });

  it("does not say that nothing was recorded where a weigh-in is only hidden", async () => {
    const store = makeStore(); store.days = {};
    set({ holds: targetEligibility({ conditions: ["Pregnant"] }), health: { status: "ok", rows: [healthRow("2026-10-14", { body_mass_kg: 70 })] },
      nights: { status: "ok", minutes: new Map() }, workouts: { status: "ok", workouts: [] } });
    const sheet = await open(store);
    expect([sheet.queryByText(/^Nothing was recorded/), Boolean(sheet.getByText("No food, workouts, sleep or steps recorded."))]).toEqual([null, true]);
  });

  it("shows a distance in the unit picked in Train", async () => {
    localStorage.setItem("smc:u:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:training-prefs", JSON.stringify({ distanceUnit: "km" }));
    expect((await open()).getByText("30 min, 5 km.")).toBeTruthy();
    localStorage.clear();
  });

  it("names what was not recorded in one line", async () => {
    set({ health: { status: "ok", rows: [] }, nights: { status: "ok", minutes: new Map() }, workouts: { status: "ok", workouts: [] } });
    expect((await open()).getByText("No workouts, sleep, steps or weigh-ins recorded.")).toBeTruthy();
  });

  it("shows no calories and no weight for a hold, for someone under 18, or while the answers cannot be read", async () => {
    const without = ["Days logged", "Protein", "Workouts", "Sleep", "Steps"];
    set({ holds: targetEligibility({ conditions: ["Pregnant"] }) });
    let sheet = await open(); expect([labels(sheet), sheet.queryByText(/calor|kcal|weigh/i)]).toEqual([without, null]);
    cleanup(); set(); sheet = await open(makeStore(2010)); expect(labels(sheet)).toEqual(without);
    cleanup(); set({ holds: null }); sheet = await open();
    expect([labels(sheet), Boolean(sheet.getByText("Calories and weight can't be read right now."))]).toEqual([without, true]);
    set(); fireEvent.click(sheet.getByRole("button", { name: "Try again" })); await settle();
    expect([labels(sheet).length, sheet.queryByRole("button", { name: "Try again" })]).toEqual([8, null]);
  });
});
