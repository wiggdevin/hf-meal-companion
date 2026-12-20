type Env = Record<string, string | undefined>;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const isLoopback = (url: string | undefined) => {
  try { return !!url && LOOPBACK.has(new URL(url).hostname); } catch { return false; }
};
/** True only when test API, test DB and app admin URL (SUPABASE_URL ?? SUPABASE_TEST_URL) are loopback. */
export const localTargets = (env: Env = process.env): boolean =>
  isLoopback(env.SUPABASE_TEST_URL) && isLoopback(env.SUPABASE_TEST_DB_URL) && isLoopback(env.SUPABASE_URL ?? env.SUPABASE_TEST_URL);
/** Throws before any setup unless every target is a local, disposable stack. */
export function assertLocalTargets(env: Env = process.env): void {
  if (!localTargets(env)) throw new Error("tenancy suites run only against a local Supabase stack "
    + "(loopback API, database and SUPABASE_URL); refusing this target");
}
