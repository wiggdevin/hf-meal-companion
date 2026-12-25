import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calendarGuidance, calendarState, toolsFor } from "@/lib/coach/calendar";
import { COACH_REGISTRY } from "@/lib/coach/registry";
import { HttpError } from "@/lib/server/auth";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const DAYS = { calendar: "main calendar only", zone: "America/Denver", days: [{ date: "2026-09-20", weekday: "Sunday", busy: ["09:00-10:30"] }] };
const FINAL = { kind: "final", text: "Train at 11:00, after your busy morning.", actions: [] };
const call = (from = "2026-09-20", to = from) => ({ kind: "tool", calls: [{ name: "get_busy_times", args: { from, to } }] });
let n = 0;
/** One turn, and what the model was given each time that it was asked. */
async function turn(row: { lost_at: string | null } | null, answers: unknown[], { busyTimes = vi.fn(async () => DAYS as unknown), readErrors = {} }: { busyTimes?: ReturnType<typeof vi.fn<(userId: string, days: { from: string; to: string }) => Promise<unknown>>>; readErrors?: Record<string, { message: string }> } = {}) {
  const user = `u-calendar-${++n}`, given: string[] = [], db = makeFakeDb({ readErrors, tables: { calendar_connections: [{ user_id: "somebody-else", lost_at: null }, ...(row ? [{ user_id: user, ...row }] : [])] } });
  const generate = vi.fn(async (transcript: unknown) => { given[given.length] = JSON.stringify(transcript); return answers[given.length - 1]; });
  const done = await runFakeTurn(db.client, user, { threadId: null, messageId: `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, text: "When can I train tomorrow?", now: "2026-09-19T10:00:00-06:00", tz: "America/Denver" },
    { generate: generate as never, ports: { ...emptyCoachPorts, busyTimes } as never, now: () => 0 });
  return { user, given, busyTimes, reply: done.messages.at(-1)?.content };
}

beforeEach(() => { for (const [k, v] of Object.entries({ COACH_ENABLED: "1", TYPESAFE_API_KEY: "", HEALTH_TOKEN_KEY: randomBytes(32).toString("base64"), GOOGLE_CALENDAR_CLIENT_ID: "c", GOOGLE_CALENDAR_CLIENT_SECRET: "s", GOOGLE_CALENDAR_REDIRECT_URI: "https://app.test/api/calendar/callback" })) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("what the coach is told about the calendar", () => {
  it("is nothing until the app can connect one", async () => {
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", ""); const { given } = await turn({ lost_at: null }, [FINAL]);
    expect(given[0]).not.toMatch(/THEIR CALENDAR|get_busy_times/); expect(calendarGuidance("off")).toEqual([]);
  });
  it("is nothing when the connection cannot be read", async () => {
    const { given, reply } = await turn({ lost_at: null }, [FINAL], { readErrors: { calendar_connections: { message: "down" } } }); expect(given[0]).not.toMatch(/THEIR CALENDAR|get_busy_times/); expect(reply).toBe(FINAL.text);
  });
  it("is that it cannot see one that is not connected, or no longer", async () => {
    for (const [row, words, how] of [[null, "THEIR CALENDAR: not connected", "connect Google Calendar in Settings"], [{ lost_at: "2026-09-01T00:00:00Z" }, "THEIR CALENDAR: Google ended the connection", "connect Google Calendar again in Settings"]] as const) {
      const { given } = await turn(row, [FINAL]); expect(given[0]).toContain(words); expect(given[0]).toContain(how); expect(given[0]).not.toContain("get_busy_times");
    }
  });
  it("is the tool, for a person who connected one", async () => {
    const { given, busyTimes, user, reply } = await turn({ lost_at: null }, [call(), FINAL]);
    expect(given[0]).toContain("THEIR CALENDAR: connected"); expect(given[0]).toContain("You cannot put anything in their calendar"); expect(given[0].match(/get_busy_times/g)!.length).toBeGreaterThan(1);
    expect(busyTimes.mock.calls).toEqual([[user, { from: "2026-09-20", to: "2026-09-20" }]]); expect(given[1]).toContain("09:00-10:30"); expect(reply).toBe(FINAL.text);
  });
  it("is why Google gave no answer", async () => {
    const { given } = await turn({ lost_at: null }, [call(), FINAL], { busyTimes: vi.fn(async () => { throw new HttpError(409, "calendar_lost", "Google ended the connection to their calendar. They can connect it again in Settings."); }) });
    expect(given[1]).toContain("Google ended the connection to their calendar");
  });
  it("comes at most twice in a turn", async () => {
    const { given, busyTimes } = await turn({ lost_at: null }, [call(), call("2026-09-21"), call("2026-09-22"), FINAL]); expect(busyTimes).toHaveBeenCalledTimes(2); expect(given[3]).toContain("already called get_busy_times 2 times");
  });
});

it("reads the state of the connection, and leaves all other tools alone", () => {
  expect([[false, false, false], [true, false, false], [true, true, true], [true, true, false]].map(([configured, connected, lost]) => calendarState({ configured, connected, lost }))).toEqual(["off", "none", "lost", "connected"]);
  expect(toolsFor(COACH_REGISTRY, "connected")).toBe(COACH_REGISTRY); for (const state of ["off", "none", "lost"] as const) expect(toolsFor(COACH_REGISTRY, state).map((t) => t.name)).toEqual(COACH_REGISTRY.map((t) => t.name).filter((name) => name !== "get_busy_times"));
});
