/** Closing the messages from Settings (20270222090000) on a throwaway Postgres: the message, its case and the log move together. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270222090000_support_inbox.sql", DOWN = "supabase/migrations/down/20270222090000_support_inbox.down.sql";
const [WRITER, REVIEWER, SECOND] = ["aaaaaaaa", "bbbbbbbb", "cccccccc"].map((s) => `${s}-0000-4000-8000-000000000001`);
const [M, N] = ["11111111", "22222222"].map((s) => `${s}-0000-4000-8000-000000000001`);
const PRELUDE = `
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key);`;

describe.skipIf(!HAS_PG)("the support inbox on Postgres", () => {
  let pg: TempPg;
  const server = (sql: string) => pg.must(sql, { role: "service_role" });
  const newCase = (category: string, status: string, priority = "normal", message = M) => pg.must(`insert into public.support_cases
    (feedback_id, category, status, priority) values ('${message}', '${category}', '${status}', '${priority}')`);
  const close = (closed: boolean, { by = REVIEWER, message = M } = {}) => server(`select public.support_close_message('${by}', '${message}', ${closed})`);
  const state = (message = M) => pg.must(`select (closed_at is not null) || ' ' || coalesce(closed_by::text, '-') from public.feedback where id = '${message}'`);
  const status = () => pg.must(`select status from public.support_cases where feedback_id = '${M}'`);
  const log = () => pg.must("select actor || ' ' || action from public.support_message_log order by created_at").split("\n").filter(Boolean);

  beforeAll(() => {
    pg = startTempPg("inbox-", { prelude: PRELUDE, files: ["20270108090000_feedback.sql", "20270201090200_support_cases.sql", "20270201090600_support_replies.sql"] });
    pg.must(`insert into auth.users values ('${WRITER}'); insert into public.feedback (id, user_id, message) values ('${N}', '${WRITER}', 'x')`);
    newCase("billing", "resolved", "normal", N);
    pg.mustApply(UP);
  });
  afterAll(() => pg?.stop());

  it("starts with a case that was answered before as closed", () => { expect(state(N)).toBe("true -"); });

  describe("one message", () => {
    beforeEach(() => pg.must(`delete from auth.users; insert into auth.users values ('${WRITER}'), ('${REVIEWER}');
      insert into public.feedback (id, user_id, message) values ('${M}', '${WRITER}', 'x'), ('${N}', '${WRITER}', 'y')`));

    it("closes and opens again without a case, and says who did it", () => {
      expect([state(), close(true), state(), state(N)]).toEqual(["false -", "t", `true ${REVIEWER}`, "false -"]);
      expect([close(false, { by: SECOND }), state(), log()]).toEqual(["t", "false -", [`${REVIEWER} closed`, `${SECOND} reopened`]]);
    });

    it("keeps the first reviewer on record, and knows a message that is gone", () => {
      expect([close(true), close(true, { by: SECOND }), state(), log()]).toEqual(["t", "t", `true ${REVIEWER}`, [`${REVIEWER} closed`]]);
      expect([close(false, { message: N }), close(true, { message: SECOND })]).toEqual(["t", "f"]);
      expect(log()).toHaveLength(1);
    });

    it.each([["billing", "open", "normal", "open"], ["restricted", "escalated", "normal", "escalated"], ["unknown", "escalated", "normal", "escalated"],
      ["technical", "open", "urgent", "escalated"]])("resolves a %s case that was %s (%s), and opens it again as %s", (category, was, priority, after) => {
      newCase(category, was, priority);
      expect([close(true), status(), close(false), status()]).toEqual(["t", "resolved", "t", after]);
    });

    it("closes by itself when an email answered the case, and then a person takes over", () => {
      newCase("billing", "open");
      const reply = server(`select reply_id from public.support_claim_reply((select id from public.support_cases), 1, 'billing', 'billing_overview.v1', 'op:1', 120)`);
      expect(state()).toBe("false -");
      server(`select public.support_settle_reply('${reply}', 1, 'sent', 'msg_1', null)`);
      expect([status(), state(), log()]).toEqual(["resolved", "true -", []]);
      expect([close(false), status(), state()], "no second template").toEqual(["t", "escalated", "false -"]);
    });

    it("stops an email that is on its way when a reviewer closes the message", () => {
      newCase("billing", "open");
      const reply = server(`select reply_id from public.support_claim_reply((select id from public.support_cases), 1, 'billing', 'billing_overview.v1', 'op:1', 120)`);
      expect([status(), close(true), status()]).toEqual(["waiting", "t", "resolved"]);
      server(`select public.support_settle_reply('${reply}', 1, 'failed', null, null)`);
      expect([status(), state()]).toEqual(["resolved", `true ${REVIEWER}`]);
    });

    it("lets the server add to the log and never change it, and everybody else nothing", () => {
      const row = `(feedback_id, actor, action) values ('${M}', '${REVIEWER}', 'read')`;
      server(`insert into public.support_message_log ${row}`);
      expect(server("select action from public.support_message_log")).toBe("read");
      expect(pg.sql(`insert into public.support_message_log (feedback_id, actor, action) values ('${M}', '${REVIEWER}', 'other')`).err).toMatch(/check constraint/);
      for (const sql of ["update public.support_message_log set action = 'closed'", "delete from public.support_message_log", "update public.feedback set message = 'z'",
        `insert into public.support_message_log (feedback_id, actor, action, created_at) values ('${M}', '${REVIEWER}', 'read', now())`]) {
        expect(pg.sql(sql, { role: "service_role" }).err, sql).toMatch(/permission denied/);
      }
      for (const role of ["anon", "authenticated"]) {
        for (const sql of ["select * from public.support_message_log", `insert into public.support_message_log ${row}`, "select closed_at from public.feedback",
          `select public.support_close_message('${REVIEWER}', '${M}', true)`]) expect(pg.sql(sql, { role }).err, sql).toMatch(/permission denied/);
      }
      expect(pg.must(`select relrowsecurity || ':' || relforcerowsecurity from pg_class where relname = 'support_message_log'`)).toBe("true:true");
    });

    it("outlives the reviewer's account and goes with the writer's", () => {
      close(true);
      pg.must(`delete from auth.users where id = '${REVIEWER}'`);
      expect([state(), log()]).toEqual([`true ${REVIEWER}`, [`${REVIEWER} closed`]]);
      pg.must(`delete from auth.users where id = '${WRITER}'`);
      expect([pg.must("select count(*) from public.feedback"), log()]).toEqual(["0", []]);
    });

    it("goes down only without a log, unless the loss is accepted, and comes back", () => {
      close(true);
      expect(pg.applyFile(DOWN).err).toMatch(/support_message_log holds rows that cannot be rebuilt/);
      pg.must("alter database postgres set app.allow_down_data_loss = 'on'");
      pg.mustApply(DOWN);
      pg.must("alter database postgres reset app.allow_down_data_loss");
      expect(pg.must(`select count(*) from pg_proc where proname in ('support_close_message', '_support_case_answered')`)).toBe("0");
      expect(pg.must("select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name = 'feedback'"))
        .toBe("id,user_id,message,screen,app_build,created_at");
      pg.mustApply(DOWN);
      pg.mustApply(UP);
    });
  });
});
