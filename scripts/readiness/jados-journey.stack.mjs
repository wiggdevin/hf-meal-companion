/**
 * Side-effecting helpers for the JADOS journey replay: the local stack's environment, the dev
 * server, read-only database snapshots, the Mailpit sign-in link and fixture cleanup.
 * Every URL is checked against the loopback guard before it is used.
 */
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { assertLoopback, assertLoopbackDb, serverEnv } from "./jados-journey.lib.mjs";

export const MAILPIT = "http://127.0.0.1:54324";
export const FIXTURE_PREFIX = "jados-a-";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The local stack's URL and keys. Taken from SUPABASE_TEST_* when set, else read from
 * `supabase status -o env` (a read; the stack is never started or stopped here).
 */
export function localStack(env = process.env) {
  let url = env.SUPABASE_TEST_URL;
  let anonKey = env.SUPABASE_TEST_ANON_KEY;
  let serviceKey = env.SUPABASE_TEST_SERVICE_ROLE_KEY;
  let dbUrl = env.SUPABASE_TEST_DB_URL;
  if (!url || !anonKey || !serviceKey || !dbUrl) {
    let out = "";
    try {
      out = execFileSync("supabase", ["status", "-o", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch { throw new Error("Local Supabase is not running (supabase status failed)"); }
    const read = (name) => out.split("\n")
      .map((line) => /^([A-Z_]+)="?([^"]*)"?$/.exec(line.trim())).find((m) => m?.[1] === name)?.[2];
    url ||= read("API_URL"); anonKey ||= read("ANON_KEY");
    serviceKey ||= read("SERVICE_ROLE_KEY"); dbUrl ||= read("DB_URL");
  }
  assertLoopback(url);
  assertLoopbackDb(dbUrl);
  if (!anonKey || !serviceKey || !dbUrl) throw new Error("Local Supabase keys are missing");
  return { url, anonKey, serviceKey, dbUrl };
}

/** psql with the connection in PG* variables, never in argv. Returns trimmed stdout. */
export function sql(stack, query) {
  const db = new URL(stack.dbUrl);
  return execFileSync("psql", ["-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PGHOST: db.hostname, PGPORT: db.port || "5432",
      PGUSER: decodeURIComponent(db.username), PGPASSWORD: decodeURIComponent(db.password),
      PGDATABASE: db.pathname.slice(1) || "postgres", PGCONNECT_TIMEOUT: "5" },
  }).trim();
}

export function sqlJson(stack, query) {
  const out = sql(stack, query);
  return out ? JSON.parse(out) : null;
}

function uuid(id) {
  if (!UUID_RE.test(id)) throw new Error("not a uuid");
  return `'${id}'`;
}

/** Public tables with a user_id column, read live from the schema. */
export function userTables(stack) {
  return sql(stack, "select string_agg(c.table_name, ' ' order by c.table_name) from information_schema.columns c "
    + "join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name "
    + "where c.table_schema = 'public' and c.column_name = 'user_id' and t.table_type = 'BASE TABLE'").split(" ").filter(Boolean);
}

export function userIdFor(stack, email) {
  if (!/^[a-z0-9.+-]+@example\.test$/.test(email)) throw new Error("fixture email only");
  return sql(stack, `select id from auth.users where email = '${email}'`) || null;
}

/**
 * The persisted state a journey step can change, with run-specific values left for normalize()
 * to drop. Dates stay as ISO dates so normalize can turn them into day offsets.
 */
export function snapshot(stack, userId) {
  const u = uuid(userId);
  return sqlJson(stack, `select json_build_object(
    'settings', (select json_build_object('meals_per_day', meals_per_day, 'time_zone', time_zone,
      'slot_times', slot_times, 'shift_minutes', shift_minutes, 'goal', goal, 'activity_level', activity_level,
      'training_weekdays', training_weekdays, 'food_world', food_world, 'onboarded', onboarded_at is not null)
      from user_settings where user_id = ${u}),
    'targets', (select coalesce(json_agg(json_build_object('effective_from', effective_from, 'rev', rev,
      'kcal_train', kcal_train, 'kcal_rest', kcal_rest, 'protein_g', protein_g) order by rev), '[]')
      from target_profiles where user_id = ${u}),
    'plan_days', (select coalesce(json_agg(json_build_object('local_date', local_date, 'swaps', swaps,
      'eaten', (select coalesce(json_agg(k order by k), '[]') from jsonb_each(coalesce(eaten_slots, '{}'::jsonb)) e(k, v)
        where v->>'eaten_at' is not null),
      'marked', (select coalesce(json_agg(k order by k), '[]') from jsonb_object_keys(coalesce(eaten_slots, '{}'::jsonb)) k))
      order by local_date), '[]') from plan_days where user_id = ${u}),
    'selections', (select coalesce(json_agg(json_build_object('local_date', local_date, 'slot_id', slot_id,
      'recipe_name', recipe_name) order by local_date, slot_id), '[]') from recipe_plan_selections where user_id = ${u}),
    'consumed', (select coalesce(json_agg(json_build_object('local_date', local_date, 'slot_id', slot_id,
      'eaten', mark->>'eaten_at' is not null) order by local_date, slot_id), '[]') from recipe_consumed_slot_state where user_id = ${u}),
    'consumed_requests', (select count(*) from recipe_consumed_requests where user_id = ${u}),
    'undo_requests', (select count(*) from recipe_consumed_undo_requests where user_id = ${u}),
    'food_marks', (select count(*) from user_food_prefs where user_id = ${u}),
    'saved_meals', (select count(*) from favorites_meals where user_id = ${u} and deleted_at is null),
    'log_entries', (select count(*) from log_entries where user_id = ${u}),
    'water', (select coalesce(json_agg(json_build_object('local_date', local_date, 'cups', cups) order by local_date), '[]')
      from water_log where user_id = ${u}),
    'tokens', (select json_build_object('active', count(*) filter (where revoked_at is null), 'revoked', count(*) filter (where revoked_at is not null))
      from api_tokens where user_id = ${u}),
    'health_sources', (select coalesce(json_agg(json_build_object('kind', kind, 'revoked', revoked_at is not null) order by kind), '[]')
      from health_sources where user_id = ${u}),
    'coach_messages', (select count(*) from coach_messages where user_id = ${u})
  )`);
}

/** Row counts per user table for a set of fixture ids (cleanup verification). */
export function rowCounts(stack, ids, tables = userTables(stack)) {
  if (!ids.length) return {};
  const list = ids.map(uuid).join(",");
  const parts = tables.map((t) => `select '${t}' t, count(*) n from public."${t}" where user_id in (${list})`);
  const rows = sqlJson(stack, `select coalesce(json_object_agg(t, n), '{}') from (${parts.join(" union all ")}) x where n > 0`);
  return rows ?? {};
}

/** Deletes this lane's fixture accounts (email prefix `jados-a-`) and verifies nothing is left. */
export async function cleanupFixtures(stack) {
  const ids = sql(stack, `select coalesce(string_agg(id::text, ' '), '') from auth.users where email like '${FIXTURE_PREFIX}%@example.test'`)
    .split(" ").filter(Boolean);
  const tables = userTables(stack);
  const errors = [];
  if (ids.length) {
    const list = ids.map(uuid).join(",");
    const drop = (t) => sql(stack, `delete from public."${t}" where user_id in (${list})`);
    // A table another one still points at fails on the first pass and goes on the second.
    const held = tables.filter((t) => { try { drop(t); return false; } catch { return true; } });
    for (const t of held) {
      try { drop(t); } catch (e) { errors.push(`${t}: ${String(e.stderr ?? e).split("\n")[0].slice(0, 120)}`); }
    }
    for (const id of ids) {
      const res = await fetch(`${stack.url}/auth/v1/admin/users/${id}`, { method: "DELETE",
        headers: { apikey: stack.serviceKey, Authorization: `Bearer ${stack.serviceKey}` } });
      if (!res.ok) errors.push(`auth delete ${res.status}`);
    }
  }
  const left = rowCounts(stack, ids, tables);
  const users = Number(sql(stack, `select count(*) from auth.users where email like '${FIXTURE_PREFIX}%@example.test'`));
  return { deleted: ids.length, leftRows: left, leftUsers: users, errors, ok: users === 0 && Object.keys(left).length === 0 };
}

/** The newest magic link sent to `email` after `since` (ms epoch). */
export async function magicLink(email, since, timeout = 20_000) {
  assertLoopback(MAILPIT, "MAILPIT");
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const msg = (list.messages ?? []).find((m) => Date.parse(m.Created) >= since - 2000);
    if (msg) {
      const full = await (await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`)).json();
      const link = (`${full.HTML ?? ""} ${full.Text ?? ""}`.match(/https?:\/\/[^\s"'<>]+/g) ?? [])[0];
      if (link) {
        const url = new URL(link.replaceAll("&amp;", "&"));
        assertLoopback(url.origin, "magic link");
        return { url: url.toString(), hasCode: /\b\d{6}\b/.test(full.Text ?? "") };
      }
    }
    await sleep(400);
  }
  throw new Error("No sign-in email arrived");
}

/** Starts `next dev` on localhost with the allowlisted environment; resolves when it answers. */
export async function startServer({ cwd, port, stack, log }) {
  const extra = { COACH_ENABLED: "1", HEALTH_INGEST_ENABLED: "1", OPEN_WORLD_ENABLED: "1",
    PRICE_BOOK_ENABLED: "1", NEXT_PUBLIC_CATALOG_SEARCH: "1", CRON_SECRET: randomHex(24), HEALTH_TOKEN_KEY: randomHex(32) };
  const env = serverEnv(process.env, stack, extra);
  await assertPortFree(port);
  const child = spawn("mise", ["exec", "node@22.18.0", "--", "pnpm", "exec", "next", "dev", "-p", String(port)],
    { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: false });
  child.stdout.on("data", (d) => log?.(String(d)));
  child.stderr.on("data", (d) => log?.(String(d)));
  const origin = `http://localhost:${port}`;
  const end = Date.now() + 180_000;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`next dev exited (${child.exitCode})`);
    try { const res = await fetch(`${origin}/sign-in`); if (res.status < 500) return { child, origin }; } catch { /* not up yet */ }
    await sleep(1000);
  }
  child.kill("SIGTERM");
  throw new Error("next dev did not answer in 180 s");
}

/**
 * Refuses a port that already answers: the backend of a server this run did not start cannot be
 * seen from outside, and it may be a real one.
 */
export async function assertPortFree(port) {
  const answered = await fetch(`http://localhost:${port}/`, { redirect: "manual" }).then(() => true, () => false);
  if (answered) throw new Error(`port ${port} already has a server; stop it first (its backend cannot be verified as local)`);
}

export function stopServer(server) {
  if (server?.child && server.child.exitCode === null) server.child.kill("SIGTERM");
}

function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, `${process.env.HOME}/.cache/jados-readiness/node_modules/playwright/index.mjs`, "playwright"].filter(Boolean);
  for (const spec of candidates) {
    try { return await import(spec); } catch { /* next */ }
  }
  throw new Error("Playwright not found: set PLAYWRIGHT_MODULE or install it in ~/.cache/jados-readiness");
}
