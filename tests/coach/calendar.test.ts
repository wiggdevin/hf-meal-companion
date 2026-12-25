import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calendarGuidance, calendarState, toolsFor } from "@/lib/coach/calendar";
import { COACH_REGISTRY } from "@/lib/coach/registry";
import { HttpError } from "@/lib/server/auth";
import { verifyReply } from "@/lib/coach/verify";
import { claimsFree, knownFree, withoutFree } from "@/lib/server/coach-turn/free-claim";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const DAYS = { calendar: "main calendar only", zone: "America/Denver", days: [{ date: "2026-09-20", weekday: "Sunday", busy: ["09:00-10:30"] }] };
const FINAL = { kind: "final", text: "Train at 11:00, after your busy morning.", actions: [] };
const call = (from = "2026-09-20", to = from) => ({ kind: "tool", calls: [{ name: "get_busy_times", args: { from, to } }] });
const THREAD = "3f1b1a2c-0000-4000-8000-000000000800"; let n = 0;
/** One turn, and what the model was given each time that it was asked. */
async function turn(row: { lost_at: string | null } | null, answers: unknown[], { busyTimes = vi.fn(async () => DAYS as unknown), readErrors = {}, text = "When can I train tomorrow?", stored = [] }: { text?: string; stored?: [string, string][]; busyTimes?: ReturnType<typeof vi.fn<(userId: string, days: { from: string; to: string }) => Promise<unknown>>>; readErrors?: Record<string, { message: string }> } = {}) {
  const user = `u-calendar-${++n}`, given: string[] = [], db = makeFakeDb({ readErrors, tables: { coach_threads: stored.length ? [{ id: THREAD, user_id: user, kind: "chat", summary: null }] : [], coach_messages: stored.map(([role, content], seq) => ({ id: `3f1b1a2c-0000-4000-8000-0000000007${seq + 10}`, thread_id: THREAD, user_id: user, seq: seq + 1, role, content, tool_calls: null, deflected: false, created_at: "2026-09-19T15:00:00Z" })), calendar_connections: [{ user_id: "somebody-else", lost_at: null }, ...(row ? [{ user_id: user, ...row }] : [])] } });
  const generate = vi.fn(async (transcript: unknown) => { given[given.length] = JSON.stringify(transcript); return answers[given.length - 1]; });
  const done = await runFakeTurn(db.client, user, { threadId: stored.length ? THREAD : null, messageId: `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, text, now: "2026-09-19T10:00:00-06:00", tz: "America/Denver" },
    { generate: generate as never, ports: { ...emptyCoachPorts, busyTimes } as never, now: () => 0, verifyReply });
  return { user, given, busyTimes, reply: done.messages.at(-1)?.content };
}

beforeEach(() => { for (const [k, v] of Object.entries({ COACH_ENABLED: "1", TYPESAFE_API_KEY: "", HEALTH_TOKEN_KEY: randomBytes(32).toString("base64"), GOOGLE_CALENDAR_CLIENT_ID: "c", GOOGLE_CALENDAR_CLIENT_SECRET: "s", GOOGLE_CALENDAR_REDIRECT_URI: "https://app.test/api/calendar/callback" })) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("what the coach is told about the calendar", () => {
  it("is nothing until the app can connect one", async () => {
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", ""); const { given } = await turn({ lost_at: null }, [FINAL]);
    expect(given[0]).not.toMatch(/THEIR CALENDAR|get_busy_times/); expect(calendarGuidance("off")).toEqual([]);
  });
  it("is that it cannot see it right now, when the connection cannot be read", async () => {
    const { given, reply } = await turn({ lost_at: null }, [FINAL], { readErrors: { calendar_connections: { message: "down" } } });
    expect(given[0]).toContain("THEIR CALENDAR: you cannot see it right now"); expect(given[0]).not.toContain("get_busy_times"); expect(reply).toBe(FINAL.text);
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

describe("what the reply says about their free time", () => {
  const FREE = { kind: "final", text: "Your calendar is free all morning, so train at 9.", actions: [] }, down = () => vi.fn(async () => { throw new HttpError(502, "calendar_unavailable", "Google did not say when they are busy."); });
  it("comes from a look in the calendar", async () => {
    expect((await turn({ lost_at: null }, [call(), FREE])).reply).toBe(FREE.text);
    const looked = await turn({ lost_at: null }, [FREE, call(), FREE]); expect(looked.given[1]).toContain("You said when they are busy or free"); expect(looked.reply).toBe(FREE.text);
  });
  it("is never made up", async () => {
    const line = "I could not see your calendar just now, so check it first: train at 9.";
    expect((await turn({ lost_at: null }, [call(), FREE, FREE], { busyTimes: down() })).reply).toBe(line); expect((await turn({ lost_at: null }, [FREE, FREE])).reply).toBe(line);
    expect((await turn({ lost_at: null }, [FREE, FREE], { readErrors: { calendar_connections: { message: "down" } } })).reply).toBe(line);
    expect((await turn(null, [FREE, FREE])).reply).toBe("I cannot see your calendar until you connect it in Settings, so check it first: train at 9.");
    expect((await turn({ lost_at: "2026-09-01T00:00:00Z" }, [FREE, FREE])).reply).toBe("I cannot see your calendar until you connect it again in Settings, so check it first: train at 9.");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", ""); expect((await turn(null, [FREE, FREE], { text: "When am I free tomorrow?" })).reply).toBe("I cannot see your calendar, so check it first: train at 9.");
  });
  it("can come from what they said, or from a look earlier in the chat", async () => {
    for (const stored of [[["user", "My morning is free tomorrow"], ["assistant", "Good."]], [["user", "when can I run?"], ["assistant", "Your calendar is free until noon."]]] as [string, string][][]) { const { given, reply } = await turn({ lost_at: null }, [FREE], { stored }); expect(given).toHaveLength(1); expect(reply).toBe(FREE.text); }
    const told = await turn({ lost_at: null }, [FREE], { text: "My calendar is empty tomorrow. When can I train?" }); expect(told.reply).toBe(FREE.text);
    expect((await turn({ lost_at: null }, [FREE, FREE], { stored: [["user", "is my morning free tomorrow?"], ["assistant", "I could not see your calendar just now."]] })).reply).not.toBe(FREE.text);
  });
  it("is found in many words, and only where it says something", () => {
    const asked = "am I free tomorrow?";
    for (const said of ["Your calendar is empty.", "Your Google calendar shows a meeting at 10.", "Your calendar for tomorrow looks clear.", "There is nothing in your calendar tomorrow.", "You have a long meeting at 10 in your calendar.", "According to your calendar, 9 is best.", "I checked your calendar: 9 works.", "You are free all morning.", "You're busy until 10.", "You'll be free after 6."]) expect(claimsFree(said, asked), said).toBe(true);
    for (const said of ["I cannot see your calendar.", "Your calendar is not connected, so I cannot see it.", "If your calendar is free at 9, run then.", "Is your calendar free at 9?", "So your calendar is free at 9?", "Look for a free hour in your calendar.", "If you have a meeting in your calendar, eat before it.", "You are free to skip it.", "Rice is free of gluten.", "Nothing is in your calendar until you add it with a tap.", "You can put a run in your calendar.", "Your day looks good."]) expect(claimsFree(said, asked), said).toBe(false);
    expect(claimsFree("You are free to rest, and you are busy enough.", "how was my week?")).toBe(false); expect(claimsFree("You are free after 6, so cook then.", "I'm free after 6, when should I cook?")).toBe(false);
    for (const said of ["If I'm free tomorrow, when can I train?", "My calendar is free tomorrow?", "is my morning free, and when can I train?"]) expect(claimsFree("You are free after 6, so cook then.", said), said).toBe(true);
   
    expect(knownFree([{ role: "user", content: "Am I free tomorrow?" }, { role: "assistant", content: "I cannot see your calendar." }])).toBe(false); expect(knownFree([{ role: "user", content: "I have meetings until 3." }])).toBe(true);
  });
  it("leaves all other advice, also in the same sentence", () => {
    const rest = (said: string) => withoutFree(said, "am I free tomorrow?", "connected"), line = "I could not see your calendar just now";
    for (const [said, left] of [["Your calendar is free all morning.", `${line}.`], ["Your calendar for Monday and Tuesday is free.", `${line}.`], ["You are free at 9, and your calendar is empty after 12. Sleep well.", `${line}. Sleep well.`], ["Rest today, because your ankle is swollen. Your calendar is clear on Friday, so run then.", `Rest today, because your ankle is swollen. ${line}, so check it first: run then.`],
      ["Your calendar is free at 9. You are free at 6 too, but do not run with chest pain.", `${line}. Do not run with chest pain.`]]) expect(rest(said), said).toBe(left);
  });
});
