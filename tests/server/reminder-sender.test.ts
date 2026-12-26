/** What is due goes to the phones of its own account, and the list says what became of it. The claim itself runs in tests/migrations/reminders-db.test.ts. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deliver, type Delivery } from "@/lib/server/phone-message";
import { messageOf, sendDueReminders } from "@/lib/server/reminder-sender";
import { vapidKeys } from "@/lib/server/vapid";
import { makeFakeSupabase, repeatUuid, type DbRow, type QueryState } from "./_helpers";

vi.mock("@/lib/server/phone-message", () => ({ deliver: vi.fn() }));
const [A, B] = ["a", "b"].map(repeatUuid), KEYS = vapidKeys({ VAPID_PRIVATE_KEY: Buffer.alloc(32, 7).toString("base64") })!;
const DUE_AT = "2026-12-26T17:00:00+00:00", NOW = Date.parse(DUE_AT) + 20_000, SITE = "https://app.test";
const due = (user_id: string, id: string, more: DbRow = {}): DbRow => ({ user_id, id, body: `Words of ${id}`, at_time: "17:00:00", time_zone: "UTC", due_at: DUE_AT, late: false, ...more });
const device = (user_id: string, id: string, show_words = false): DbRow => ({ id, user_id, endpoint: `at-${id}`, p256dh: `p-${id}`, auth: `a-${id}`, show_words, gone_at: null });
let tables: Record<string, DbRow[]>, waiting: DbRow[], clock: number, broken: (state: QueryState) => boolean;
const takes: number[] = [];
const run = () => sendDueReminders(makeFakeSupabase(tables, {
  rpc: async (_name, args) => { takes.push(Number(args.p_max)); return { data: waiting.splice(0, Number(args.p_max)), error: null }; },
  onQuery: (state) => (broken(state) ? { data: null, error: { code: "57014", message: "too slow" } } : undefined),
}), KEYS, { site: SITE, now: () => clock });
const setUp = (...rows: DbRow[]) => { waiting = rows; tables.reminders = rows.map((row) => ({ user_id: row.user_id, id: row.id, last_at: row.due_at, last_result: row.late ? "missed" : null })); };
const results = () => Object.fromEntries(tables.reminders.map((row) => [`${row.user_id === A ? "A" : "B"} ${row.id}`, row.last_result]));
const sentTo = () => vi.mocked(deliver).mock.calls.map(([phone, text]) => [phone.endpoint, JSON.parse(text).body]);
const phonesAnswer = (answers: Record<string, Delivery>) => vi.mocked(deliver).mockImplementation(async (phone) => answers[phone.endpoint] ?? "sent");
beforeEach(() => {
  clock = NOW; takes.length = 0; broken = () => false; phonesAnswer({});
  tables = { reminders: [], notification_devices: [device(A, "a1"), device(A, "a2", true), device(B, "b1", true)] };
  return () => vi.restoreAllMocks();
});

describe("a reminder that is due", () => {
  it("goes to every phone of its account and to no other, with the words only where they are allowed", async () => {
    setUp(due(A, "one"), due(B, "one", { body: "Words of B" }));
    expect(await run()).toEqual({ sent: 2, no_phone: 0, failed: 0, missed: 0 });
    expect(sentTo().sort()).toEqual([["at-a1", "Your reminder for 5:00 pm. Tap to read it."], ["at-a2", "Words of one"], ["at-b1", "Words of B"]]);
    expect(results()).toEqual({ "A one": "sent", "B one": "sent" });
  });
  it("is held by the service for the rest of its hour only", async () => {
    setUp(due(B, "one")); await run(); expect(vi.mocked(deliver).mock.calls[0][3]).toMatchObject({ site: SITE, keepS: 3_580 });
    clock = Date.parse(DUE_AT) + 3_599_000; setUp(due(B, "one")); await run(); expect(vi.mocked(deliver).mock.calls[1][3]).toMatchObject({ keepS: 60 });
  });
  it("is not sent when it is more than an hour late", async () => {
    setUp(due(A, "one", { late: true })); expect(await run()).toMatchObject({ sent: 0, missed: 1 });
    expect(deliver).not.toHaveBeenCalled(); expect(results()).toEqual({ "A one": "missed" });
  });
  it.each<[string, Record<string, Delivery>, string]>([
    ["one phone took it", { "at-a1": "failed" }, "sent"], ["no service answered", { "at-a1": "failed", "at-a2": "gone" }, "failed"], ["every phone is off", { "at-a1": "gone", "at-a2": "gone" }, "no_phone"],
  ])("%s", async (_what, answers, result) => { phonesAnswer(answers); setUp(due(A, "one")); await run(); expect(results()).toEqual({ "A one": result }); });
  it("says so when reminders are off on every phone", async () => { tables.notification_devices = [device(B, "b1")]; setUp(due(A, "one")); expect(await run()).toMatchObject({ no_phone: 1 }); expect(results()).toEqual({ "A one": "no_phone" }); });
  it("keeps the result off a reminder that they changed meanwhile", async () => { setUp(due(A, "one")); tables.reminders[0].last_at = null; await run(); expect(results()).toEqual({ "A one": null }); });
});

describe("a phone that takes no more", () => {
  it("is marked as ended, gets nothing any more, and the others stay", async () => {
    phonesAnswer({ "at-a1": "gone" }); setUp(due(A, "one")); await run(); expect(tables.notification_devices.map((row) => [row.id, row.gone_at])).toEqual([["a1", new Date(NOW).toISOString()], ["a2", null], ["b1", null]]);
    vi.mocked(deliver).mockClear(); setUp(due(A, "two")); await run(); expect(sentTo()).toEqual([["at-a2", "Words of two"]]);
  });
  it("stays when it was turned on again meanwhile", async () => {
    vi.mocked(deliver).mockImplementation(async () => { tables.notification_devices = [{ ...device(A, "a1"), p256dh: "new" }]; return "gone"; });
    tables.notification_devices = [device(A, "a1")]; setUp(due(A, "one")); await run(); expect(tables.notification_devices).toMatchObject([{ id: "a1", gone_at: null }]);
  });
});

describe("many at once", () => {
  const many = (count: number) => setUp(...Array.from({ length: count }, (_, n) => due(A, `r${n}`)));
  it("takes them 40 at a time until none is left", async () => { many(90); expect(await run()).toMatchObject({ sent: 90 }); expect(takes).toEqual([40, 40, 40]); expect(new Set(Object.values(results()))).toEqual(new Set(["sent"])); });
  it("takes no more after 30 seconds, and leaves them for the next minute", async () => { many(90); vi.mocked(deliver).mockImplementation(async () => { clock += 400; return "sent"; }); expect(await run()).toMatchObject({ sent: 40 }); expect(waiting).toHaveLength(50); });
  it("says that it failed when the phones cannot be read", async () => { broken = (state) => state.table === "notification_devices"; setUp(due(A, "one")); expect(await run()).toMatchObject({ failed: 1 }); expect(results()).toEqual({ "A one": "failed" }); });
});

it("a message has the id that the service worker opens", () => { expect(JSON.parse(messageOf({ id: A, body: "Call the bank", at_time: "09:05:00" }, false))).toEqual({ id: A, body: "Your reminder for 9:05 am. Tap to read it." }); });
