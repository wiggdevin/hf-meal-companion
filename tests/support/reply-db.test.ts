/** The claim and the result of a support reply on the migrated schema. Plain SQL, so it needs the database only. */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { readDown, readMig } from "../migrations/_sql-read";

const FILE = "20270201090600_support_replies.sql", T = "billing_overview.v1";
const users: string[] = [];
/** As the server's own role, so that a missing right fails here too. */
const sql = (text: string) => runSql(`set role service_role; ${text}`).split("\n").slice(1).join("\n");
function newCase(category = "billing", status = "open", priority = "normal") {
  const user = randomUUID();
  users.push(user);
  runSql(`insert into auth.users (id, email) values ('${user}', '${user}@example.test')`);
  const id = runSql(`with f as (insert into public.feedback (user_id, message) values ('${user}', 'x') returning id)
    insert into public.support_cases (feedback_id, category, status, priority) select id, '${category}', '${status}', '${priority}' from f returning id`).split("\n")[0]!;
  return { id, user, key: `op:${id}` };
}
const claim = (id: string, key: string, over: { revision?: number; category?: string; template?: string } = {}) => {
  const [outcome, reply, state, attempts, recipient] = sql(`select * from public.support_claim_reply('${id}', ${over.revision ?? 1},
    '${over.category ?? "billing"}', '${over.template ?? T}', '${key}', 120)`).split("|");
  return { outcome, reply: reply!, state, attempts, recipient };
};
const settle = (reply: string, attempts: number, state: string, ref: string | null = null) =>
  sql(`select public.support_settle_reply('${reply}', ${attempts}, '${state}', ${ref ? `'${ref}'` : "null"}, null)`);
const caseOf = (id: string) => runSql(`select status || ' ' || revision from public.support_cases where id = '${id}'`);
const expireLease = (reply: string, age = "0 hours") =>
  runSql(`update public.support_replies set lease_until = now() - interval '1 second', created_at = now() - interval '${age}' where id = '${reply}'`);

describe.skipIf(!HAS_DB)("support replies on the migrated schema", () => {
  afterAll(() => { runSql(`delete from auth.users where id in (${users.map((u) => `'${u}'`).join(",")})`); });

  it("answers a case once, and a repeated request finds the same reply", () => {
    const c = newCase(), first = claim(c.id, c.key);
    expect(first).toMatchObject({ outcome: "claimed", state: "sending", attempts: "1", recipient: c.user });
    expect([caseOf(c.id), claim(c.id, c.key)]).toEqual(["waiting 2", { ...first, outcome: "held", recipient: "" }]);
    expect([settle(first.reply, 1, "sent", `msg_${c.id}`), caseOf(c.id)]).toEqual(["sent", "resolved 3"]);
    expect(claim(c.id, c.key)).toMatchObject({ outcome: "held", reply: first.reply, state: "sent" });
    expect(claim(c.id, "op:other")).toMatchObject({ outcome: "case_changed" });
    expect(claim(c.id, "op:other", { revision: 3 })).toMatchObject({ outcome: "case_changed" });
  });

  it("refuses a stale revision, another category, a protected case and a missing one, and changes nothing", () => {
    const c = newCase(), secret = newCase("restricted"), unsure = newCase("unknown");
    expect(claim(c.id, c.key, { revision: 2 }).outcome).toBe("case_changed");
    expect(claim(c.id, c.key, { category: "technical" }).outcome).toBe("not_allowed");
    for (const [x, category] of [[secret, "restricted"], [unsure, "unknown"], [secret, "billing"]] as const) {
      expect(claim(x.id, x.key, { category }).outcome).toBe("not_allowed");
    }
    expect(claim(newCase("billing", "escalated").id, "op:x").outcome).toBe("case_changed");
    expect(claim(newCase("billing", "open", "urgent").id, "op:x").outcome).toBe("not_allowed");
    expect(claim(randomUUID(), "op:x").outcome).toBe("case_gone");
    expect([caseOf(c.id), caseOf(secret.id)]).toEqual(["open 1", "open 1"]);
  });

  it("refuses a key that belongs to another request", () => {
    const [a, b] = [newCase(), newCase()];
    claim(a.id, a.key);
    expect(claim(b.id, a.key).outcome).toBe("key_reused");
    expect(claim(a.id, a.key, { revision: 2 }).outcome).toBe("key_reused");
    expect(claim(a.id, a.key, { template: "billing_overview.v2" }).outcome).toBe("key_reused");
    expect(caseOf(b.id)).toBe("open 1");
  });

  it("lets the same request go on after a stop, and ignores the attempt that lost its claim", () => {
    const c = newCase(), { reply } = claim(c.id, c.key);
    expireLease(reply);
    expect(claim(c.id, c.key)).toMatchObject({ outcome: "claimed", reply, attempts: "2", recipient: c.user });
    expect([settle(reply, 1, "failed"), caseOf(c.id)]).toEqual(["sending", "waiting 2"]);
    expect([settle(reply, 2, "sending"), caseOf(c.id)]).toEqual(["sending", "waiting 2"]);
    expect(claim(c.id, c.key)).toMatchObject({ outcome: "claimed", attempts: "3" });
  });

  it("gives up after 23 hours and leaves the case to a person", () => {
    const c = newCase(), { reply } = claim(c.id, c.key);
    expireLease(reply, "23 hours");
    expect([claim(c.id, c.key), caseOf(c.id)]).toEqual([{ outcome: "held", reply, state: "unknown", attempts: "1", recipient: "" }, "escalated 3"]);
    expect([settle(reply, 1, "sent"), caseOf(c.id)]).toEqual(["unknown", "escalated 3"]);
  });

  it.each([["status = 'escalated'", "escalated billing 3"], ["category = 'restricted'", "waiting restricted 3"], ["priority = 'urgent'", "waiting billing 3"],
    ["category = 'technical', status = 'open'", "open technical 3"]])("does not repeat a send after somebody set %s, and leaves the case alone", (change, left) => {
    const c = newCase(), { reply } = claim(c.id, c.key), now = () => runSql(`select concat_ws(' ', status, category, revision) from public.support_cases where id = '${c.id}'`);
    expireLease(reply);
    runSql(`update public.support_cases set ${change} where id = '${c.id}'`);
    for (let i = 0; i < 2; i++) expect(claim(c.id, c.key)).toEqual({ outcome: "held", reply, state: "unknown", attempts: "1", recipient: "" });
    expect([now(), settle(reply, 1, "sent"), now()]).toEqual([left, "unknown", left]);
  });

  // Without the trigger the revision stays, so each check has to hold by itself.
  it.each(["priority = 'urgent'", "category = 'technical'"])("does not repeat a send for %s at the same revision either", (change) => {
    const c = newCase(), { reply } = claim(c.id, c.key);
    expireLease(reply);
    runSql(`begin; alter table public.support_cases disable trigger user; update public.support_cases set ${change} where id = '${c.id}';
      alter table public.support_cases enable trigger user; commit`);
    expect([claim(c.id, c.key), caseOf(c.id)]).toEqual([{ outcome: "held", reply, state: "unknown", attempts: "1", recipient: "" }, "escalated 3"]);
  });

  it.each(["failed", "suppressed"])("does not let a second try that is %s hide a first one that may have gone out", (state) => {
    const c = newCase(), { reply } = claim(c.id, c.key);
    expect(settle(reply, 1, "sending")).toBe("sending");
    expect(claim(c.id, c.key)).toMatchObject({ outcome: "claimed", attempts: "2" });
    expect([settle(reply, 2, state), caseOf(c.id)]).toEqual(["unknown", "escalated 3"]);
  });

  it("ends a reply that nobody asks about again after 23 hours, and only that one", () => {
    const [old, moved, young, busy, done] = [newCase(), newCase(), newCase(), newCase(), newCase()].map((c) => ({ ...c, ...claim(c.id, c.key) }));
    for (const c of [old!, moved!]) expireLease(c.reply, "23 hours");
    expireLease(young!.reply, "22 hours");
    runSql(`update public.support_replies set created_at = now() - interval '23 hours' where id = '${busy!.reply}'`);
    settle(done!.reply, 1, "sent"); expireLease(done!.reply, "30 hours");
    runSql(`update public.support_cases set status = 'resolved' where id = '${moved!.id}'`);
    expect([Number(sql("select public.support_end_replies()")) >= 2, sql("select public.support_end_replies()")]).toEqual([true, "0"]);
    const state = (c: { id: string; reply: string }) => `${runSql(`select state from public.support_replies where id = '${c.reply}'`)}, ${caseOf(c.id)}`;
    expect([old, moved, young, busy, done].map((c) => state(c!))).toEqual(["unknown, escalated 3", "unknown, resolved 3", "sending, waiting 2", "sending, waiting 2", "sent, resolved 3"]);
  });

  it.each(["failed", "suppressed"])("leaves a case to a person when the reply is %s, unless somebody changed it first", (state) => {
    const [a, b] = [newCase(), newCase()];
    expect([settle(claim(a.id, a.key).reply, 1, state), caseOf(a.id)]).toEqual([state, "escalated 3"]);
    const { reply } = claim(b.id, b.key);
    runSql(`update public.support_cases set status = 'resolved' where id = '${b.id}'`);
    expect([settle(reply, 1, state), caseOf(b.id)]).toEqual([state, "resolved 3"]);
  });

  it("goes with the account, and a late result finds nothing", () => {
    const c = newCase(), { reply } = claim(c.id, c.key);
    runSql(`delete from auth.users where id = '${c.user}'`);
    expect(runSql(`select count(*) from public.support_replies where id = '${reply}'`)).toBe("0");
    expect(settle(reply, 1, "sent")).toBe("");
  });

  it("is for the server's role alone", () => {
    for (const fn of ["support_claim_reply(uuid, integer, text, text, text, integer)", "support_settle_reply(uuid, integer, text, text, text)", "support_end_replies()"]) {
      expect(runSql(`select string_agg(r, ',') from unnest(array['anon', 'authenticated', 'service_role']) r
        where has_function_privilege(r, 'public.${fn}', 'execute')`)).toBe("service_role");
    }
    expect(runSql("select relrowsecurity || ':' || relforcerowsecurity from pg_class where oid = 'public.support_replies'::regclass")).toBe("true:true");
  });

  it("can be taken back and applied again, but not over recorded replies", () => {
    const c = newCase();
    claim(c.id, c.key);
    const wrapped = (force: boolean) => `begin; ${force ? "set local app.allow_down_data_loss = 'on';" : ""} ${readDown(FILE)}
      ${readMig(FILE)} select count(*) from public.support_replies; rollback;`;
    expect(() => runSql(wrapped(false))).toThrow(/support_replies holds rows/);
    expect(runSql(wrapped(true)).split("\n")).toContain("0");
  });
});
