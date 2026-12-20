/** W049 1,000-account job-sweep soak (isolated local test stack only: API 56321). */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BUDGET_MS, HARD_STOP_MS, listOf, sweep, utcDate } from "@/lib/server/job-cursor";
import { accountIds } from "@/lib/server/jobs";
import { assertLocalApp, assertLocalStack, cleanupAccounts, cookieSessionClient, createAdmin,
  errText, flagReader, runLoadCli, waitMs, type Env } from "./signup-load";

export const SOAK_EMAIL_PREFIX = "w049-soak-", SOAK_ROUTES = ["estimate", "weekly-proposal"] as const;
const MAX_RUNS = 60, MAX_FIRES = 30;
type Admin = Parameters<typeof sweep>[0];
export type SoakArgs = { accounts: number; failRate: number; budgetMs: number; concurrency: number;
  workMs: number; app: string | null; routes: string[]; dryRun: boolean; out: string | null };
export type RunRecord = { phase: "listing" | "retry"; ms: number; started: number; failed: number;
  retryQueued: number; complete: boolean; passDone: boolean };
export type HarnessReport = { job: string; accountsSeeded: number; listed: number; budgetMs: number; concurrency: number;
  failRate: number; passDone: boolean; passMs: number; runs: RunRecord[]; retryDepth: number; attemptsHistogram: Record<string, number> };
export type RouteReport = { route: string; fires: { method: string; status: number; ms: number; body: unknown }[];
  passDone: boolean; passMs: number; retryQueued: number | null; error?: string };
export type SoakReport = { stack: string; seedMs: number; harness: HarnessReport; routes: RouteReport[];
  cleanup: { deleted: number; leftoversSwept: number; cursorRowsDeleted: number } };
export function parseSoakArgs(argv: string[]): SoakArgs {
  const { val, num } = flagReader(argv); const routes = (val("--routes") ?? "estimate").split(",").map((r) => r.trim()).filter(Boolean);
  for (const r of routes) if (!(SOAK_ROUTES as readonly string[]).includes(r))
    throw new Error(`--routes: ${r} is not one of ${SOAK_ROUTES.join(", ")}`);
  return { accounts: num("--accounts", 1_000, 1, 20_000), failRate: num("--fail-rate", 0.03, 0, 0.5, false),
    budgetMs: num("--budget-ms", BUDGET_MS, 1_000, BUDGET_MS), concurrency: num("--concurrency", 6, 1, 64),
    workMs: num("--work-ms", 5, 0, 10_000), app: val("--app") ?? null, routes,
    dryRun: argv.includes("--dry-run"), out: val("--out") ?? null }; }
const unit = (k: string, s: string) => createHash("sha256").update(`${s}:${k}`).digest().readUInt32BE(0) / 2 ** 32;
export function injectedOutcome(key: string, attempt: number, failRate: number): "ok" | "retry" | "throw" {
  if (attempt === 1 && unit(key, "first") < failRate) return unit(key, "kind") < 0.5 ? "retry" : "throw";
  return attempt === 2 && unit(key, "first") < failRate / 4 ? "throw" : "ok"; }
async function seed(admin: SupabaseClient, prefix: string, tag: string, n: number, ids: string[]) {
  for (let i = 0; i < n; i += 25) { const batch = await Promise.allSettled(Array.from({ length: Math.min(25, n - i) }, (_, k) =>
      admin.auth.admin.createUser({ email: `${prefix}${i + k}@load.invalid`,
        password: randomBytes(18).toString("base64url"), email_confirm: true, user_metadata: { load_run: tag } })));
    let failure: string | null = null;
    for (const r of batch) {
      if (r.status === "fulfilled" && r.value.data.user && !r.value.error) ids.push(r.value.data.user.id);
      else failure ??= r.status === "rejected" ? String(r.reason) : r.value.error?.message ?? "no user"; }
    if (failure) throw new Error(`createUser: ${failure}`); }
  const now = new Date().toISOString();
  for (let i = 0; i < ids.length; i += 500) { const { error } = await admin.from("user_settings")
      .upsert(ids.slice(i, i + 500).map((user_id) => ({ user_id, first_opened_at: now })), { onConflict: "user_id" });
    if (error) throw new Error(`user_settings: ${error.message}`); } }
async function harnessPass(admin: SupabaseClient, args: SoakArgs, job: string, seeded: Set<string>): Promise<HarnessReport> {
  const attempts = new Map<string, number>(), listedKeys = new Set<string>(), runs: RunRecord[] = [];
  const period = utcDate(), hardStopMs = Math.round(args.budgetMs * (HARD_STOP_MS / BUDGET_MS));
  const passStart = performance.now(); let passDone = false;
  const cursorRow = async () => { const { data, error } = await admin.from("job_cursors").select("listed, retry_keys")
      .eq("job", job).eq("period", period).maybeSingle();
    if (error) throw new Error(`job_cursors: ${error.message}`);
    return data as { listed: boolean; retry_keys: string[] } | null; };
  for (let n = 0; n < MAX_RUNS && !passDone; n += 1) {
    const phase = (await cursorRow())?.listed ? "retry" : "listing", runStart = Date.now(), t0 = performance.now();
    const res = await sweep(admin as Admin, {
      job, period, list: (after) => accountIds(admin as Admin, after), byKeys: listOf, keyOf: (id) => id,
      concurrency: args.concurrency, deadline: runStart + args.budgetMs, hardStop: runStart + hardStopMs, work: async (id) => {
        listedKeys.add(id); if (args.workMs > 0) await waitMs(args.workMs); if (!seeded.has(id)) return "skip";
        const attempt = (attempts.get(id) ?? 0) + 1; attempts.set(id, attempt);
        const out = injectedOutcome(id, attempt, args.failRate); if (out === "throw") throw new Error("injected failure");
        return out; }, });
    if (res.busy) throw new Error(`job ${job}: the pass is held by another run`);
    runs.push({ phase, ms: Math.round(performance.now() - t0), started: res.started, failed: res.failed,
      retryQueued: (await cursorRow())?.retry_keys.length ?? 0, complete: res.complete, passDone: res.passDone });
    passDone = res.passDone; }
  const attemptsHistogram: Record<string, number> = {}; let retryDepth = 0;
  for (const c of attempts.values()) {
    attemptsHistogram[String(c)] = (attemptsHistogram[String(c)] ?? 0) + 1; retryDepth = Math.max(retryDepth, c - 1); }
  return { job, accountsSeeded: seeded.size, listed: listedKeys.size, budgetMs: args.budgetMs,
    concurrency: args.concurrency, failRate: args.failRate, passDone,
    passMs: Math.round(performance.now() - passStart), runs, retryDepth, attemptsHistogram }; }
async function probeApp(admin: SupabaseClient, stack: URL, anon: string, app: URL, prefix: string) {
  const email = `${prefix}probe@load.invalid`, password = randomBytes(18).toString("base64url");
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`probe createUser: ${error?.message ?? "no user"}`);
  try { const { client, cookie } = cookieSessionClient(stack.origin, anon);
    const si = await client.auth.signInWithPassword({ email, password });
    if (si.error) throw new Error(`probe sign-in: ${si.error.message}`);
    const res = await fetch(new URL("/api/foods/world", app), { headers: { cookie: cookie(), "x-smc-account": data.user.id } });
    await res.arrayBuffer();
    if (res.status === 401) throw new Error(`refusing: ${app.origin} rejects the test stack's sessions`);
    if (!res.ok) throw new Error(`refusing: the app probe answered ${res.status}, not 200`);
  } finally { await admin.auth.admin.deleteUser(data.user.id); } }
async function routePass(admin: SupabaseClient, app: URL, route: string, cronSecret: string): Promise<RouteReport> {
  const fires: RouteReport["fires"] = [], period = utcDate(), start = performance.now(), firstAt = new Date();
  let passDone = false, restarted = false, error: string | undefined;
  for (let n = 0; n < MAX_FIRES && !passDone; n += 1) {
    const method = restarted ? "GET" : "POST", t0 = performance.now();
    const res = await fetch(new URL(`/api/jobs/${route}`, app), { method, headers: { authorization: `Bearer ${cronSecret}` } });
    const body = await res.json().catch(() => null) as { incomplete?: boolean; busy?: boolean } | null;
    fires.push({ method, status: res.status, ms: Math.round(performance.now() - t0), body });
    if (!res.ok) { error = `HTTP ${res.status}${res.status === 429 ? " (hourly cron limit)" : ""}`; break; }
    if (body?.busy) { await waitMs(5_000); continue; }
    if (!restarted) {
      const { data } = await admin.from("job_cursors").select("pass_started_at").eq("job", route).eq("period", period).maybeSingle();
      const at = (data as { pass_started_at: string } | null)?.pass_started_at;
      if (!at || new Date(at).getTime() < firstAt.getTime() - 5_000)
        throw new Error(`refusing: ${route}'s pass did not appear in the test stack's job_cursors`);
      restarted = true; }
    passDone = !body?.incomplete; }
  if (!passDone && error === undefined) error = `not done after ${MAX_FIRES} fires`;
  const { data } = await admin.from("job_cursors").select("retry_keys").eq("job", route).eq("period", period).maybeSingle();
  return { route, fires, passDone, passMs: Math.round(performance.now() - start),
    retryQueued: (data as { retry_keys: string[] } | null)?.retry_keys.length ?? null, error }; }
export async function runSoak(args: SoakArgs, env: Env): Promise<SoakReport> {
  const stack = assertLocalStack(env.SUPABASE_TEST_URL), app = args.app === null ? null : assertLocalApp(args.app);
  const service = env.SUPABASE_TEST_SERVICE_ROLE_KEY, anon = env.SUPABASE_TEST_ANON_KEY;
  if (!service) throw new Error("SUPABASE_TEST_SERVICE_ROLE_KEY must be set");
  if (app && (!anon || !env.CRON_SECRET)) throw new Error("--app needs SUPABASE_TEST_ANON_KEY and CRON_SECRET");
  const admin = createAdmin(stack.origin, service), tag = randomUUID().slice(0, 8);
  const prefix = `${SOAK_EMAIL_PREFIX}${tag}-`, job = `w049-soak-${tag}`, ids: string[] = [];
  const cleanup = { deleted: 0, leftoversSwept: 0, cursorRowsDeleted: 0 };
  try { const t0 = performance.now(); await seed(admin, prefix, tag, args.accounts, ids);
    const seedMs = Math.round(performance.now() - t0), harness = await harnessPass(admin, args, job, new Set(ids));
    const routes: RouteReport[] = [];
    if (app && anon && env.CRON_SECRET) { await probeApp(admin, stack, anon, app, prefix);
      for (const r of args.routes) routes.push(await routePass(admin, app, r, env.CRON_SECRET)); }
    return { stack: stack.origin, seedMs, harness, routes, cleanup };
  } finally {
    Object.assign(cleanup, await cleanupAccounts(admin, ids, prefix, 25));
    try { cleanup.cursorRowsDeleted = (await admin.from("job_cursors").delete({ count: "exact" }).eq("job", job)).count ?? 0; }
    catch (e) { console.error(`cleanup: delete job_cursors row ${job} by hand`, e); } } }
export function soakPlan(args: SoakArgs, env: Env): string[] {
  const stack = assertLocalStack(env.SUPABASE_TEST_URL), app = args.app === null ? null : assertLocalApp(args.app);
  return [`stack ${stack.origin} (isolated test stack only)`,
    `seed ${args.accounts} accounts (${SOAK_EMAIL_PREFIX}<run>-<n>@load.invalid) with user_settings rows`,
    `harness sweep: budget ${args.budgetMs} ms, ${args.concurrency} in flight, ${Math.round(args.failRate * 100)} % injected failures`,
    app === null ? "no route passes (no --app)" : `route passes on ${app.origin}: ${args.routes.join(", ")} (probe first)`,
    "delete every seeded account and the harness job_cursors row afterwards"]; }
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = parseSoakArgs(process.argv.slice(2));
  runLoadCli(args, () => soakPlan(args, process.env), () => runSoak(args, process.env))
    .catch((e) => { console.error(errText(e)); process.exitCode = 1; }); }
