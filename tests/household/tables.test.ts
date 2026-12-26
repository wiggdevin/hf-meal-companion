/** Household tables and functions on the migrated schema (local database only). */
import "../tenancy/local-only";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { HAS_DB, pgEnvFromUrl, runSql } from "../helpers/supabase";
import { readDown, readMig } from "../migrations/_sql-read";

const FILE = "20270201090500_household_access.sql";
const TABLES = ["household_grant_log", "household_grants", "household_invitations", "household_members", "households"];
const names = TABLES.map((t) => `'${t}'`).join(",");
const users: string[] = [];
/** Runs as the server's own role, so a missing right fails here. */
const asServer = (sql: string) => runSql(`set role service_role; ${sql}`).split("\n").filter((l) => l !== "SET").join("\n");
const psql = (sql: string) => new Promise<string>((resolve, reject) => {
  const p = spawn("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { env: { ...process.env, ...pgEnvFromUrl(process.env.SUPABASE_TEST_DB_URL!) } });
  let [out, err] = ["", ""];
  p.stdout.on("data", (d) => { out += d; });
  p.stderr.on("data", (d) => { err += d; });
  p.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err))));
});

function person(): string {
  const id = randomUUID();
  users.push(id);
  runSql(`insert into auth.users (id, email) values ('${id}', 'household-${id}@example.test')`);
  return id;
}
const hash = () => randomBytes(32).toString("hex");
const create = (who: string) => asServer(`select public.household_create('${who}')`);
const invite = (organizer: string, secret = hash(), seats = 6) =>
  [secret, asServer(`select status from public.household_invite('${organizer}', '${secret}', ${seats})`)] as const;
const acceptSql = (who: string, secret: string, seats = 6) => `select public.household_accept('${who}', '${secret}', ${seats})`;
const accept = (who: string, secret: string, seats = 6) => asServer(acceptSql(who, secret, seats));
const leave = (who: string) => asServer(`select public.household_leave('${who}')`);
const remove = (organizer: string, who: string) => asServer(`select public.household_remove('${organizer}', '${who}')`);
const householdOf = (who: string) => runSql(`select household_id from public.household_members where user_id = '${who}'`);
const grantSql = (household: string, owner: string, viewer: string, resource = "meal_plan") => `insert into public.household_grants
  (household_id, owner_id, viewer_id, resource) values ('${household}', '${owner}', '${viewer}', '${resource}')`;
const grant = (owner: string, viewer: string, resource?: string) => asServer(grantSql(householdOf(owner), owner, viewer, resource));
/** Every grant to or from the account. */
const grants = (who: string) => Number(runSql(`select count(*) from public.household_grants where '${who}' in (owner_id, viewer_id)`));
const members = (household: string) => Number(runSql(`select count(*) from public.household_members where household_id = '${household}'`));
/** An organizer and `others` members, with a grant in both directions between every two of them. */
function household(others: number): string[] {
  const all = [person(), ...Array.from({ length: others }, person)];
  create(all[0]);
  for (const who of all.slice(1)) expect(accept(who, invite(all[0])[0])).toBe("joined");
  for (const owner of all) for (const viewer of all) if (owner !== viewer) grant(owner, viewer);
  return all;
}

afterEach(() => {
  if (!HAS_DB || users.length === 0) return;
  const list = users.map((u) => `'${u}'`).join(",");
  // As account deletion does: memberships first, then the account.
  runSql(`delete from public.household_members where user_id in (${list}); delete from auth.users where id in (${list})`);
  users.length = 0;
});

describe.skipIf(!HAS_DB)("household tables", () => {
  it("force RLS with no policy, and give no user role a table or function", () => {
    expect(runSql(`select relname from pg_class where relnamespace = 'public'::regnamespace and relname in (${names})
      and relrowsecurity and relforcerowsecurity order by 1`).split("\n")).toEqual(TABLES);
    expect(runSql(`select count(*) from pg_policies where schemaname = 'public' and tablename in (${names})`)).toBe("0");
    expect(runSql(`select c.relname || r.role || p.priv from pg_class c cross join (values ('anon'), ('authenticated')) r(role)
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where c.relnamespace = 'public'::regnamespace and c.relname in (${names}) and has_table_privilege(r.role, c.oid, p.priv)`)).toBe("");
    expect(runSql(`select p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ':'
      || has_function_privilege('authenticated', p.oid, 'execute') || ':' || has_function_privilege('service_role', p.oid, 'execute')
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^_?household_' order by p.proname collate "C"`).split("\n"))
      .toEqual(["_household_grant_log:false:false:false", "_household_lock:false:false:false",
        ...["accept", "create", "invite", "leave", "remove"].map((f) => `household_${f}:false:false:true`)]);
  });

  it("let the server make and end rows, change none, and only read the log", () => {
    expect(runSql(`select c.relname || ':' || string_agg(p.priv, ',' order by p.priv) from pg_class c
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where c.relnamespace = 'public'::regnamespace and c.relname in (${names})
      and has_table_privilege('service_role', c.oid, p.priv) group by c.relname order by c.relname`).split("\n"))
      .toEqual(TABLES.map((t) => `${t}:${t === "household_grant_log" ? "SELECT" : "DELETE,INSERT,SELECT"}`));
  });

  it("refuse a grant to a stranger, to oneself, across households, and for anything but a plan or a list", () => {
    const [a, b] = household(1);
    const [stranger, other] = [person(), person()];
    create(other);
    expect(() => grant(a, stranger)).toThrow(/foreign key constraint/);
    expect(() => grant(a, other)).toThrow(/foreign key constraint/);
    expect(() => asServer(grantSql(householdOf(other), a, other))).toThrow(/foreign key constraint/);
    expect(() => grant(a, a)).toThrow(/check constraint/);
    for (const resource of ["health", "messages", "spending", "all"]) {
      expect(() => grant(a, b, resource)).toThrow(/household_grants_resource_check/);
    }
    grant(a, b, "shopping_list");
    expect(grants(a)).toBe(3);
  });

  it("belonging and organizing give nothing", () => {
    const [organizer, member] = [person(), person()];
    create(organizer);
    expect(accept(member, invite(organizer)[0])).toBe("joined");
    expect([grants(organizer), grants(member)]).toEqual([0, 0]);
  });
});

describe.skipIf(!HAS_DB)("invitations", () => {
  it("work once", () => {
    const [organizer, first, second] = [person(), person(), person()];
    create(organizer);
    const [secret, status] = invite(organizer);
    expect(status).toBe("invited");
    expect([accept(first, hash()), accept(first, secret), accept(second, secret)]).toEqual(["unusable", "joined", "unusable"]);
    expect(householdOf(second)).toBe("");
  });

  it("let only one of two people in who use the same one at once", async () => {
    const [organizer, first, second] = [person(), person(), person()];
    create(organizer);
    const [secret] = invite(organizer);
    const results = await Promise.all([
      psql(`begin; set local role service_role; ${acceptSql(first, secret)}; select pg_sleep(0.4); commit`),
      psql(`select pg_sleep(0.1); set role service_role; ${acceptSql(second, secret)}`)]);
    expect(results.map((r) => r.trim()).sort()).toEqual(["joined", "unusable"]);
    expect(members(householdOf(organizer))).toBe(2);
  });

  it("run out, and cannot be made to last longer than seven days", () => {
    const [organizer, late] = [person(), person()];
    create(organizer);
    const secret = hash();
    const insert = (value: string, created: string, expires: string) => asServer(`insert into public.household_invitations
      (household_id, secret_hash, created_at, expires_at) values ('${householdOf(organizer)}', '${value}', ${created}, ${expires})`);
    insert(secret, "now() - interval '7 days 1 second'", "now() - interval '1 second'");
    expect(accept(late, secret)).toBe("unusable");
    expect(() => insert(hash(), "now()", "now() + interval '8 days'")).toThrow(/check constraint/);
    // The next invitation clears it away.
    invite(organizer);
    expect(runSql(`select count(*) from public.household_invitations where secret_hash = '${secret}'`)).toBe("0");
  });

  it("come from the organizer only, and never exceed the seats", () => {
    const [organizer, member, third] = [person(), person(), person()];
    create(organizer);
    const [secret] = invite(organizer, hash(), 2);
    expect(invite(organizer, hash(), 2)[1]).toBe("full");
    // Fewer seats than when it was sent: the invitation stays, nobody gets in.
    expect(accept(member, secret, 1)).toBe("full");
    expect(accept(member, secret, 2)).toBe("joined");
    expect([invite(member)[1], invite(third)[1]]).toEqual(["not_organizer", "not_organizer"]);
  });

  it("do not move somebody who is in a household already, and stay unused", () => {
    const [organizer, other] = [person(), person()];
    create(organizer);
    create(other);
    const [secret] = invite(organizer);
    expect(accept(other, secret)).toBe("already_member");
    expect(create(other)).toBe("");
    expect(leave(other)).toBe("closed");
    expect(accept(other, secret)).toBe("joined");
  });
});

describe.skipIf(!HAS_DB)("the end of a membership", () => {
  it.each(["leave", "remove", "delete_account"] as const)("by %s ends every grant to and from that member, and no other", (how) => {
    const [organizer, gone, stays] = household(2);
    expect([grants(organizer), grants(gone), grants(stays)]).toEqual([4, 4, 4]);
    if (how === "leave") expect(leave(gone)).toBe("left");
    else if (how === "remove") expect(remove(organizer, gone)).toBe("t");
    else expect(asServer(`select public.delete_account('${gone}') ->> 'status'`)).toBe("deleted");
    expect([grants(gone), grants(organizer), grants(stays)]).toEqual([0, 2, 2]);
    expect(householdOf(gone)).toBe("");
  });

  it.each(["leave", "delete_account"] as const)("the organizer's own %s closes the household", (how) => {
    const [organizer, b, c] = household(2);
    const id = householdOf(organizer);
    const [secret] = invite(organizer);
    if (how === "leave") expect(leave(organizer)).toBe("closed");
    else expect(asServer(`select public.delete_account('${organizer}') ->> 'status'`)).toBe("deleted");
    expect([grants(b), grants(c), members(id)]).toEqual([0, 0, 0]);
    expect(accept(b, secret)).toBe("unusable");
  });

  it("gives nothing back to somebody who returns, and an invitation from before the removal is void", () => {
    const [organizer, b] = household(1);
    const [old] = invite(organizer);
    expect(remove(organizer, b)).toBe("t");
    expect(accept(b, old)).toBe("unusable");
    expect(accept(b, invite(organizer)[0])).toBe("joined");
    expect(grants(b)).toBe(0);
  });

  it("by removal is the organizer's right alone", () => {
    const [organizer, b, c] = household(2);
    const outsider = person();
    create(outsider);
    expect([remove(b, c), remove(outsider, b), remove(organizer, organizer), remove(organizer, outsider)]).toEqual(["f", "f", "f", "f"]);
    expect(members(householdOf(organizer))).toBe(3);
    expect(householdOf(outsider)).not.toBe("");
  });

  it("wins against a grant that is being made", async () => {
    const [organizer, b] = household(1);
    const id = householdOf(b);
    const [made] = await Promise.allSettled([
      psql(`begin; set local role service_role; ${grantSql(id, organizer, b, "shopping_list")}; select pg_sleep(0.4); commit`),
      psql(`select pg_sleep(0.1); set role service_role; select public.household_leave('${b}')`)]);
    expect(made.status).toBe("fulfilled");
    expect(grants(b)).toBe(0);
    const [left, refused] = await Promise.allSettled([
      psql(`begin; set local role service_role; ${acceptSql(b, invite(organizer)[0])}; select public.household_leave('${b}'); select pg_sleep(0.4); commit`),
      psql(`select pg_sleep(0.1); set role service_role; ${grantSql(id, organizer, b)}`)]);
    expect([left.status, refused.status]).toEqual(["fulfilled", "rejected"]);
    expect(grants(b)).toBe(0);
  });

  it("works for two members at the same moment", async () => {
    const [organizer, b, c] = household(2);
    const go = (who: string) => psql(`begin; set local role service_role; select public.household_leave('${who}'); select pg_sleep(0.3); commit`);
    expect((await Promise.all([go(b), go(c)])).map((r) => r.trim())).toEqual(["left", "left"]);
    expect([grants(organizer), members(householdOf(organizer))]).toEqual([0, 1]);
  });

  // The first session holds the lock before the second one starts, and touches the second one's rows afterwards.
  it.each([
    ["removing a member", (o: string, b: string) => `select public.household_remove('${o}', '${b}')`, 1],
    ["that member leaving", (_: string, b: string) => `select public.household_leave('${b}')`, 1],
    ["the organizer closing it", (o: string) => `select public.household_leave('${o}')`, 1],
    ["the organizer closing it", (o: string) => `select public.household_leave('${o}')`, 0],
    ["a grant to that member", (o: string, b: string) => `delete from public.household_grants where owner_id = '${b}'; ${
      grantSql("HOUSEHOLD", o, b, "shopping_list")}`, 1],
  ] as const)("%s and an account deletion at the same moment both finish", async (_, sql, deleted) => {
    const people = household(2);
    const [organizer, b, c] = people;
    const id = householdOf(organizer);
    const results = await Promise.allSettled([
      psql(`begin; set local role service_role; select status from public.household_invite('${organizer}', '${hash()}', 6);
        select pg_sleep(0.4); ${sql(organizer, b).replace("HOUSEHOLD", id)}; commit`),
      psql(`select pg_sleep(0.1); set role service_role; select public.delete_account('${people[deleted]}') ->> 'status'`)]);
    expect(results.map((r) => (r.status === "rejected" ? String(r.reason) : r.status))).toEqual(["fulfilled", "fulfilled"]);
    expect([grants(people[deleted]), householdOf(people[deleted])]).toEqual([0, ""]);
    expect(grants(c)).toBe(members(id) === 2 ? 2 : 0);
  });

  it("every change of a member, an invitation or a grant takes the one lock first", () => {
    const [organizer, b] = household(1);
    const id = householdOf(organizer);
    for (const change of [
      `delete from public.households where id = '${id}'`,
      `delete from public.household_members where user_id = '${b}'`,
      `delete from public.household_members where user_id = '${randomUUID()}'`,
      `delete from public.household_invitations where household_id = '${id}'`,
      `delete from public.household_grants where owner_id = '${b}'`,
      grantSql(id, b, organizer, "shopping_list"),
    ]) {
      expect(runSql(`begin; ${change}; select 'locks:' || count(*) from pg_locks
        where locktype = 'advisory' and pid = pg_backend_pid(); rollback`), change).toContain("locks:1");
    }
  });
});

describe.skipIf(!HAS_DB)("the log", () => {
  const log = (owner: string) => runSql(`select coalesce(viewer_id::text, 'gone') || ':' || event from public.household_grant_log
    where owner_id = '${owner}' order by at, event`).split("\n").filter(Boolean);

  it("keeps what was given and ended, and goes with its owner", () => {
    const [a, b] = household(1);
    asServer(`delete from public.household_grants where owner_id = '${a}'`);
    expect([log(a), log(b)]).toEqual([[`${b}:granted`, `${b}:ended`], [`${a}:granted`]]);
    expect(asServer(`select public.delete_account('${b}') ->> 'status'`)).toBe("deleted");
    expect([log(a), log(b)]).toEqual([["gone:granted", "gone:ended"], []]);
  });

  it("is cleared with the test account that owns it", () => {
    const [a, b] = household(1);
    runSql(`select public.test_reset_user('${a}')`);
    expect([log(a), log(b)]).toEqual([[], [`${a}:granted`, `${a}:ended`]]);
  });

  it("never stops an account from being deleted directly", () => {
    const [a, b] = household(1);
    runSql(`delete from auth.users where id = '${b}'`);
    expect([grants(a), log(a)]).toEqual([0, ["gone:granted", "gone:ended"]]);
  });
});

describe.skipIf(!HAS_DB)("the down migration", () => {
  it("refuses while a household or the history of a grant exists, removes everything when told to, and the file applies again", () => {
    const strip = (sql: string) => sql.replace(/^set local .*$/gm, "");
    const [up, down] = [strip(readMig(FILE)), strip(readDown(FILE))];
    const [organizer] = household(1);
    expect(() => runSql(`begin; ${down}; rollback;`)).toThrow(/households holds rows that cannot be rebuilt/);
    expect(leave(organizer)).toBe("closed");
    // Another test file may have a household open, so they are cleared inside the transaction.
    expect(() => runSql(`begin; delete from public.households; ${down}; rollback;`)).toThrow(/household_grant_log holds rows that cannot be rebuilt/);
    const left = `select 'left:' || (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
      and relname like 'household%') || ',' || (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^_?household_')`;
    const out = runSql(`begin; set local app.allow_down_data_loss = 'on'; ${down}; ${left}; ${up}; ${left}; rollback;`);
    expect(out.split("\n").filter((l) => l.startsWith("left:"))).toEqual(["left:0,0", "left:5,7"]);
  });
});
