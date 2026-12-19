import { assertLocalTargets } from "./target-guard";

export function guardLocalOnly(env: Record<string, string | undefined> = process.env): void {
  const keys = ["SUPABASE_TEST_URL", "SUPABASE_TEST_DB_URL", "SUPABASE_TEST_ANON_KEY", "SUPABASE_TEST_SERVICE_ROLE_KEY"];
  if (keys.some((k) => (env[k] ?? "").length > 0)) assertLocalTargets(env);
}
guardLocalOnly();
