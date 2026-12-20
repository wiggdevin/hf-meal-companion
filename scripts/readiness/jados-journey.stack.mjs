/** Local stack, psql, snapshots, Mailpit, server, and fixture cleanup for JADOS replay. */
import { execFileSync, spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { assertLoopback, assertLoopbackDb, serverEnv } from "./jados-journey.lib.mjs";

export const MAILPIT = "http://127.0.0.1:54324", FIXTURE_PREFIX = "jados-a-";
export async function poll(fn, { timeout = 10_000, interval = 150 } = {}) {
  let lastError;
  for (let end = Date.now() + timeout; Date.now() < end; await sleep(interval))
    try { const v = await fn(); if (v) return v; } catch (e) { lastError = e; }
  throw lastError ?? new Error(`Timed out after ${timeout} ms`); }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function sqlUuid(id) {
  if (!UUID_RE.test(id ?? "")) throw new Error("not a uuid");
  return `'${id}'`; }
export function localStack(env = process.env) {
  let { SUPABASE_TEST_URL: url, SUPABASE_TEST_ANON_KEY: anonKey,
    SUPABASE_TEST_SERVICE_ROLE_KEY: serviceKey, SUPABASE_TEST_DB_URL: dbUrl } = env;
  if (!url || !anonKey || !serviceKey || !dbUrl) {
    let out; try { out = execFileSync("supabase", ["status", "-o", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
    catch { throw new Error("Local Supabase is not running (supabase status failed)"); }
    const rd = (k) => out.split("\n").map((l) => /^([A-Z_]+)="?([^"]*)"?$/.exec(l.trim())).find((m) => m?.[1] === k)?.[2];
    url ||= rd("API_URL"); anonKey ||= rd("ANON_KEY"); serviceKey ||= rd("SERVICE_ROLE_KEY"); dbUrl ||= rd("DB_URL"); }
  assertLoopback(url); assertLoopbackDb(dbUrl);
  if (!anonKey || !serviceKey || !dbUrl) throw new Error("Local Supabase keys are missing");
  return { url, anonKey, serviceKey, dbUrl }; }
export function sql(stack, query) {
  const db = new URL(stack.dbUrl);
  return execFileSync("psql", ["-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PGHOST: db.hostname, PGPORT: db.port || "5432",
      PGUSER: decodeURIComponent(db.username), PGPASSWORD: decodeURIComponent(db.password),
      PGDATABASE: db.pathname.slice(1) || "postgres", PGCONNECT_TIMEOUT: "5" },
  }).trim(); }
export const sqlJson = (stack, query) => { const out = sql(stack, query); return out ? JSON.parse(out) : null; };
export const userTables = (stack) => sql(stack,
  "select string_agg(c.table_name, ' ' order by c.table_name) from information_schema.columns c "
  + "join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name "
  + "where c.table_schema = 'public' and c.column_name = 'user_id' and t.table_type = 'BASE TABLE'").split(" ").filter(Boolean);
export function userIdFor(stack, email) {
  if (!/^[a-z0-9.+-]+@example\.test$/.test(email)) throw new Error("fixture email only");
  return sql(stack, `select id from auth.users where email = '${email}'`) || null; }
export const snapshot = (stack, userId) => {
  const u = sqlUuid(userId);
  return sqlJson(stack, `select json_build_object(
    'settings', (select json_build_object('meals_per_day', meals_per_day, 'time_zone', time_zone, 'slot_times', slot_times,
      'shift_minutes', shift_minutes, 'goal', goal, 'activity_level', activity_level, 'training_weekdays', training_weekdays,
      'food_world', food_world, 'onboarded', onboarded_at is not null) from user_settings where user_id = ${u}),
    'targets', (select coalesce(json_agg(json_build_object('effective_from', effective_from, 'rev', rev, 'kcal_train', kcal_train,
      'kcal_rest', kcal_rest, 'protein_g', protein_g) order by rev), '[]') from target_profiles where user_id = ${u}),
    'plan_days', (select coalesce(json_agg(json_build_object('local_date', local_date, 'swaps', swaps,
      'eaten', (select coalesce(json_agg(k order by k), '[]') from jsonb_each(coalesce(eaten_slots, '{}'::jsonb)) e(k, v)
        where v->>'eaten_at' is not null),
      'marked', (select coalesce(json_agg(k order by k), '[]') from jsonb_object_keys(coalesce(eaten_slots, '{}'::jsonb)) k))
      order by local_date), '[]') from plan_days where user_id = ${u}),
    'selections', (select coalesce(json_agg(json_build_object('local_date', local_date, 'slot_id', slot_id,
      'recipe_name', recipe_name) order by local_date, slot_id), '[]') from recipe_plan_selections where user_id = ${u}),
    'consumed', (select coalesce(json_agg(json_build_object('local_date', local_date, 'slot_id', slot_id,
      'eaten', mark->>'eaten_at' is not null) order by local_date, slot_id), '[]')
      from recipe_consumed_slot_state where user_id = ${u}),
    'consumed_requests', (select count(*) from recipe_consumed_requests where user_id = ${u}),
    'undo_requests', (select count(*) from recipe_consumed_undo_requests where user_id = ${u}),
    'food_marks', (select count(*) from user_food_prefs where user_id = ${u}),
    'saved_meals', (select count(*) from favorites_meals where user_id = ${u} and deleted_at is null),
    'log_entries', (select count(*) from log_entries where user_id = ${u}),
    'water', (select coalesce(json_agg(json_build_object('local_date', local_date, 'cups', cups) order by local_date), '[]')
      from water_log where user_id = ${u}),
    'tokens', (select json_build_object('active', count(*) filter (where revoked_at is null),
      'revoked', count(*) filter (where revoked_at is not null)) from api_tokens where user_id = ${u}),
    'health_sources', (select coalesce(json_agg(json_build_object('kind', kind, 'revoked', revoked_at is not null) order by kind), '[]')
      from health_sources where user_id = ${u}),
    'coach_messages', (select count(*) from coach_messages where user_id = ${u}))`); };
export function rowCounts(stack, ids, tables = userTables(stack)) {
  if (!ids.length) return {};
  const list = ids.map(sqlUuid).join(",");
  const union = tables.map((t) => `select '${t}' t, count(*) n from public."${t}" where user_id in (${list})`).join(" union all ");
  return sqlJson(stack, `select coalesce(json_object_agg(t, n), '{}') from (${union}) x where n > 0`) ?? {}; }
export async function cleanupFixtures(stack) {
  const like = `from auth.users where email like '${FIXTURE_PREFIX}%@example.test'`;
  const ids = sql(stack, `select coalesce(string_agg(id::text, ' '), '') ${like}`).split(" ").filter(Boolean);
  const tables = userTables(stack), errors = [];
  if (ids.length) {
    const list = ids.map(sqlUuid).join(","), drop = (t) => sql(stack, `delete from public."${t}" where user_id in (${list})`);
    for (const t of tables.filter((t) => { try { drop(t); return false; } catch { return true; } }))
      try { drop(t); } catch (e) { errors.push(`${t}: ${String(e.stderr ?? e).split("\n")[0].slice(0, 120)}`); }
    for (const id of ids) {
      const res = await fetch(`${stack.url}/auth/v1/admin/users/${id}`, { method: "DELETE",
        headers: { apikey: stack.serviceKey, Authorization: `Bearer ${stack.serviceKey}` } });
      if (!res.ok) errors.push(`auth delete ${res.status}`); } }
  const leftRows = rowCounts(stack, ids, tables), leftUsers = Number(sql(stack, `select count(*) ${like}`));
  return { deleted: ids.length, leftRows, leftUsers, errors, ok: leftUsers === 0 && !Object.keys(leftRows).length }; }
export async function magicLink(email, since, timeout = 20_000) {
  assertLoopback(MAILPIT, "MAILPIT");
  for (let end = Date.now() + timeout; Date.now() < end; await sleep(400)) {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const msg = (list.messages ?? []).find((m) => Date.parse(m.Created) >= since - 2000); if (!msg) continue;
    const full = await (await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`)).json();
    const link = (`${full.HTML ?? ""} ${full.Text ?? ""}`.match(/https?:\/\/[^\s"'<>]+/g) ?? [])[0];
    if (!link) continue;
    const url = new URL(link.replaceAll("&amp;", "&")); assertLoopback(url.origin, "magic link");
    return { url: url.toString(), hasCode: /\b\d{6}\b/.test(full.Text ?? "") }; }
  throw new Error("No sign-in email arrived"); }
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
export async function assertPortFree(port) {
  if (await fetch(`http://localhost:${port}/`, { redirect: "manual" }).then(() => true, () => false))
    throw new Error(`port ${port} already has a server; stop it first (its backend cannot be verified as local)`); }
export async function startServer({ cwd, port, stack, log }) {
  const env = serverEnv(process.env, stack, { COACH_ENABLED: "1", HEALTH_INGEST_ENABLED: "1", OPEN_WORLD_ENABLED: "1",
    PRICE_BOOK_ENABLED: "1", NEXT_PUBLIC_CATALOG_SEARCH: "1", CRON_SECRET: randomHex(24), HEALTH_TOKEN_KEY: randomHex(32) });
  await assertPortFree(port);
  const child = spawn("mise", ["exec", "node@22.18.0", "--", "pnpm", "exec", "next", "dev", "-p", String(port)],
    { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: false });
  child.stdout.on("data", (d) => log?.(String(d))); child.stderr.on("data", (d) => log?.(String(d)));
  const origin = `http://localhost:${port}`;
  for (let end = Date.now() + 180_000; Date.now() < end; await sleep(1000)) {
    if (child.exitCode !== null) throw new Error(`next dev exited (${child.exitCode})`);
    if (await fetch(`${origin}/sign-in`).then((r) => r.status < 500, () => false)) return { child, origin }; }
  child.kill("SIGTERM"); throw new Error("next dev did not answer in 180 s"); }
export const stopServer = (s) => { if (s?.child && s.child.exitCode === null) s.child.kill("SIGTERM"); };
export async function loadPlaywright() {
  for (const spec of [process.env.PLAYWRIGHT_MODULE,
    `${process.env.HOME}/.cache/jados-readiness/node_modules/playwright/index.mjs`, "playwright"].filter(Boolean))
    try { return await import(spec); } catch { /* next */ }
  if (process.env.HOME) {
    const root = join(process.env.HOME, "Library/pnpm/store/v11/links/@/playwright");
    const versions = await readdir(root).then((v) => v.sort().reverse(), () => []);
    for (const v of versions) for (const h of await readdir(join(root, v)))
      try { return await import(join(root, v, h, "node_modules/playwright/index.mjs")); } catch { /* next */ }
  }
  throw new Error("Playwright not found: set PLAYWRIGHT_MODULE or install it in ~/.cache/jados-readiness"); }
