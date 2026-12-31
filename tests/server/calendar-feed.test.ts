/** The calendar that keeps itself up to date: the private address, and what a calendar app reads there. Everything in it is made up. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { hashToken, toBytea } from "@/lib/server/tokens";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { claimsOf, expectJson, jsonReq, makeFakeSupabase, repeatUuid, type DbRow, type QueryState } from "./_helpers";
import { MEAL_1_OVERRIDE, REVISION_ROW } from "../coach/context-fixtures";

const [A, B] = [repeatUuid("a"), repeatUuid("b")], ORIGIN = "https://app.test", NOW = new Date("2027-03-10T12:00:00Z"), TODAY = "2027-03-10";
let tables: Record<string, DbRow[]>, broken: Record<string, string>, asked: QueryState[], users: Record<string, DbRow | null>, authDown: boolean;
const getClaims = vi.fn(), keys: string[] = [];
const fake = () => makeFakeSupabase(tables, {
  auth: { getClaims, admin: { getUserById: async (id: string) => authDown ? { data: { user: null }, error: { status: 500, code: "unexpected_failure" } }
    : users[id] ? { data: { user: { id, ...users[id] } }, error: null } : { data: { user: null }, error: { status: 404, code: "user_not_found" } } } } as never,
  onQuery: (s) => { asked[asked.length] = s; return broken[s.table] ? { data: null, error: { code: broken[s.table], message: "made-up database detail" } } : undefined; },
});
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => fake() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => fake() }));
const { GET, POST, PATCH, DELETE } = await import("@/app/api/calendar/feed/route");
const { GET: open } = await import("@/app/api/calendar/feed/[file]/route");

const as = (user: string, method: string, body?: unknown) => { getClaims.mockResolvedValue(claimsOf(user)); return jsonReq(`${ORIGIN}/api/calendar/feed`, body, { method, headers: { [ACCOUNT_HEADER]: user } }); };
const turnOn = async (user = A) => (await expectJson<{ path: string }>(await POST(as(user, "POST")), 200)).path;
/** As a calendar app does: no cookie, no account header. */
const visit = (path: string) => open(new Request(ORIGIN + path, { headers: { "x-real-ip": "203.0.113.9" } }), { params: Promise.resolve({ file: path.split("/").pop()! }) });
type Event = Record<string, string>;
const eventsOf = (ics: string): Event[] => ics.replace(/\r\n /g, "").split("BEGIN:VEVENT\r\n").slice(1)
  .map((part) => Object.fromEntries(part.split("BEGIN:VALARM")[0].split("\r\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)])));
const calendar = async (path: string) => { const res = await visit(path); expect(res.status).toBe(200); return (await res.text()); };
const starts = (events: Event[], date = TODAY) => events.map((e) => e.DTSTART).filter((s) => s?.startsWith(date.replaceAll("-", "")));
const day = (local_date: string, item_overrides: DbRow = {}, more: DbRow = {}): DbRow => ({ user_id: A, local_date, day_type_override: null, floor_day: false, swaps: {}, slot_notes: { "meal-1": "made-up note" }, item_overrides, eaten_slots: {}, ...more });
const program = JSON.parse(JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: TODAY, days: 3 }))) as DbRow;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); const store = memoryRateLimitStore(); keys.length = 0;
  setRateLimitStore({ hit: (key, ...rest) => { keys[keys.length] = key; return store.hit(key, ...rest); } });
  [broken, asked, users, authDown] = [{}, [], { [A]: {}, [B]: {} }, false];
  tables = { calendar_feeds: [], user_settings: [{ user_id: A, time_zone: "America/Denver", slot_times: {}, shift_minutes: 0, meals_per_day: 3, notes: "made-up" }], target_profiles: [], plan_days: [], training_plans: [] };
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setRateLimitStore(null); resetRateLimits(); });

describe("the private address", () => {
  it("is shown once, stored only as a hash, and turned off for good", async () => {
    expect(await expectJson(await GET(as(A, "GET")), 200)).toEqual({ available: true, on: false, names: false });
    const res = await POST(as(A, "POST")), { path, ...rest } = await expectJson<{ path: string }>(res, 200);
    expect(rest).toEqual({ available: true, on: true, names: false }); expect(res.headers.get("cache-control")).toBe("private, no-store");
    const token = /^\/api\/calendar\/feed\/([A-Za-z0-9_-]{43})\.ics$/.exec(path)![1];
    expect(tables.calendar_feeds).toEqual([expect.objectContaining({ user_id: A, token_hash: toBytea(hashToken(token)) })]);
    expect(JSON.stringify([tables, asked, keys])).not.toContain(token);
    expect(JSON.stringify(await expectJson(await GET(as(A, "GET")), 200))).toBe('{"available":true,"on":true,"names":false}');
    expect((await visit(path)).status).toBe(200);
    expect(await expectJson(await DELETE(as(A, "DELETE")), 200)).toEqual({ available: true, on: false, names: false });
    expect((await visit(path)).status).toBe(404); expect(tables.calendar_feeds).toEqual([]);
  });
  it("is replaced by a new one, which keeps the choice about names; the old one ends at once", async () => {
    const old = await turnOn(); expect(await expectJson(await PATCH(as(A, "PATCH", { names: true })), 200)).toEqual({ available: true, on: true, names: true });
    tables.calendar_feeds[0].show_names = true; const next = await turnOn();
    expect(next).not.toBe(old); expect([(await visit(old)).status, (await visit(next)).status]).toEqual([404, 200]);
    expect(tables.calendar_feeds).toHaveLength(1); expect(tables.calendar_feeds[0].show_names).toBe(true);
  });
  it("gives one and the same answer to every address that opens nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); const old = await turnOn(), locked = await turnOn(B); await turnOn();
    users[B] = { banned_until: "2127-01-01T00:00:00Z" };
    const seen = async (path: string) => { const res = await visit(path); return [res.status, await res.text(), Object.fromEntries(res.headers)]; };
    const wrong = await seen(`/api/calendar/feed/${"A".repeat(43)}.ics`);
    expect(wrong[0]).toBe(404); expect((wrong[2] as Record<string, string>)["cache-control"]).toBe("private, no-store");
    for (const path of [old, locked, old.replace(".ics", ""), "/api/calendar/feed/.ics", `/api/calendar/feed/${"%".repeat(43)}.ics`]) expect(await seen(path), path).toEqual(wrong);
    users[B] = null; expect(await seen(locked)).toEqual(wrong);
    users[B] = { deleted_at: "2027-03-09T00:00:00Z" }; expect(await seen(locked)).toEqual(wrong);
    users[B] = { banned_until: "2027-03-09T00:00:00Z" }; expect((await visit(locked)).status).toBe(200);
    expect(console.error).not.toHaveBeenCalled();
  });
  it("opens signed out, sets no cookie and stays out of shared caches", async () => {
    const path = await turnOn(); getClaims.mockClear(); const res = await visit(path);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8"); expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("set-cookie")).toBeNull(); expect(res.headers.get("x-robots-tag")).toBe("noindex"); expect(getClaims).not.toHaveBeenCalled();
  });
  it("is limited by the address it is read from, before anything is looked up", async () => {
    for (let n = 0; n < 300; n += 1) await visit("/api/calendar/feed/nothing.ics");
    asked.length = 0; const res = await visit(await turnOn()); expect(res.status).toBe(429); expect(asked.filter((s) => s.op === "select")).toEqual([]);
  });
  it("says that it is not available until the migration is applied, and breaks nothing", async () => {
    broken.calendar_feeds = "PGRST205"; vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await expectJson(await GET(as(A, "GET")), 200)).toEqual({ available: false, on: false, names: false });
    expect((await expectJson(await POST(as(A, "POST")), 503)).error).toBe("unavailable");
    expect((await visit(`/api/calendar/feed/${"A".repeat(43)}.ics`)).status).toBe(404);
  });
});

describe("what a calendar app reads", () => {
  it("holds the meals of two weeks at the hour of the person's own day, and moves a changed one", async () => {
    const path = await turnOn(), first = eventsOf(await calendar(path)), ids = first.map((e) => e.UID);
    expect(new Set(ids).size).toBe(ids.length); expect(first).toHaveLength(15 * 3);
    expect([first[0].DTSTART, first[first.length - 1].DTSTART]).toEqual(["20270309T080000", "20270323T183000"]);
    // No time zone and no "Z": 8 stays 8 on the day the clocks change (14 March in Denver), and for somebody who travels.
    expect(starts(first, "2027-03-14")).toEqual(["20270314T080000", "20270314T123000", "20270314T183000"]);
    tables.user_settings[0].shift_minutes = 30; tables.plan_days = [day(TODAY, { "meal-2": { baseMealId: null, components: [], followPlan: true, time: "14:15" } })];
    const next = eventsOf(await calendar(path));
    expect(next.map((e) => e.UID)).toEqual(ids); expect(starts(next)).toEqual(["20270310T083000", "20270310T141500", "20270310T190000"]);
  });
  it("starts from the day it is where the person lives, and keeps a late meal in order", async () => {
    tables.user_settings[0] = { ...tables.user_settings[0], time_zone: "Pacific/Auckland", slot_times: { "meal-3": "23:55" } }; vi.setSystemTime(new Date("2027-03-10T20:00:00Z"));
    const ics = await calendar(await turnOn()), events = eventsOf(ics);
    expect(events[0].DTSTART).toBe("20270310T080000"); expect(ics).toContain("X-WR-TIMEZONE:Pacific/Auckland");
    expect(events[2]).toMatchObject({ DTSTART: "20270310T235500", DTEND: "20270311T001000" });
  });
  it("reminds before each meal, as the file does, and blocks no time", async () => {
    const ics = await calendar(await turnOn());
    expect(ics.match(/BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Meal \d\r\nTRIGGER:-PT15M\r\nEND:VALARM/g)).toHaveLength(45);
    expect(ics.match(/TRANSP:TRANSPARENT/g)).toHaveLength(45);
  });
  it("counts the meals by the target when the person chose no number, and leaves out a skipped one", async () => {
    tables.user_settings[0].meals_per_day = null; tables.target_profiles = [{ ...REVISION_ROW, user_id: A }, { ...REVISION_ROW, id: "x", user_id: A, rev: 4, effective_from: "2027-03-12", training_macros: { kcal: 2800, protein: 140, carbs: 330, fat: 90 } }];
    tables.plan_days = [day("2027-03-11", { "meal-1": { baseMealId: null, components: [], cleared: true }, "meal-2": { baseMealId: null, components: [], removed: true } })];
    const events = eventsOf(await calendar(await turnOn()));
    expect([TODAY, "2027-03-11", "2027-03-12"].map((d) => starts(events, d).length)).toEqual([4, 2, 5]);
  });
  it("says only Meal and Workout until the person allows names, and never more than names", async () => {
    tables.plan_days = [day(TODAY, { "meal-2": { ...MEAL_1_OVERRIDE, title: "Rice, beans\r\nATTACH:made-up" } }, { slot_notes: { "meal-2": "made-up note" } })];
    tables.training_plans = [{ user_id: A, rev: 1, program, week: null }]; tables.target_profiles = [{ ...REVISION_ROW, user_id: A }];
    const path = await turnOn(), plain = await calendar(path), titles = eventsOf(plain).map((e) => e.SUMMARY);
    expect([...new Set(titles)].sort()).toEqual(["Meal 1", "Meal 2", "Meal 3", "Workout"]);
    tables.calendar_feeds[0].show_names = true; const named = await calendar(path), today = eventsOf(named).filter((e) => (e.DTSTART ?? e["DTSTART;VALUE=DATE"]).startsWith("20270310"));
    expect(today.map((e) => e.SUMMARY)).toEqual(["Meal 1", "Meal 2: Rice\\, beans ATTACH:made-up", "Meal 3", expect.stringMatching(/^Workout: \S/)]);
    expect(eventsOf(named).map((e) => e.UID)).toEqual(eventsOf(plain).map((e) => e.UID));
    for (const ics of [plain, named]) expect(ics).not.toMatch(/kcal|protein|macro|2200|note|\nATTACH/i);
  });
  it("puts planned workouts on their day without an hour or an alarm, moved ones too", async () => {
    tables.training_plans = [{ user_id: A, rev: 1, program: null, week: { start: TODAY, count: 2, name: "Made-up strength" } }];
    const path = await turnOn(), workouts = async () => eventsOf(await calendar(path)).filter((e) => e.SUMMARY === "Workout");
    expect((await workouts()).map((e) => [e["DTSTART;VALUE=DATE"], e["DTEND;VALUE=DATE"]])).toEqual([["20270310", "20270311"], ["20270313", "20270314"], ["20270317", "20270318"], ["20270320", "20270321"]]);
    const before = JSON.stringify(program.days); tables.training_plans[0] = { user_id: A, rev: 2, program, week: null }; const own = (await workouts()).map((e) => e["DTSTART;VALUE=DATE"]);
    const [from, to] = [own[0], "20270323"].map((d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`);
    tables.training_plans[0].program = { ...program, moves: [{ from, to }] }; expect(JSON.stringify(program.days)).toBe(before);
    expect((await workouts()).map((e) => e["DTSTART;VALUE=DATE"])).toEqual([...own.slice(1), "20270323"]);
  });
  it("leaves the name out of a meal with a food on Avoid", async () => {
    tables.calendar_feeds = []; tables.plan_days = [day(TODAY, { "meal-1": MEAL_1_OVERRIDE })];
    tables.user_foods = [{ id: "f1", user_id: A, name: "Chicken breast", per_100g: {}, created_at: "2027-01-01T00:00:00Z", deleted_at: null, unit: "oz", per_unit: { protein: 8, carbs: 0, fat: 1 } }];
    tables.food_refs = [{ id: "r1", kind: "user", user_food_id: "f1" }]; tables.user_food_prefs = [{ user_id: A, food_ref_id: "r1", status: "eats", role: "protein", no_cook: false, note: null, updated_at: "2027-01-01T00:00:00Z" }];
    const path = await turnOn(); tables.calendar_feeds[0].show_names = true;
    expect(await calendar(path)).toContain("SUMMARY:Meal 1: Chicken and rice"); tables.user_food_prefs[0].status = "avoid";
    expect(await calendar(path)).not.toContain("Chicken");
  });
  it.each(["user_settings", "plan_days", "target_profiles", "training_plans"])("is an error when %s cannot be read, because a shorter calendar would delete events", async (table) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {}), path = await turnOn(); broken[table] = "XX000";
    const res = await visit(path); expect(res.status).toBeGreaterThanOrEqual(500); expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.stringify(error.mock.calls.map((c) => c.map(String)))).not.toContain(path.split("/").pop()!.slice(0, 43));
  });
  it("is an error, and not an empty answer, when the account cannot be checked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); const path = await turnOn(); authDown = true; expect((await visit(path)).status).toBe(500);
  });
  it("reads only the rows of the account that the address belongs to", async () => {
    const path = await turnOn(); asked.length = 0; await calendar(path);
    for (const s of asked.filter((q) => q.table !== "calendar_feeds")) expect(s.filters, s.table).toContainEqual({ op: "eq", col: "user_id", val: A });
    expect(asked.map((s) => s.table).sort()).toEqual(["calendar_feeds", "plan_days", "target_profiles", "training_plans", "user_settings"]);
  });
});
