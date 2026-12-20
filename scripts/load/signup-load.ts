/** W049 concurrent sign-up load test (isolated local test stack only: API 56321). */
import { randomBytes, randomUUID } from "node:crypto";
import { loadavg } from "node:os";
import { fileURLToPath } from "node:url";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { summarize, type StepSummary } from "@/lib/timing";

export type Env = Record<string, string | undefined>;
export const TEST_STACK_API_PORT = "56321", LOAD_EMAIL_PREFIX = "w049-load-";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]), LOAD_EMAIL_DOMAIN = "load.invalid";
export const waitMs = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const errText = (e: unknown): string => e instanceof Error ? e.message : String(e);
export const createAdmin = (origin: string, key: string): SupabaseClient =>
  createClient(origin, key, { auth: { persistSession: false, autoRefreshToken: false } });
export function flagReader(argv: string[]) {
  const val = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const num = (f: string, fb: number, min: number, max: number, whole = true) => {
    const raw = val(f); if (raw === undefined) return fb; const n = Number(raw);
    if (!Number.isFinite(n) || (whole && !Number.isInteger(n)) || n < min || n > max)
      throw new Error(`${f} must be a ${whole ? "whole " : ""}number from ${min} to ${max}`);
    return n; };
  return { val, num }; }
const parseUrl = (raw: string) => { try { return new URL(raw); } catch { throw new Error(`refusing: ${raw} is not a URL`); } };
export function assertLocalStack(raw: string | undefined): URL {
  if (!raw) throw new Error("SUPABASE_TEST_URL is not set; source .supabase-test/.env first");
  const u = parseUrl(raw);
  if (u.protocol !== "http:" || !LOCAL_HOSTS.has(u.hostname) || u.port !== TEST_STACK_API_PORT)
    throw new Error(`refusing: ${u.origin} is not the isolated test stack (http://127.0.0.1:${TEST_STACK_API_PORT})`);
  return u; }
export function assertLocalApp(raw: string): URL { const u = parseUrl(raw);
  if (u.protocol !== "http:" || !LOCAL_HOSTS.has(u.hostname)) throw new Error(`refusing: ${u.origin} is not a local app server`);
  return u; }
export type SignupArgs = { n: number; concurrency: number; maxLoad: number; app: string | null;
  bootstrap: string; dryRun: boolean; out: string | null };
export type SignupReport = { stack: string; app: string | null; bootstrap: string | null; requested: number;
  concurrency: number; signedUp: number; rateLimited: number; errors: number; errorRate: number;
  bootstrapErrors: number; steps: StepSummary[]; peakLoad1m: number; maxLoad: number; wallMs: number; errorSamples: string[] };
export function parseSignupArgs(argv: string[]): SignupArgs {
  const { val, num } = flagReader(argv), bootstrap = val("--bootstrap") ?? "/api/foods/world";
  if (!bootstrap.startsWith("/api/")) throw new Error("--bootstrap must be an /api/ path");
  return { n: num("--n", 50, 1, 5_000), concurrency: num("--concurrency", 10, 1, 200),
    maxLoad: num("--max-load", 20, 1, 1_000), bootstrap, dryRun: argv.includes("--dry-run"), out: val("--out") ?? null,
    app: argv.includes("--no-bootstrap") ? null : val("--app") ?? "http://localhost:3000" }; }
export function cookieSessionClient(origin: string, anonKey: string) {
  const jar = new Map<string, string>();
  const client = createServerClient(origin, anonKey, { cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: (cs) => { for (const c of cs) if (c.value) jar.set(c.name, c.value); else jar.delete(c.name); }, } });
  return { client, cookie: () => [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ") }; }
export async function deleteAccounts(admin: SupabaseClient, ids: string[], batch = 20) {
  let deleted = 0, failed = 0;
  for (let i = 0; i < ids.length; i += batch) {
    const res = await Promise.all(ids.slice(i, i + batch).map((id) => admin.auth.admin.deleteUser(id)));
    const f = res.filter((r) => r.error).length; failed += f; deleted += res.length - f; }
  return { deleted, failed }; }
export async function sweepLoadAccounts(admin: SupabaseClient, prefix: string): Promise<number> {
  const found: string[] = [];
  for (let page = 1; page <= 200; page += 1) { const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1_000 });
    if (error) throw new Error(`listUsers: ${error.message}`);
    for (const u of data.users) if (u.email?.startsWith(prefix)) found.push(u.id);
    if (data.users.length < 1_000) break; }
  const { failed } = await deleteAccounts(admin, found);
  if (failed > 0) throw new Error(`could not delete ${failed} leftover load account(s)`);
  return found.length; }
export async function cleanupAccounts(admin: SupabaseClient, ids: string[], prefix: string, batch = 20) {
  let deleted = 0, leftoversSwept = 0;
  try { const res = await deleteAccounts(admin, ids, batch); deleted = res.deleted;
    if (res.failed > 0) console.warn(`${res.failed} delete(s) failed; sweeping by prefix`);
  } catch (e) { console.error("cleanup: deleting load accounts failed", e); }
  try { leftoversSwept = await sweepLoadAccounts(admin, prefix); }
  catch (e) { console.error(`cleanup: sweep failed; delete accounts starting ${prefix} by hand`, e); }
  return { deleted, leftoversSwept }; }
export async function runSignupLoad(args: SignupArgs, env: Env): Promise<SignupReport> {
  const stack = assertLocalStack(env.SUPABASE_TEST_URL), app = args.app === null ? null : assertLocalApp(args.app);
  const anon = env.SUPABASE_TEST_ANON_KEY, service = env.SUPABASE_TEST_SERVICE_ROLE_KEY;
  if (!anon || !service) throw new Error("SUPABASE_TEST_ANON_KEY and SUPABASE_TEST_SERVICE_ROLE_KEY must be set");
  const admin = createAdmin(stack.origin, service), prefix = `${LOAD_EMAIL_PREFIX}${randomUUID().slice(0, 8)}-`;
  const created: string[] = [], rows: { path: string; step: string; ms: number }[] = [], errorSamples: string[] = [];
  const peak = { value: loadavg()[0] }; let signedUp = 0, rateLimited = 0, errors = 0, bootstrapErrors = 0;
  const sample = (t: string) => { if (errorSamples.length < 10) errorSamples.push(t); };
  const one = async (i: number) => { const { client, cookie } = cookieSessionClient(stack.origin, anon), t0 = performance.now();
    const { data, error } = await client.auth.signUp({
      email: `${prefix}${i}@${LOAD_EMAIL_DOMAIN}`, password: randomBytes(18).toString("base64url") });
    const ms = performance.now() - t0; if (data?.user?.id) created.push(data.user.id);
    if (error) {
      if (error.status === 429) rateLimited += 1; else { errors += 1; sample(`signup ${error.status ?? "?"}: ${error.message}`); }
      return; }
    if (!data.session || !data.user) { errors += 1; sample("signup returned no session (email confirmations on?)"); return; }
    signedUp += 1; rows.push({ path: "signup", step: "auth", ms }); if (!app) return; const t1 = performance.now();
    try { const res = await fetch(new URL(args.bootstrap, app), { headers: { cookie: cookie(), "x-smc-account": data.user.id } });
      await res.arrayBuffer(); rows.push({ path: "signup", step: "bootstrap", ms: performance.now() - t1 });
      if (!res.ok) { bootstrapErrors += 1; sample(`bootstrap ${res.status}`); }
    } catch (e) { bootstrapErrors += 1; sample(`bootstrap: ${errText(e)}`); } };
  const started = performance.now();
  try { let next = 0;
    const lane = async () => { while (next < args.n) {
        for (;;) {
          const now = loadavg()[0]; peak.value = Math.max(peak.value, now); if (now < args.maxLoad) break; await waitMs(1_000); }
        try { await one(next++); } catch (e) { errors += 1; sample(`signup threw: ${errText(e)}`); } } };
    const sampler = setInterval(() => { peak.value = Math.max(peak.value, loadavg()[0]); }, 1_000);
    try { await Promise.all(Array.from({ length: Math.min(args.concurrency, args.n) }, lane)); }
    finally { clearInterval(sampler); }
  } finally { await cleanupAccounts(admin, created, prefix); }
  return { stack: stack.origin, app: app?.origin ?? null, bootstrap: app ? args.bootstrap : null,
    requested: args.n, concurrency: args.concurrency, signedUp, rateLimited, errors, errorRate: errors / args.n,
    bootstrapErrors, steps: summarize(rows), peakLoad1m: Math.round(peak.value * 100) / 100,
    maxLoad: args.maxLoad, wallMs: Math.round(performance.now() - started), errorSamples }; }
export function signupPlan(args: SignupArgs, env: Env): string[] {
  const stack = assertLocalStack(env.SUPABASE_TEST_URL), app = args.app === null ? null : assertLocalApp(args.app);
  return [`stack ${stack.origin} (isolated test stack only)`,
    `${args.n} sign-ups, ${args.concurrency} at a time, holding the 1-minute load under ${args.maxLoad}`,
    app === null ? "no bootstrap call" : `then GET ${new URL(args.bootstrap, app).href} per account`,
    `every account made (${LOAD_EMAIL_PREFIX}<run>-<n>@${LOAD_EMAIL_DOMAIN}) is deleted afterwards`]; }
export async function runLoadCli<A extends { dryRun: boolean; out: string | null }, R>(
  args: A, plan: () => string[], run: () => Promise<R>, ): Promise<void> {
  if (args.dryRun) { plan().forEach((l) => console.log(l)); return; }
  const text = JSON.stringify(await run(), null, 2); console.log(text);
  if (args.out) await (await import("node:fs/promises")).writeFile(args.out, `${text}\n`); }
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = parseSignupArgs(process.argv.slice(2));
  runLoadCli(args, () => signupPlan(args, process.env), () => runSignupLoad(args, process.env))
    .catch((e) => { console.error(errText(e)); process.exitCode = 1; }); }
