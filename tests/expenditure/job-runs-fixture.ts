import { execFileSync } from "node:child_process";

const DDL = `create table if not exists job_runs (job text not null, run_key text not null,
  user_id uuid not null references auth.users(id) on delete cascade, started_at timestamptz not null default now(),
  finished_at timestamptz, status text not null check (status in ('running','ok','error')), detail jsonb,
  primary key (job, user_id, run_key));`;
export function ensureJobRuns(): void {
  const url = process.env.SUPABASE_TEST_DB_URL;
  if (url) execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-c", DDL], { stdio: "pipe" });
}
