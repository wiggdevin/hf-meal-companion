/** Integration-test harness for the Phase 0 Supabase branch (env via `scripts/db-branch.sh env`). */
import { execFileSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
const [URL, ANON, SECRET, DB_URL] = [process.env.SUPABASE_TEST_URL ?? "", process.env.SUPABASE_TEST_ANON_KEY ?? "",
  process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? "", process.env.SUPABASE_TEST_DB_URL ?? ""];
export const HAS_BRANCH = URL.length > 0 && ANON.length > 0 && SECRET.length > 0;
export const HAS_DB = DB_URL.length > 0;
/** Split a Postgres URL into PG* env vars so passwords never appear in process argv. */
export function pgEnvFromUrl(url: string): Record<string, string> {
  const u = new globalThis.URL(url); const ssl = u.searchParams.get("sslmode");
  return { PGHOST: decodeURIComponent(u.hostname), PGPORT: u.port || "5432",
    PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres",
    PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), ...(ssl ? { PGSSLMODE: ssl } : {}) };
}
export function runSql(sql: string): string {
  if (!HAS_DB) throw new Error("runSql() needs SUPABASE_TEST_DB_URL");
  try {
    return execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-At", "-c", sql], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...pgEnvFromUrl(DB_URL) },
    }).trim();
  } catch (e) { throw new Error(`psql failed: ${String((e as { stderr?: Buffer | string }).stderr ?? "")}`); }
}
export type TestUser = { id: string; email: string; password: string };
const CREDENTIALS: Record<"a" | "b", { email: string; password: string }> = {
  a: { email: "p0-user-a@meal-companion.test", password: "p0-user-a-password-1" },
  b: { email: "p0-user-b@meal-companion.test", password: "p0-user-b-password-1" },
};
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
export const adminClient = (): SupabaseClient => createClient(URL, SECRET, opts);
export const anonClient = (): SupabaseClient => createClient(URL, ANON, opts);
async function findByEmail(email: string): Promise<string | null> {
  const admin = adminClient();
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 }); if (error) throw error;
    const hit = data.users.find((u) => u.email === email); if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}
export async function ensureUser(slot: "a" | "b"): Promise<TestUser> {
  const { email, password } = CREDENTIALS[slot]; const existing = await findByEmail(email);
  if (existing) return { id: existing, email, password };
  const { data, error } = await adminClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error(`could not create ${email}`);
  return { id: data.user.id, email, password };
}
export async function userClient(user: TestUser): Promise<SupabaseClient> {
  const client = anonClient(); const { error } = await client.auth.signInWithPassword({ email: user.email, password: user.password });
  if (error) throw error; return client;
}
export async function resetUser(userId: string): Promise<void> {
  const { error } = await adminClient().rpc("test_reset_user", { p_user_id: userId }); if (error) throw error;
}
export async function createTestUsers(): Promise<{
  a: { client: SupabaseClient; userId: string }; b: { client: SupabaseClient; userId: string }; admin: SupabaseClient;
}> {
  const [userA, userB] = await Promise.all([ensureUser("a"), ensureUser("b")]);
  const [clientA, clientB] = await Promise.all([userClient(userA), userClient(userB)]);
  return { a: { client: clientA, userId: userA.id }, b: { client: clientB, userId: userB.id }, admin: adminClient() };
}
