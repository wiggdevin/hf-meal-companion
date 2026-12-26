/** Reminders and the phones that get them (20270202090000) on a throwaway Postgres: the next moment, one sender at a time, one owner for each phone. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { zoneName } from "@/lib/reminders/zone";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270202090000_reminders.sql", DOWN = "supabase/migrations/down/20270202090000_reminders.down.sql";
const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
const id = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PRELUDE = String.raw`
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key);
insert into auth.users values ('${A}'), ('${B}');
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, service_role; grant execute on function auth.uid() to authenticated, service_role;`;
type Reminder = { body?: string; time?: string; date?: string; days?: number[]; zone?: string; user?: string };
const quoted = (v: string | undefined) => v === undefined ? "null" : `'${v}'`;

describe.skipIf(!HAS_PG)("reminders on Postgres", () => {
  let pg: TempPg;
  const server = (sql: string) => pg.must(sql, { role: "service_role" });
  const set = (n: number, { body = "Stretch", time = "08:00", date, days, zone = "Europe/Berlin", user = A }: Reminder) =>
    (JSON.parse(server(`select public.reminder_set('${user}', '${id(n)}', '${body}', '${time}', ${quoted(date)}, ${days ? `'{${days}}'` : "null"}, '${zone}')`)) as { status: string }).status;
  const next = (time: string, on: { date?: string; days?: number[] }, zone: string, after: string) =>
    server(`select to_char(public.reminder_next_at('${time}', ${quoted(on.date)}, ${on.days ? `'{${on.days}}'` : "null"}, '${zone}', '${after}') at time zone 'UTC', 'YYYY-MM-DD HH24:MI')`);
  const due = (n: number, ago: string) => pg.must(`update public.reminders set next_at = now() - interval '${ago}' where id = '${id(n)}'`);
  const claim = (max = 100) => server(`select id || '|' || body || '|' || late from public.reminders_claim(${max}) order by due_at`).split("\n").filter(Boolean);
  const row = (n: number) => pg.must(`select (next_at is null) || '|' || coalesce(next_at > now(), false) || '|' || (last_at is not null) || '|' || coalesce(last_result, '-') from public.reminders where id = '${id(n)}'`);
  const device = (user: string, words = "null", endpoint = "https://web.push.apple.com/one", key = "B") =>
    server(`select public.notification_device_save('${user}', '${endpoint}', '${key.repeat(87)}', '${"a".repeat(22)}', ${words})`);
  const devices = () => pg.must("select user_id || '|' || endpoint || '|' || left(p256dh, 1) || '|' || show_words from public.notification_devices order by endpoint").split("\n").filter(Boolean);
  beforeAll(() => { pg = startTempPg("reminders-", { prelude: PRELUDE }); pg.mustApply(UP); pg.mustApply(UP); }); // It can run again.
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must("truncate public.reminders, public.notification_devices"));

  it("knows every time zone that a browser can name, by its new name", () => {
    const known = new Set(server("select name from pg_timezone_names").split("\n"));
    expect(Intl.supportedValuesOf("timeZone").map(zoneName).filter((zone) => !known.has(zone))).toEqual([]);
  });
  it("finds the next moment on the clock of the person, also when the clock changes", () => {
    expect(next("08:00", { date: "2027-02-03" }, "Europe/Berlin", "2027-02-01T00:00Z")).toBe("2027-02-03 07:00");
    expect(next("08:00", { date: "2027-02-03" }, "Europe/Berlin", "2027-02-03T07:00Z"), "that minute is over").toBe("");
    // 2027-03-28 is the change to summer time in Berlin, 2027-10-31 the change back.
    expect(next("08:00", { days: [7] }, "Europe/Berlin", "2027-03-21T07:00Z")).toBe("2027-03-28 06:00");
    expect(next("08:00", { days: [7] }, "Europe/Berlin", "2027-10-24T06:00Z")).toBe("2027-10-31 07:00");
    expect(next("02:30", { days: [7] }, "Europe/Berlin", "2027-03-27T12:00Z"), "a time that this night does not have").toBe("2027-03-28 01:30");
    expect(next("08:00", { days: [1, 3] }, "UTC", "2027-02-01T08:00Z"), "Monday at 8 is over, so Wednesday").toBe("2027-02-03 08:00");
    expect(next("08:00", { days: [1] }, "UTC", "2027-02-01T08:00Z"), "the same day a week later").toBe("2027-02-08 08:00");
    expect(next("23:30", { days: [1, 2, 3, 4, 5, 6, 7] }, "Pacific/Auckland", "2027-02-01T10:29Z"), "today there").toBe("2027-02-01 10:30");
    expect(next("00:15", { days: [2] }, "America/Los_Angeles", "2027-02-02T07:00Z"), "still Monday there").toBe("2027-02-02 08:15");
  });
  it("stores a reminder once, changes it, and refuses what is over or too much", () => {
    expect(set(1, { date: "2199-01-01" })).toBe("set"); expect(set(1, { date: "2199-01-01" })).toBe("set");
    expect(set(2, { date: "2020-01-01" })).toBe("past"); expect(set(3, { days: [5, 1, 1] })).toBe("set");
    expect(pg.must(`select on_days from public.reminders where id = '${id(3)}'`)).toBe("{1,5}");
    expect(set(1, { date: "2199-01-02", body: "Call home" })).toBe("set");
    expect(pg.must("select body || '|' || coalesce(on_date::text, '-') from public.reminders order by id")).toBe("Call home|2199-01-02\nStretch|-");
    expect(set(1, { date: "2199-01-02", body: "Theirs", user: B }), "the same id of another account is another reminder").toBe("set");
    pg.must("delete from public.reminders"); for (let n = 1; n <= 20; n += 1) expect(set(n, { days: [1] })).toBe("set");
    expect([set(21, { days: [1] }), set(20, { days: [2] }), set(21, { days: [1], user: B })]).toEqual(["full", "set", "set"]);
  });
  it("does not start one again that was sent, when the same request comes twice", () => {
    set(1, { date: "2199-01-01" }); due(1, "1 second"); expect(claim()).toHaveLength(1);
    expect(set(1, { date: "2199-01-01" })).toBe("set"); expect(claim()).toEqual([]); expect(row(1)).toBe("true|false|true|-");
  });
  it("refuses a row that cannot be right", () => {
    const bad = (values: string) => pg.sql(`insert into public.reminders (user_id, id, body, at_time, on_date, on_days, time_zone) values ('${A}', gen_random_uuid(), ${values}, 'UTC')`).ok;
    expect(bad("'Stretch', '08:00', '2199-01-01', null")).toBe(true);
    for (const values of ["'', '08:00', '2199-01-01', null", "' a', '08:00', '2199-01-01', null", "E'a\\nb', '08:00', '2199-01-01', null", `'${"a".repeat(141)}', '08:00', '2199-01-01', null`,
      "'a', '08:00', null, null", "'a', '08:00', '2199-01-01', '{1}'", "'a', '08:00', null, '{}'", "'a', '08:00', null, '{0}'", "'a', '08:00', null, '{8}'"]) expect(bad(values), values).toBe(false);
    expect(pg.sql(`select public.reminder_set('${A}', '${id(1)}', 'a', '08:00', '2199-01-01', null, 'Mars/One')`, { role: "service_role" }).ok, "no such zone").toBe(false);
  });
  it("takes what is due once, moves it on, and says what came too late", () => {
    set(1, { date: "2199-01-01", body: "Once" }); set(2, { days: [1, 2, 3, 4, 5, 6, 7], body: "Daily" }); set(3, { days: [1], body: "Late" }); set(4, { days: [1], body: "Later" });
    due(1, "3 minutes"); due(2, "2 minutes"); due(3, "61 minutes");
    expect(claim()).toEqual([`${id(3)}|Late|true`, `${id(1)}|Once|false`, `${id(2)}|Daily|false`]); expect(claim()).toEqual([]);
    expect([1, 2, 3, 4].map(row)).toEqual(["true|false|true|-", "false|true|true|-", "false|true|true|missed", "false|true|false|-"]);
    due(1, "1 minute"); due(2, "2 minutes"); expect([claim(1), claim(1), claim(1)].map((c) => c.length)).toEqual([1, 1, 0]);
  });
  it("ends one with a time zone that is not known any more, and sends the others", () => {
    set(1, { days: [1], body: "Lost" }); set(2, { days: [1], body: "Weekly" }); set(3, { date: "2199-01-01", body: "Once" }); for (const n of [1, 2, 3]) due(n, `${4 - n} minutes`);
    pg.must(`update public.reminders set time_zone = 'Mars/One' where id in ('${id(1)}', '${id(3)}')`);
    expect(claim()).toEqual([`${id(1)}|Lost|true`, `${id(2)}|Weekly|false`, `${id(3)}|Once|false`]); expect(claim()).toEqual([]);
    expect([1, 2, 3].map(row)).toEqual(["true|false|true|failed", "false|true|true|-", "true|false|true|-"]);
  });
  it("gives two senders at once different reminders", async () => {
    for (const n of [1, 2]) { set(n, { days: [1] }); due(n, `${n} minutes`); }
    const first = pg.spawnPsql("begin; select id from public.reminders_claim(1); select pg_sleep(1.5); commit;"); let out = "";
    first.stdout.on("data", (d: Buffer) => { out += d.toString(); });
    const ended = new Promise((done) => first.on("close", done));
    await expect.poll(() => pg.must("select count(*) from pg_stat_activity where query like '%pg_sleep(1.5)%' and pid <> pg_backend_pid()")).toBe("1");
    expect(claim(), "the one that the first does not hold").toEqual([`${id(1)}|Stretch|false`]);
    await ended; expect(out).toContain(id(2)); expect(claim()).toEqual([]);
  });
  it("keeps one that is done for a week", () => {
    set(1, { date: "2199-01-01" }); set(2, { days: [1] });
    pg.must("update public.reminders set last_at = now() - interval '8 days'"); pg.must(`update public.reminders set next_at = null where id = '${id(1)}'`);
    claim(); expect(pg.must("select id from public.reminders")).toBe(id(2));
  });
  it("gives a browser to the account that is signed in there, with its words off the lock screen", () => {
    expect([device(A), device(A, "true"), device(A, "null", undefined, "C")]).toEqual(["f", "t", "t"]);
    expect(devices()).toEqual([`${A}|https://web.push.apple.com/one|C|true`]);
    const ended = () => pg.must("select count(gone_at) from public.notification_devices"); pg.must("update public.notification_devices set gone_at = now()"); expect(ended()).toBe("1");
    expect(device(B)).toBe("f"); expect(ended(), "it is given out again").toBe("0"); expect(devices()).toEqual([`${B}|https://web.push.apple.com/one|B|false`]);
    for (let n = 1; n <= 12; n += 1) device(A, "null", `https://web.push.apple.com/a${n}`);
    expect(devices().filter((d) => d.startsWith(A)).map((d) => d.split("|")[1].slice(28))).toEqual(["10", "11", "12", "3", "4", "5", "6", "7", "8", "9"]);
    expect(pg.sql(`select public.notification_device_save('${A}', 'http://x.test/1', '${"B".repeat(87)}', '${"a".repeat(22)}', null)`, { role: "service_role" }).ok).toBe(false);
  });
  it("keeps a phone whose address has ended for 90 days", () => {
    device(A); device(A, "null", "https://web.push.apple.com/two"); device(A, "null", "https://web.push.apple.com/three");
    for (const [name, ago] of [["one", "89 days"], ["two", "91 days"]]) pg.must(`update public.notification_devices set gone_at = now() - interval '${ago}' where endpoint like '%/${name}'`);
    claim(); expect(devices().map((d) => d.split("|")[1].slice(27))).toEqual(["one", "three"]);
  });
  it("lets an owner read their reminders, and nobody anything else", () => {
    set(1, { days: [1] }); set(2, { days: [1], user: B }); device(A);
    expect(pg.must("select id from public.reminders", A)).toBe(id(1));
    for (const sql of ["update public.reminders set body = 'x'", "delete from public.reminders", `insert into public.reminders (user_id, id, body, at_time, on_days, time_zone) values ('${A}', gen_random_uuid(), 'x', '08:00', '{1}', 'UTC')`,
      "select 1 from public.notification_devices", "delete from public.notification_devices", "select * from public.reminders_claim(1)", `select public.reminder_set('${A}', '${id(3)}', 'x', '08:00', null, '{1}', 'UTC')`,
      `select public.notification_device_save('${A}', 'https://a.test/1', '${"B".repeat(87)}', '${"a".repeat(22)}', null)`]) {
      expect(pg.sql(sql, A).err, sql).toMatch(/permission denied/); expect(pg.sql(sql, { role: "anon" }).err, sql).toMatch(/permission denied/);
    }
    pg.must(`delete from auth.users where id = '${A}'`); expect([pg.must("select count(*) from public.reminders"), devices()]).toEqual(["1", []]);
    pg.must(`insert into auth.users values ('${A}')`);
  });
  it("goes away without a trace", () => {
    pg.mustApply(DOWN); expect(pg.must("select count(*) from pg_class where relname in ('reminders', 'notification_devices')")).toBe("0");
    expect(pg.must("select count(*) from pg_proc where proname like 'reminder%' or proname like 'notification_device%'")).toBe("0"); pg.mustApply(UP);
  });
});
